import "server-only";
import { and, eq } from "drizzle-orm";
import { db, pool } from "@/db";
import { clientes, processos } from "@/db/schema";
import type { EstadoPagina } from "./classificacao";

/*
 * Consultas do dossiê dos autos. Toda consulta filtra pelo dono (user_id) além do
 * processo: o id na URL nunca basta para ler os autos de outra conta.
 *
 * Corte: com `corte`, a consulta mostra os autos como eram conhecidos naquele
 * instante (tempo de registro): os arquivos recebidos até ele, a leitura de cada
 * página adotada até ele (função autos_paginas_no_corte) e as versões abertas até
 * ele. Sem corte, o estado de agora, direto das tabelas.
 */

export async function processoDoUsuario(userId: string, processoId: string) {
  if (!/^[0-9a-f-]{36}$/i.test(processoId)) return null;
  const [row] = await db
    .select({ p: processos, clienteNome: clientes.nome })
    .from(processos)
    .leftJoin(clientes, eq(clientes.id, processos.clienteId))
    .where(and(eq(processos.id, processoId), eq(processos.userId, userId)))
    .limit(1);
  return row ?? null;
}

/** Fonte das páginas: as de agora ou as reconstruídas no corte (mesmas colunas). */
const paginasNoCorte = (comCorte: boolean) =>
  comCorte
    ? "select id, arquivo_id, numero, estado, rota from autos_paginas_no_corte($1, $2, $3)"
    : "select id, arquivo_id, numero, estado, rota from autos_paginas where processo_id = $1 and user_id = $2";

export type Cobertura = {
  /** Do índice oficial, quando informado na última importação que o trouxe. */
  paginasEsperadas: number | null;
  /** Páginas dos arquivos já abertos (cada arquivo conta uma vez, sem duplicatas exatas). */
  paginasRecebidas: number;
  /** Arquivos ainda não abertos: as páginas deles ainda não foram contadas. */
  arquivosSemContagem: number;
  porEstado: Record<EstadoPagina, number>;
  /** Páginas recebidas que ainda não foram lidas. */
  pendentes: number;
  arquivos: number;
  duplicatasExatas: number;
  possiveisVersoes: number;
  protegidos: number;
  falhas: number;
  emLeitura: number;
  /** Páginas na fila do OCR seletivo. */
  ocrNaFila: number;
  /** Páginas cuja leitura vigente veio do OCR. */
  lidasPorOcr: number;
  /** Páginas revisadas por uma pessoa. */
  revisadas: number;
  /** Arquivos com OCR em andamento, e com o OCR indisponível neste servidor. */
  ocrEmAndamento: number;
  ocrIndisponivel: number;
};

