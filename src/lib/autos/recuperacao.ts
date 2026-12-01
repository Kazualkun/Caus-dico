import "server-only";
import { createHash } from "node:crypto";
import type { PoolClient } from "pg";
import { pool } from "@/db";
import { fundirPorPosicao, NOMES_MENCAO, VERSAO_MENCOES, type TipoMencao } from "./mencoes";
import { VERSAO_LEITOR } from "./leitor";
import { VERSAO_OCR } from "./ocr";

/*
 * Busca híbrida nos autos (Causídico 2.0 · Etapa 2, pp. 24 e 33 do estudo), num
 * corte de conhecimento:
 *
 * 1. Recorte: só as páginas do processo e da conta, como eram conhecidas no corte
 *    (função autos_paginas_no_corte). Nada atravessa processos nem contas.
 * 2. Lista textual: busca sem acento e com radical, mais a sequência exata quando a
 *    consulta tem números (valores, datas, lotes).
 * 3. Lista estrutural: a partir dos melhores achados do texto, percorre relações
 *    entre páginas por até 2 saltos: mesmo valor, mesma data, mesmo identificador,
 *    mesmo número de processo ou documento, e citações de folha nos dois sentidos.
 *    Chaves comuns demais (em muitas páginas) não ligam nada, e ficam registradas.
 * 4. Fusão por posição (RRF). Cada achado traz o caminho que o trouxe.
 *
 * A lista semântica (vetores) entra como terceira lista quando houver pgvector e
 * um modelo de embeddings no servidor (ROADMAP-2.0.md).
 */

export const VERSAO_BUSCA = "hibrida-1 (textual + exata + relações, RRF k=60, até 2 saltos)";

const SEMENTES = 8;
const SALTOS = 2;
const FRONTEIRA = 12;
const EXPANSAO_MAXIMA = 40;
const FREQUENCIA_MAXIMA = 8;
const LIMITE_LEXICO = 40;
const LIMITE_RESULTADO = 30;

const PESO: Record<string, number> = {
  cita_folha: 1,
  citada_por: 1,
  identificador: 0.9,
  processo: 0.9,
  documento: 0.9,
  valor: 0.8,
  data: 0.5,
};

export type Relacao = Exclude<TipoMencao, "folha"> | "cita_folha" | "citada_por";

export const NOMES_RELACAO: Record<Relacao, string> = {
  valor: NOMES_MENCAO.valor,
  data: NOMES_MENCAO.data,
  identificador: NOMES_MENCAO.identificador,
  processo: NOMES_MENCAO.processo,
  documento: NOMES_MENCAO.documento,
  cita_folha: "cita a folha",
  citada_por: "é citada por",
};

export type Ancora = { paginaId: number; arquivoNome: string; evento: string | null; numero: number; folha: string | null };
export type Passo = { de: Ancora; relacao: Relacao; rotulo: string };

export type AchadoHibrido = Ancora & {
  arquivoId: string;
  documentoTribunal: string | null;
  origem: "texto" | "relacao" | "ambos";
  trecho: string;
  /** Do achado do texto mais próximo até esta página. Vazio quando veio só do texto. */
  caminho: Passo[];
  /** SHA-256 do original e do texto da página no corte: identidade do achado para reproduzir a busca. */
  arquivoSha256: string;
  textoHash: string;
};

export type ResultadoBusca = {
  corte: Date;
  /** O corte pedido era "agora" (estado vigente). */
  atual: boolean;
  achados: AchadoHibrido[];
  expansao: {
    saltos: number;
    paginasLigadas: number;
    limiteAtingido: boolean;
    /** Chaves que apareciam em páginas demais para ligar alguma coisa. */
    ignoradas: { relacao: Relacao; rotulo: string; paginas: number }[];
  };
  versoes: Record<string, string>;
};

export const VERSOES_FERRAMENTAS = { leitor: VERSAO_LEITOR, ocr: VERSAO_OCR, mencoes: VERSAO_MENCOES, busca: VERSAO_BUSCA };

