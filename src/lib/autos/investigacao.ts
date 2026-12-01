import "server-only";
import { and, eq, inArray, notInArray, sql } from "drizzle-orm";
import { db, pool } from "@/db";
import { autosAchados } from "@/db/schema";
import { rotuloDaPagina } from "./verificacao";
import { DETECTORES, type AchadoNovo } from "./tipos-validacao";

/*
 * Investigação proativa (M05 do estudo, pp. 31 e 32): transformar sinais dos autos
 * em hipóteses testáveis. Cada detector tem escopo, evidência mínima e condição de
 * descarte, e nenhum deles conclui nada: o achado é uma pergunta com prioridade,
 * ao lado da contraprova que o derruba.
 *
 * Todos os detectores são determinísticos (SQL sobre as páginas e as menções do
 * processo, sempre filtrando conta e processo) e nunca atravessam o escopo
 * autorizado. Quem confirma, refuta ou confirma em parte é o advogado.
 */

export const VERSAO_INVESTIGACAO = "investigacao-1 (6 detectores)";

export { DETECTORES, NOMES_ESTADO_ACHADO, type AchadoNovo, type Detector, type EstadoAchado } from "./tipos-validacao";

type Ancora = { paginaId: number; arquivoNome: string; numero: number; folha: string | null };

async function ancoras(processoId: string, userId: string, ids: number[]): Promise<Map<number, Ancora>> {
  if (!ids.length) return new Map();
  const { rows } = await pool.query<Ancora>(
    `select p.id::int as "paginaId", a.nome as "arquivoNome", p.numero, p.folha
       from autos_paginas p join autos_arquivos a on a.id = p.arquivo_id
      where p.processo_id = $1 and p.user_id = $2 and p.id = any($3::bigint[])`,
    [processoId, userId, ids],
  );
  return new Map(rows.map((r) => [r.paginaId, r]));
}

/**
 * Citação de folha sem página correspondente nos autos ("conforme fls. 99", e não
 * há fls. 99). É o sinal de documento esperado ausente da p. 31 do estudo.
 *
 * Só roda quando a maioria das páginas tem carimbo de folha: sem carimbo, toda
 * citação pareceria órfã. A condição fica registrada no achado.
 */
async function folhaSemPagina(processoId: string, userId: string): Promise<AchadoNovo[]> {
  const { rows: cobertura } = await pool.query<{ paginas: number; comFolha: number }>(
    `select count(*)::int as paginas, count(folha)::int as "comFolha"
       from autos_paginas where processo_id = $1 and user_id = $2 and estado <> 'falha'`,
    [processoId, userId],
  );
  const { paginas, comFolha } = cobertura[0];
  if (!paginas || comFolha / paginas < 0.5) return [];

  const { rows } = await pool.query<{ chave: string; citacoes: number; paginasCitantes: number[] }>(
    `select m.chave, count(distinct m.pagina_id)::int as citacoes,
            (array_agg(distinct m.pagina_id))[1:5]::int[] as "paginasCitantes"
       from autos_mencoes m
      where m.processo_id = $1 and m.user_id = $2 and m.tipo = 'folha' and m.valida_ate is null
        and not exists (select 1 from autos_paginas p
                         where p.processo_id = $1 and p.user_id = $2 and p.folha = m.chave)
      group by m.chave
      order by count(distinct m.pagina_id) desc, m.chave
      limit 50`,
    [processoId, userId],
  );
  const mapa = await ancoras(processoId, userId, rows.flatMap((r) => r.paginasCitantes));
  return rows.map((r) => ({
    detector: "folha_sem_pagina" as const,
    chave: `folha:${r.chave}`,
    titulo: `Folha ${r.chave} citada e não localizada nos autos`,
    indicio: `${r.citacoes === 1 ? "Uma página cita" : `${r.citacoes} páginas citam`} a folha ${r.chave}, e nenhuma página recebida tem esse carimbo (${comFolha} de ${paginas} páginas têm carimbo de folha).`,
    diligencia: `Conferir o índice oficial na folha ${r.chave} e procurar a peça por número de protocolo ou por termo equivalente; se não estiver nos autos, pedir a juntada a quem tem a fonte.`,
    descarte: "Fica refutado se a folha aparecer numa versão nova dos autos, se o carimbo estiver ilegível na página correspondente ou se a citação for erro material da própria peça que a fez.",
    prioridade: DETECTORES.folha_sem_pagina.prioridade,
    paginas: r.paginasCitantes.map((id) => ({ paginaId: id, rotulo: mapa.has(id) ? rotuloDaPagina(mapa.get(id)!) : `página ${id}` })),
  }));
}