export async function coberturaDoProcesso(userId: string, processoId: string, corte: Date | null = null): Promise<Cobertura> {
  const comCorte = corte !== null;
  const { rows } = await pool.query<{
    esperadas: number | null;
    recebidas: number;
    semContagem: number;
    arquivos: number;
    duplicatas: number;
    versoes: number;
    protegidos: number;
    falhas: number;
    emLeitura: number;
    ocrEmAndamento: number;
    ocrIndisponivel: number;
    ocrNaFila: number;
    porOcr: number;
    revisadas: number;
    estados: Record<string, number> | null;
  }>(
    `with arq as (select * from autos_arquivos where processo_id = $1 and user_id = $2 ${comCorte ? "and criado_em <= $3" : ""}),
          pg as (${paginasNoCorte(comCorte)})
     select
       (select paginas_esperadas from autos_importacoes
         where processo_id = $1 and user_id = $2 and paginas_esperadas is not null ${comCorte ? "and criada_em <= $3" : ""}
         order by versao desc limit 1) as esperadas,
       (select coalesce(sum(paginas), 0)::int from arq) as recebidas,
       (select count(*)::int from arq where paginas is null) as "semContagem",
       (select count(*)::int from arq) as arquivos,
       (select count(*)::int from autos_recebimentos r join autos_importacoes i on i.id = r.importacao_id
         where i.processo_id = $1 and i.user_id = $2 and r.resultado = 'duplicata_exata' ${comCorte ? "and r.recebido_em <= $3" : ""}) as duplicatas,
       (select count(*)::int from arq a where a.possivel_versao_de in (select id from arq)) as versoes,
       (select count(*)::int from arq where status = 'protegido') as protegidos,
       (select count(*)::int from arq where status = 'falha') as falhas,
       ${comCorte ? "0" : "(select count(*)::int from arq where status in ('na_fila', 'processando'))"} as "emLeitura",
       ${comCorte ? "0" : "(select count(*)::int from arq where ocr_status in ('na_fila', 'processando'))"} as "ocrEmAndamento",
       ${comCorte ? "0" : "(select count(*)::int from arq where ocr_status = 'indisponivel')"} as "ocrIndisponivel",
       ${comCorte ? "0" : "(select count(*)::int from autos_paginas where processo_id = $1 and user_id = $2 and ocr = 'na_fila')"} as "ocrNaFila",
       (select count(*)::int from pg where rota = 'ocr') as "porOcr",
       (select count(distinct l.pagina_id)::int from autos_leituras l join autos_paginas p on p.id = l.pagina_id
         where p.processo_id = $1 and p.user_id = $2 and l.rota = 'humana' and l.vigente ${comCorte ? "and l.criada_em <= $3" : ""}) as revisadas,
       (select jsonb_object_agg(estado, n) from (select estado, count(*)::int as n from pg group by estado) e) as estados`,
    comCorte ? [processoId, userId, corte] : [processoId, userId],
  );
  const r = rows[0];
  const estados = r?.estados ?? {};
  const porEstado: Record<EstadoPagina, number> = {
    legivel: estados.legivel ?? 0,
    suspeita: estados.suspeita ?? 0,
    aguarda_ocr: estados.aguarda_ocr ?? 0,
    vazia: estados.vazia ?? 0,
    falha: estados.falha ?? 0,
  };
  const lidas = Object.values(porEstado).reduce((a, b) => a + b, 0);
  return {
    paginasEsperadas: r?.esperadas ?? null,
    paginasRecebidas: r?.recebidas ?? 0,
    arquivosSemContagem: r?.semContagem ?? 0,
    porEstado,
    pendentes: Math.max(0, (r?.recebidas ?? 0) - lidas),
    arquivos: r?.arquivos ?? 0,
    duplicatasExatas: r?.duplicatas ?? 0,
    possiveisVersoes: r?.versoes ?? 0,
    protegidos: r?.protegidos ?? 0,
    falhas: r?.falhas ?? 0,
    emLeitura: r?.emLeitura ?? 0,
    ocrNaFila: r?.ocrNaFila ?? 0,
    lidasPorOcr: r?.porOcr ?? 0,
    revisadas: r?.revisadas ?? 0,
    ocrEmAndamento: r?.ocrEmAndamento ?? 0,
    ocrIndisponivel: r?.ocrIndisponivel ?? 0,
  };
}

export type Importacao = {
  id: string;
  versao: number;
  status: "recebendo" | "processando" | "concluida";
  paginasEsperadas: number | null;
  observacao: string | null;
  criadaEm: Date;
  fechadaEm: Date | null;
  concluidaEm: Date | null;
  /** Páginas dos arquivos que esta versão trouxe pela primeira vez (as que precisaram de leitura). */
  paginasNovas: number;
  /** Páginas no manifesto desta versão: os arquivos dela e das anteriores. */
  paginasNoManifesto: number;
  recibos: { nomeEnviado: string; evento: string | null; resultado: "novo" | "duplicata_exata"; recebidoEm: Date; sha256: string }[];
};

/**
 * Versões dos autos com os recibos e o reprocessamento seletivo de cada uma: quanto
 * do manifesto precisou de leitura nova e quanto foi reaproveitado (p. 26 do estudo).
 */