/** Páginas no corte: as de hoje (tabela, com índice) ou as reconstruídas num instante anterior. */
function fonteDasPaginas(atual: boolean) {
  return atual
    ? `select id, arquivo_id, numero, folha, documento_tribunal, estado, texto, tsv
         from autos_paginas where processo_id = $1 and user_id = $2 and registrada_em <= $3`
    : `select id, arquivo_id, numero, folha, documento_tribunal, estado, texto, tsv
         from autos_paginas_no_corte($1, $2, $3)`;
}

function validadeDasMencoes(atual: boolean) {
  return atual ? "valida_ate is null" : "valida_de <= $3 and (valida_ate is null or valida_ate > $3)";
}

type LinhaLexica = { paginaId: number; trecho: string };

async function listaTextual(c: PoolClient, processoId: string, userId: string, corte: Date, atual: boolean, consulta: string) {
  const temDigito = /\d/.test(consulta);
  const { rows } = await c.query<LinhaLexica>(
    `with consulta as (select websearch_to_tsquery('public.pt_unaccent', $4) as tq),
          pg as (${fonteDasPaginas(atual)})
     select pg.id::int as "paginaId",
            case when $5 and strpos(lower(pg.texto), lower($4)) > 0
                 then '…' || substr(pg.texto, greatest(1, strpos(lower(pg.texto), lower($4)) - 120), 280) || '…'
                 else ts_headline('public.pt_unaccent', pg.texto, c.tq,
                        'StartSel=«, StopSel=», MaxWords=40, MinWords=15, MaxFragments=2, FragmentDelimiter= … ')
            end as trecho
       from pg cross join consulta c
       join autos_arquivos a on a.id = pg.arquivo_id
      where pg.estado in ('legivel', 'suspeita')
        and (pg.tsv @@ c.tq or ($5 and strpos(lower(pg.texto), lower($4)) > 0))
      order by ts_rank(pg.tsv, c.tq) + case when $5 and strpos(lower(pg.texto), lower($4)) > 0 then 1 else 0 end desc, a.ordem, pg.numero
      limit ${LIMITE_LEXICO}`,
    [processoId, userId, corte, consulta, temDigito],
  );
  return rows;
}

type Aresta = { origem: number; destino: number; relacao: Relacao; rotulo: string; paginas: number };

/** Um salto: as relações que saem das páginas da fronteira, no corte. */
async function vizinhos(c: PoolClient, processoId: string, userId: string, corte: Date, atual: boolean, fronteira: number[]) {
  const { rows } = await c.query<Aresta>(
    `with m as (select pagina_id, tipo, chave, rotulo from autos_mencoes
                 where processo_id = $1 and user_id = $2 and ${validadeDasMencoes(atual)}),
          pg as (select id, folha from autos_paginas where processo_id = $1 and user_id = $2 and registrada_em <= $3),
          f as (select unnest($4::bigint[]) as id),
          df as (select tipo, chave, count(distinct pagina_id)::int as n from m where tipo <> 'folha' group by tipo, chave)
     select a.pagina_id::int as origem, b.pagina_id::int as destino, a.tipo as relacao, a.rotulo, df.n as paginas
       from m a join f on f.id = a.pagina_id
       join m b on b.tipo = a.tipo and b.chave = a.chave and b.pagina_id <> a.pagina_id
       join df on df.tipo = a.tipo and df.chave = a.chave
      where a.tipo <> 'folha'
     union all
     select a.pagina_id::int, pg.id::int, 'cita_folha', a.rotulo, 1
       from m a join f on f.id = a.pagina_id join pg on pg.folha = a.chave
      where a.tipo = 'folha' and pg.id <> a.pagina_id
     union all
     select s.id::int, a.pagina_id::int, 'citada_por', a.rotulo, 1
       from pg s join f on f.id = s.id join m a on a.tipo = 'folha' and a.chave = s.folha
      where a.pagina_id <> s.id
      order by 1, 2, 3, 4`,
    [processoId, userId, corte, fronteira],
  );
  return rows;
}