type Linha = { identificador: string; valor: string; paginaId: number; hashTexto: string | null };

/**
 * Valores ligados ao mesmo identificador raro (lote, fatura, rubrica). Dois sinais
 * saem daqui: o mesmo valor em documentos diferentes (possível contagem dupla do
 * mesmo evento econômico, o exemplo da p. 48) e valores diferentes para o mesmo
 * identificador (conciliação pendente ou dígito perdido na leitura).
 */
async function valoresPorIdentificador(processoId: string, userId: string): Promise<AchadoNovo[]> {
  const { rows } = await pool.query<Linha>(
    `with m as (select pagina_id, tipo, chave from autos_mencoes
                 where processo_id = $1 and user_id = $2 and valida_ate is null and tipo in ('identificador', 'valor')),
          ident as (select pagina_id, chave from m where tipo = 'identificador'),
          raros as (select chave from ident group by chave having count(distinct pagina_id) between 2 and 6)
     select i.chave as identificador, v.chave as valor, v.pagina_id::int as "paginaId", p.hash_texto as "hashTexto"
       from ident i
       join raros r on r.chave = i.chave
       join m v on v.pagina_id = i.pagina_id and v.tipo = 'valor'
       join autos_paginas p on p.id = v.pagina_id
      order by i.chave, v.chave, v.pagina_id
      limit 500`,
    [processoId, userId],
  );
  const mapa = await ancoras(processoId, userId, rows.map((r) => r.paginaId));
  const rotulo = (id: number) => (mapa.has(id) ? rotuloDaPagina(mapa.get(id)!) : `página ${id}`);
  const emReais = (centavos: string) =>
    `R$ ${(Number(centavos) / 100).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const nomeDoIdentificador = (chave: string) => chave.replace(/^codigo:/, "").replace(/^([a-z ]+):/, (_, r: string) => `${r} `);

  const achados: AchadoNovo[] = [];
  const porIdentificador = new Map<string, Linha[]>();
  for (const linha of rows) porIdentificador.set(linha.identificador, [...(porIdentificador.get(linha.identificador) ?? []), linha]);

  for (const [identificador, linhas] of porIdentificador) {
    const valores = [...new Set(linhas.map((l) => l.valor))].sort();
    // Mesmo valor, documentos diferentes.
    for (const valor of valores) {
      const doValor = linhas.filter((l) => l.valor === valor);
      // Páginas de conteúdo idêntico (o mesmo volume rejuntado) são um documento só.
      const documentos = new Set(doValor.map((l) => l.hashTexto ?? `p${l.paginaId}`));
      if (documentos.size < 2) continue;
      const ids = [...new Set(doValor.map((l) => l.paginaId))];
      achados.push({
        detector: "valor_repetido_no_identificador",
        chave: `idvalor:${identificador}|${valor}`,
        titulo: `${emReais(valor)} no ${nomeDoIdentificador(identificador)} aparece em ${documentos.size} documentos`,
        indicio: `O valor ${emReais(valor)} e o ${nomeDoIdentificador(identificador)} aparecem juntos em ${documentos.size} documentos diferentes (${ids.length} páginas).`,
        diligencia: "Conciliar lote, fatura e data-base: conferir se é um único evento econômico citado em peças diferentes ou dois lançamentos.",
        descarte: "Fica refutado se os documentos tratarem de obrigações distintas, se a rubrica discriminar lançamentos próprios ou se o segundo documento só reproduzir o primeiro.",
        prioridade: DETECTORES.valor_repetido_no_identificador.prioridade,
        paginas: ids.map((id) => ({ paginaId: id, rotulo: rotulo(id) })),
      });
    }
    // Valores diferentes para o mesmo identificador, em documentos diferentes.
    const documentosDoIdentificador = new Set(linhas.map((l) => l.hashTexto ?? `p${l.paginaId}`));
    if (valores.length >= 2 && valores.length <= 5 && documentosDoIdentificador.size >= 2) {
      const ids = [...new Set(linhas.map((l) => l.paginaId))];
      achados.push({
        detector: "valores_diferentes_no_identificador",
        chave: `iddiverge:${identificador}`,
        titulo: `${nomeDoIdentificador(identificador)} aparece com ${valores.length} valores diferentes`,
        indicio: `Valores ligados ao ${nomeDoIdentificador(identificador)}: ${valores.map(emReais).join(", ")}.`,
        diligencia: "Conferir no original de cada página se os valores se somam, se um é saldo e se nenhum dígito se perdeu na leitura.",
        descarte: "Fica refutado se os valores corresponderem a parcelas, saldo e principal da mesma conta, ou se a conferência no original confirmar cada leitura.",
        prioridade: DETECTORES.valores_diferentes_no_identificador.prioridade,
        paginas: ids.map((id) => ({ paginaId: id, rotulo: rotulo(id) })),
      });
    }
  }
  return achados;
}

/** Páginas em que duas leituras discordaram num campo crítico e ninguém conferiu ainda. */
async function leiturasDivergentes(processoId: string, userId: string): Promise<AchadoNovo[]> {
  const { rows } = await pool.query<{ paginaId: number; arquivoNome: string; numero: number; folha: string | null; primeira: string[]; segunda: string[] }>(
    `select p.id::int as "paginaId", a.nome as "arquivoNome", p.numero, p.folha,
            p.divergencias -> 'primeira' as primeira, p.divergencias -> 'segunda' as segunda
       from autos_paginas p join autos_arquivos a on a.id = p.arquivo_id
      where p.processo_id = $1 and p.user_id = $2 and p.divergencias is not null and p.revisada_em is null
      order by a.ordem, p.numero
      limit 100`,
    [processoId, userId],
  );
  return rows.map((r) => ({
    detector: "leituras_divergentes" as const,
    chave: `revisao:${r.paginaId}`,
    titulo: `Campo crítico divergente na ${rotuloDaPagina(r)}`,
    indicio: `As duas leituras do OCR discordaram: ${r.primeira.join(", ")} contra ${r.segunda.join(", ")}.`,
    diligencia: "Abrir a página original e gravar a leitura correta na revisão humana; é valor, data ou número que muda cálculo e prazo.",
    descarte: "Sai da lista quando a revisão humana grava a leitura conferida.",
    prioridade: DETECTORES.leituras_divergentes.prioridade,
    paginas: [{ paginaId: r.paginaId, rotulo: rotuloDaPagina(r) }],
  }));
}

/** Páginas que ainda não têm leitura: a resposta não pode se dizer completa sem elas. */
async function paginasSemLeitura(processoId: string, userId: string): Promise<AchadoNovo[]> {
  const { rows } = await pool.query<{ arquivoId: string; arquivoNome: string; aguardando: number; falhas: number }>(
    `select p.arquivo_id as "arquivoId", a.nome as "arquivoNome",
            count(*) filter (where p.estado = 'aguarda_ocr')::int as aguardando,
            count(*) filter (where p.estado = 'falha')::int as falhas
       from autos_paginas p join autos_arquivos a on a.id = p.arquivo_id
      where p.processo_id = $1 and p.user_id = $2 and p.estado in ('aguarda_ocr', 'falha')
      group by p.arquivo_id, a.nome, a.ordem
      order by a.ordem
      limit 50`,
    [processoId, userId],
  );
  return rows.map((r) => ({
    detector: "paginas_sem_leitura" as const,
    chave: `semleitura:${r.arquivoId}`,
    titulo: `${r.aguardando + r.falhas} páginas sem leitura em ${r.arquivoNome}`,
    indicio: `${r.aguardando} página(s) aguardando OCR e ${r.falhas} com falha de leitura. O que estiver nelas não entra em nenhuma busca nem em nenhuma análise.`,
    diligencia: "Acompanhar a fila de OCR; se houver falha, reler o arquivo e, persistindo, conferir o original.",
    descarte: "Sai da lista quando a leitura e o OCR das páginas terminam.",
    prioridade: DETECTORES.paginas_sem_leitura.prioridade,
    paginas: [],
  }));
}

/** Dois arquivos com boa parte das páginas iguais: qual versão vale. */
async function volumeComOutraVersao(processoId: string, userId: string): Promise<AchadoNovo[]> {
  const { rows } = await pool.query<{ arquivoId: string; nome: string; outroNome: string; sobreposicao: number | null }>(
    `select a.id as "arquivoId", a.nome, o.nome as "outroNome", a.sobreposicao
       from autos_arquivos a join autos_arquivos o on o.id = a.possivel_versao_de
      where a.processo_id = $1 and a.user_id = $2 and a.possivel_versao_de is not null and a.ordem > o.ordem
      order by a.ordem
      limit 50`,
    [processoId, userId],
  );
  return rows.map((r) => ({
    detector: "volume_com_outra_versao" as const,
    chave: `versao:${r.arquivoId}`,
    titulo: `${r.nome} repete páginas de ${r.outroNome}`,
    indicio: `${r.sobreposicao ?? "Boa parte"}% das páginas legíveis são iguais às do outro arquivo. Os dois continuam nos autos: nenhum foi descartado.`,
    diligencia: "Conferir qual é a juntada válida (certidão retificadora, evento do índice) e qual folha prevalece em cada trecho divergente.",
    descarte: "Fica refutado se os dois arquivos forem juntadas distintas, com eventos próprios, ou se a diferença for só de digitalização.",
    prioridade: DETECTORES.volume_com_outra_versao.prioridade,
    paginas: [],
  }));
}

/** Varredura dos detectores no processo, sem gravar nada. */
export async function detectarAchados(userId: string, processoId: string): Promise<AchadoNovo[]> {
  const listas = await Promise.all([
    folhaSemPagina(processoId, userId),
    valoresPorIdentificador(processoId, userId),
    leiturasDivergentes(processoId, userId),
    paginasSemLeitura(processoId, userId),
    volumeComOutraVersao(processoId, userId),
  ]);
  return listas.flat().sort((a, b) => b.prioridade - a.prioridade || a.chave.localeCompare(b.chave));
}

/**
 * Varre e grava: o achado novo entra como "a conferir"; o que já foi decidido pelo
 * advogado não volta ao estado inicial, e o que não aparece mais na varredura fica
 * marcado como sinal inativo, sem perder o histórico.
 */
export async function varrerInvestigacao(userId: string, processoId: string) {
  const achados = await detectarAchados(userId, processoId);
  const chaves = achados.map((a) => `${a.detector}|${a.chave}`);
  await db.transaction(async (tx) => {
    for (const a of achados) {
      await tx
        .insert(autosAchados)
        .values({
          userId,
          processoId,
          detector: a.detector,
          chave: a.chave,
          titulo: a.titulo,
          indicio: a.indicio,
          diligencia: a.diligencia,
          descarte: a.descarte,
          prioridade: a.prioridade,
          paginas: a.paginas,
          versao: VERSAO_INVESTIGACAO,
          sinalAtivo: true,
          vistoEm: new Date(),
        })
        .onConflictDoUpdate({
          target: [autosAchados.processoId, autosAchados.detector, autosAchados.chave],
          // O texto do achado acompanha a versão do detector; a decisão humana fica.
          set: { titulo: a.titulo, indicio: a.indicio, diligencia: a.diligencia, descarte: a.descarte, paginas: a.paginas, versao: VERSAO_INVESTIGACAO, sinalAtivo: true, vistoEm: new Date() },
        });
    }
    await tx
      .update(autosAchados)
      .set({ sinalAtivo: false })
      .where(
        and(
          eq(autosAchados.processoId, processoId),
          eq(autosAchados.userId, userId),
          eq(autosAchados.sinalAtivo, true),
          ...(chaves.length ? [notInArray(sql`${autosAchados.detector} || '|' || ${autosAchados.chave}`, chaves)] : []),
        ),
      );
  });
  return achados.length;
}

export type Achado = typeof autosAchados.$inferSelect;

export async function achadosDoProcesso(userId: string, processoId: string): Promise<Achado[]> {
  return db
    .select()
    .from(autosAchados)
    .where(and(eq(autosAchados.userId, userId), eq(autosAchados.processoId, processoId)))
    .orderBy(
      sql`case ${autosAchados.estado} when 'aberto' then 0 else 1 end`,
      sql`${autosAchados.sinalAtivo} desc`,
      sql`${autosAchados.prioridade} desc`,
      autosAchados.criadoEm,
    );
}

/**
 * Documentos esperados e ausentes que o advogado ainda não refutou: entram no
 * critério de abstenção A2 quando a questão depende deles.
 */
export async function documentosAusentes(userId: string, processoId: string) {
  const rows = await db
    .select({ titulo: autosAchados.titulo, chave: autosAchados.chave })
    .from(autosAchados)
    .where(
      and(
        eq(autosAchados.userId, userId),
        eq(autosAchados.processoId, processoId),
        eq(autosAchados.detector, "folha_sem_pagina"),
        eq(autosAchados.sinalAtivo, true),
        inArray(autosAchados.estado, ["aberto", "confirmado", "parcial"]),
      ),
    );
  return rows;
}