export async function importacoesDoProcesso(userId: string, processoId: string, corte: Date | null = null): Promise<Importacao[]> {
  const comCorte = corte !== null;
  const { rows } = await pool.query<Omit<Importacao, "recibos">>(
    `select i.id, i.versao, i.status, i.paginas_esperadas as "paginasEsperadas", i.observacao,
            i.criada_em as "criadaEm", i.fechada_em as "fechadaEm", i.concluida_em as "concluidaEm",
            (select coalesce(sum(a.paginas), 0)::int from autos_arquivos a where a.importacao_id = i.id) as "paginasNovas",
            (select coalesce(sum(a.paginas), 0)::int from autos_arquivos a
              where a.processo_id = i.processo_id
                and a.id in (select r.arquivo_id from autos_recebimentos r join autos_importacoes j on j.id = r.importacao_id
                              where j.processo_id = i.processo_id and j.versao <= i.versao)) as "paginasNoManifesto"
       from autos_importacoes i
      where i.processo_id = $1 and i.user_id = $2 ${comCorte ? "and i.criada_em <= $3" : ""}
      order by i.versao desc`,
    comCorte ? [processoId, userId, corte] : [processoId, userId],
  );
  if (!rows.length) return [];
  const { rows: recibos } = await pool.query<Importacao["recibos"][number] & { importacaoId: string }>(
    `select r.importacao_id as "importacaoId", r.nome_enviado as "nomeEnviado", r.evento, r.resultado,
            r.recebido_em as "recebidoEm", a.sha256
       from autos_recebimentos r join autos_arquivos a on a.id = r.arquivo_id
      where a.processo_id = $1 and a.user_id = $2 ${comCorte ? "and r.recebido_em <= $3" : ""}
      order by r.recebido_em`,
    comCorte ? [processoId, userId, corte] : [processoId, userId],
  );
  return rows.map((i) => ({ ...i, recibos: recibos.filter((r) => r.importacaoId === i.id) }));
}

export type Intervalo = { estado: EstadoPagina | "pendente"; de: number; ate: number; paginaId: number | null };

export async function arquivosDoProcesso(userId: string, processoId: string, corte: Date | null = null) {
  const comCorte = corte !== null;
  const parametros = comCorte ? [processoId, userId, corte] : [processoId, userId];
  const { rows: arquivos } = await pool.query<{
    id: string;
    nome: string;
    evento: string | null;
    ordem: number;
    sha256: string;
    tamanho: number;
    paginas: number | null;
    status: "na_fila" | "processando" | "concluido" | "protegido" | "falha";
    erro: string | null;
    possivelVersaoDe: string | null;
    sobreposicao: number | null;
    ocrStatus: "na_fila" | "processando" | "concluido" | "falha" | "indisponivel" | null;
    ocrPaginas: number;
    ocrFeitas: number;
    ocrErro: string | null;
  }>(
    `select id, nome, evento, ordem, sha256, tamanho::float as tamanho, paginas, status, erro,
            possivel_versao_de as "possivelVersaoDe", sobreposicao, ocr_status as "ocrStatus",
            ocr_paginas as "ocrPaginas", ocr_feitas as "ocrFeitas", ocr_erro as "ocrErro"
       from autos_arquivos
      where processo_id = $1 and user_id = $2 ${comCorte ? "and criado_em <= $3" : ""}
      order by ordem, criado_em`,
    parametros,
  );

  // Páginas seguidas no mesmo estado viram um intervalo ("1–118 legíveis"): o mapa
  // continua legível com dezenas de milhares de páginas.
  const { rows } = await pool.query<{ arquivoId: string; estado: EstadoPagina; de: number; ate: number; paginaId: number }>(
    `with pg as (${paginasNoCorte(comCorte)})
     select arquivo_id as "arquivoId", estado, min(numero)::int as de, max(numero)::int as ate,
            (array_agg(id order by numero))[1] as "paginaId"
       from (select id, arquivo_id, numero, estado,
                    numero - row_number() over (partition by arquivo_id, estado order by numero) as grupo
               from pg) t
      group by arquivo_id, estado, grupo
      order by arquivo_id, de`,
    parametros,
  );

  const nomes = new Map(arquivos.map((a) => [a.id, a.evento ?? a.nome]));
  return arquivos.map((a) => {
    const intervalos: Intervalo[] = rows.filter((r) => r.arquivoId === a.id).map(({ estado, de, ate, paginaId }) => ({ estado, de, ate, paginaId }));
    const lidas = intervalos.reduce((t, i) => t + (i.ate - i.de + 1), 0);
    if (a.paginas && lidas < a.paginas) intervalos.push({ estado: "pendente", de: lidas + 1, ate: a.paginas, paginaId: null });
    const versaoNoCorte = a.possivelVersaoDe && nomes.has(a.possivelVersaoDe) ? a.possivelVersaoDe : null;
    return { ...a, possivelVersaoDe: versaoNoCorte, intervalos, versaoDeNome: versaoNoCorte ? (nomes.get(versaoNoCorte) ?? null) : null };
  });
}