/**
 * Busca híbrida num corte. `corte` nulo é o estado de agora: o instante usado fica
 * no resultado, para a busca ser refeita igual depois.
 */
export async function buscarHibrido(userId: string, processoId: string, consulta: string, corte: Date | null): Promise<ResultadoBusca> {
  const q = consulta.trim().slice(0, 200);
  const c = await pool.connect();
  try {
    await c.query("begin isolation level repeatable read read only");
    await c.query("set local statement_timeout = '10s'");
    const atual = corte === null;
    const instante = corte ?? (await c.query<{ agora: Date }>("select now() as agora")).rows[0].agora;
    const vazio: ResultadoBusca = {
      corte: instante,
      atual,
      achados: [],
      expansao: { saltos: 0, paginasLigadas: 0, limiteAtingido: false, ignoradas: [] },
      versoes: VERSOES_FERRAMENTAS,
    };
    if (q.length < 2) {
      await c.query("commit");
      return vazio;
    }

    // 1. Texto
    const lexicos = await listaTextual(c, processoId, userId, instante, atual, q);
    const trechos = new Map(lexicos.map((l) => [l.paginaId, l.trecho]));

    // 2. Relações, por saltos a partir dos melhores achados do texto
    const caminhos = new Map<number, { nota: number; caminho: { de: number; relacao: Relacao; rotulo: string }[] }>();
    const ignoradas = new Map<string, { relacao: Relacao; rotulo: string; paginas: number }>();
    const sementes = lexicos.slice(0, SEMENTES).map((l) => l.paginaId);
    for (const s of sementes) caminhos.set(s, { nota: 1, caminho: [] });
    const estruturais: number[] = [];
    let fronteira = sementes;
    let saltos = 0;
    let limiteAtingido = false;
    while (fronteira.length && saltos < SALTOS) {
      saltos++;
      const arestas = await vizinhos(c, processoId, userId, instante, atual, fronteira);
      const proximos = new Map<number, number>();
      for (const a of arestas) {
        if (a.paginas > FREQUENCIA_MAXIMA) {
          ignoradas.set(`${a.relacao}|${a.rotulo}`, { relacao: a.relacao, rotulo: a.rotulo, paginas: a.paginas });
          continue;
        }
        const pai = caminhos.get(a.origem);
        if (!pai) continue;
        // Chave rara liga mais forte; cada salto a mais enfraquece o caminho.
        const nota = pai.nota * (PESO[a.relacao] ?? 0.5) * (a.relacao.startsWith("cit") ? 1 : 1 / (1 + Math.log2(a.paginas))) * 0.8;
        const atualDoDestino = caminhos.get(a.destino);
        if (atualDoDestino && atualDoDestino.nota >= nota) continue;
        caminhos.set(a.destino, { nota, caminho: [...pai.caminho, { de: a.origem, relacao: a.relacao, rotulo: a.rotulo }] });
        if (!sementes.includes(a.destino)) proximos.set(a.destino, Math.max(proximos.get(a.destino) ?? 0, nota));
      }
      // Empates desfeitos pelo id: a mesma busca no mesmo corte dá sempre a mesma ordem (e a mesma impressão digital).
      const ordenados = [...proximos.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0]).map(([id]) => id);
      for (const id of ordenados) if (!estruturais.includes(id)) estruturais.push(id);
      if (estruturais.length >= EXPANSAO_MAXIMA) {
        limiteAtingido = true;
        break;
      }
      fronteira = ordenados.filter((id) => !sementes.includes(id)).slice(0, FRONTEIRA);
      if (ordenados.length > FRONTEIRA) limiteAtingido = true;
    }
    estruturais.sort((a, b) => (caminhos.get(b)?.nota ?? 0) - (caminhos.get(a)?.nota ?? 0) || a - b);

    // 3. Fusão por posição das duas listas
    const fundidos = fundirPorPosicao<number>([lexicos.map((l) => l.paginaId), estruturais.slice(0, EXPANSAO_MAXIMA)]).slice(0, LIMITE_RESULTADO);

    // 4. Detalhes no corte: âncora, texto (para o trecho e a impressão digital) e as páginas dos caminhos
    const envolvidas = new Set<number>(fundidos.map((f) => f.id));
    for (const f of fundidos) for (const p of caminhos.get(f.id)?.caminho ?? []) envolvidas.add(p.de);
    const { rows: detalhes } = await c.query<{
      paginaId: number;
      arquivoId: string;
      arquivoNome: string;
      evento: string | null;
      numero: number;
      folha: string | null;
      documentoTribunal: string | null;
      arquivoSha256: string;
      texto: string;
    }>(
      `with pg as (${fonteDasPaginas(atual)})
       select pg.id::int as "paginaId", pg.arquivo_id as "arquivoId", a.nome as "arquivoNome", a.evento, pg.numero, pg.folha,
              pg.documento_tribunal as "documentoTribunal", a.sha256 as "arquivoSha256", pg.texto
         from pg join autos_arquivos a on a.id = pg.arquivo_id
        where pg.id = any($4::bigint[])`,
      [processoId, userId, instante, [...envolvidas]],
    );
    await c.query("commit");

    const porId = new Map(detalhes.map((d) => [d.paginaId, d]));
    const ancora = (id: number): Ancora => {
      const d = porId.get(id)!;
      return { paginaId: id, arquivoNome: d.arquivoNome, evento: d.evento, numero: d.numero, folha: d.folha };
    };
    const achados: AchadoHibrido[] = fundidos
      .filter((f) => porId.has(f.id))
      .map((f) => {
        const d = porId.get(f.id)!;
        const doTexto = trechos.has(f.id);
        const caminho = (caminhos.get(f.id)?.caminho ?? []).filter((p) => porId.has(p.de)).map((p) => ({ ...p, de: ancora(p.de) }));
        const porRelacao = !doTexto || (f.listas.includes(1) && caminho.length > 0);
        let trecho = trechos.get(f.id);
        if (!trecho) {
          const rotulo = caminho.at(-1)?.rotulo ?? "";
          const i = rotulo ? d.texto.toLowerCase().indexOf(rotulo.toLowerCase()) : -1;
          trecho = i >= 0 ? `…${d.texto.slice(Math.max(0, i - 120), i + 160)}…` : `${d.texto.slice(0, 280)}…`;
        }
        return {
          ...ancora(f.id),
          arquivoId: d.arquivoId,
          documentoTribunal: d.documentoTribunal,
          origem: doTexto && porRelacao ? "ambos" : doTexto ? "texto" : "relacao",
          trecho,
          caminho: doTexto && !porRelacao ? [] : caminho,
          arquivoSha256: d.arquivoSha256,
          textoHash: createHash("sha256").update(d.texto).digest("hex"),
        };
      });

    return {
      corte: instante,
      atual,
      achados,
      expansao: {
        saltos,
        paginasLigadas: estruturais.length,
        limiteAtingido,
        ignoradas: [...ignoradas.values()].sort((a, b) => b.paginas - a.paginas).slice(0, 5),
      },
      versoes: VERSOES_FERRAMENTAS,
    };
  } catch (e) {
    await c.query("rollback").catch(() => {});
    throw e;
  } finally {
    c.release();
  }
}

/**
 * Impressão digital do resultado: cada achado identificado pelo original (hash),
 * pela página física, pela origem e pelo texto no corte, na ordem. Refazer a busca
 * no mesmo corte, com as mesmas versões, deve dar a mesma impressão.
 */
export function impressaoDoResultado(achados: Pick<AchadoHibrido, "arquivoSha256" | "numero" | "origem" | "textoHash">[]) {
  const canonico = achados.map((a) => [a.arquivoSha256, a.numero, a.origem, a.textoHash].join(":")).join("\n");
  return createHash("sha256").update(canonico).digest("hex");
}