export type PaginaDosAutos = {
  id: number;
  numero: number;
  estado: EstadoPagina;
  rota: "nativa" | "ocr" | "humana" | null;
  caracteres: number;
  qualidade: number | null;
  temImagem: boolean;
  largura: number | null;
  altura: number | null;
  rotacao: number | null;
  folha: string | null;
  documentoTribunal: string | null;
  texto: string;
  hashTexto: string | null;
  versaoLeitor: string;
  erro: string | null;
  lidaEm: Date;
  registradaEm: Date;
  ocr: "na_fila" | "concluido" | "falha" | null;
  confianca: number | null;
  textoNativo: string | null;
  divergencias: { primeira: string[]; segunda: string[] } | null;
  revisadaEm: Date | null;
  revisadaPorEmail: string | null;
  arquivoId: string;
  arquivoNome: string;
  evento: string | null;
  sha256: string;
  totalPaginas: number | null;
  anteriorId: number | null;
  proximaId: number | null;
  /** No corte: a leitura de então difere da de agora. */
  mudouDepoisDoCorte: boolean;
};

/**
 * Uma página dos autos. No corte, o texto, o estado e a rota são os da leitura
 * adotada até ele; os demais dados (âncora, dimensões) não mudam com o tempo. Nulo
 * quando a página não existe, é de outra conta ou ainda não era conhecida no corte.
 */
export async function paginaDoUsuario(userId: string, processoId: string, paginaId: number, corte: Date | null = null): Promise<PaginaDosAutos | null> {
  const comCorte = corte !== null;
  const { rows } = await pool.query<PaginaDosAutos>(
    `select p.id, p.numero, ${comCorte ? "c.estado, c.rota, c.texto" : "p.estado, p.rota, p.texto"},
            p.caracteres, p.qualidade, p.tem_imagem as "temImagem",
            p.largura, p.altura, p.rotacao, p.folha, p.documento_tribunal as "documentoTribunal",
            p.hash_texto as "hashTexto", p.versao_leitor as "versaoLeitor", p.erro, p.lida_em as "lidaEm",
            p.registrada_em as "registradaEm",
            p.ocr, p.confianca, p.texto_nativo as "textoNativo", p.divergencias, p.revisada_em as "revisadaEm",
            (select email from users u where u.id = p.revisada_por) as "revisadaPorEmail",
            a.id as "arquivoId", a.nome as "arquivoNome", a.evento, a.sha256, a.paginas as "totalPaginas",
            (select id from autos_paginas where arquivo_id = p.arquivo_id and numero = p.numero - 1 ${comCorte ? "and registrada_em <= $4" : ""}) as "anteriorId",
            (select id from autos_paginas where arquivo_id = p.arquivo_id and numero = p.numero + 1 ${comCorte ? "and registrada_em <= $4" : ""}) as "proximaId",
            ${comCorte ? "c.texto is distinct from p.texto or c.estado is distinct from p.estado" : "false"} as "mudouDepoisDoCorte"
       from autos_paginas p
       join autos_arquivos a on a.id = p.arquivo_id
       ${comCorte ? "join autos_paginas_no_corte($2, $3, $4) c on c.id = p.id" : ""}
      where p.id = $1 and p.processo_id = $2 and p.user_id = $3`,
    comCorte ? [paginaId, processoId, userId, corte] : [paginaId, processoId, userId],
  );
  return rows[0] ?? null;
}

/** Instantes úteis para o seletor de corte: o fim da leitura de cada versão. */
export async function cortesDoProcesso(userId: string, processoId: string) {
  const { rows } = await pool.query<{ versao: number; instante: Date }>(
    `select versao, coalesce(concluida_em, fechada_em, criada_em) as instante
       from autos_importacoes
      where processo_id = $1 and user_id = $2 and status = 'concluida'
      order by versao desc`,
    [processoId, userId],
  );
  return rows;
}

/** Resumo por processo para a lista de dossiês. */
export async function dossiesDoUsuario(userId: string) {
  const { rows } = await pool.query<{
    processoId: string;
    titulo: string;
    numero: string | null;
    arquivos: number;
    paginas: number;
    legiveis: number;
    aguardaOcr: number;
    emLeitura: number;
    atualizadoEm: Date | null;
  }>(
    `select pr.id as "processoId", pr.titulo, pr.numero,
            count(a.id)::int as arquivos,
            coalesce(sum(a.paginas), 0)::int as paginas,
            (select count(*)::int from autos_paginas p where p.processo_id = pr.id and p.estado = 'legivel') as legiveis,
            (select count(*)::int from autos_paginas p where p.processo_id = pr.id and p.estado = 'aguarda_ocr') as "aguardaOcr",
            count(a.id) filter (where a.status in ('na_fila', 'processando') or a.ocr_status in ('na_fila', 'processando'))::int as "emLeitura",
            coalesce(max(a.criado_em), (select max(i.criada_em) from autos_importacoes i where i.processo_id = pr.id)) as "atualizadoEm"
       from processos pr
       left join autos_arquivos a on a.processo_id = pr.id
      where pr.user_id = $1 and exists (select 1 from autos_importacoes i where i.processo_id = pr.id)
      group by pr.id
      order by 9 desc`,
    [userId],
  );
  return rows;
}

export type LeituraHistorica = {
  id: number;
  rota: "nativa" | "ocr" | "humana";
  versao: string;
  estado: EstadoPagina;
  confianca: number | null;
  vigente: boolean;
  /** A leitura adotada mais recente: a que vale hoje na página. */
  valeAgora: boolean;
  detalhes: {
    dpi?: number;
    criticos?: string[];
    palavrasFracas?: { texto: string; confianca: number }[];
    segunda?: { dpi: number; segmentacao: string; confianca: number; criticos: string[] } | null;
    divergencias?: { primeira: string[]; segunda: string[] } | null;
    duracaoMs?: number;
    erro?: string;
    corrigido?: boolean;
  };
  autorEmail: string | null;
  criadaEm: Date;
};

/** Histórico das leituras de uma página (nativa, OCR e revisões), da mais recente para a mais antiga. */
export async function leiturasDaPagina(userId: string, paginaId: number): Promise<LeituraHistorica[]> {
  const { rows } = await pool.query<LeituraHistorica>(
    `select l.id, l.rota, l.versao, l.estado, l.confianca, l.vigente, l.detalhes, u.email as "autorEmail", l.criada_em as "criadaEm",
            l.vigente and l.id = (select x.id from autos_leituras x where x.pagina_id = l.pagina_id and x.vigente
                                   order by x.criada_em desc, x.id desc limit 1) as "valeAgora"
       from autos_leituras l
       join autos_paginas p on p.id = l.pagina_id
       left join users u on u.id = l.autor_id
      where l.pagina_id = $1 and p.user_id = $2
      order by l.criada_em desc, l.id desc`,
    [paginaId, userId],
  );
  return rows;
}
