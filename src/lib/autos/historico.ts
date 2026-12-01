import "server-only";
import { and, eq, isNull, sql } from "drizzle-orm";
import { db, pool } from "@/db";
import { autosMencoes, autosPaginas } from "@/db/schema";
import { extrairMencoes, VERSAO_MENCOES } from "./mencoes";

/*
 * Tempo de registro dos autos (Causídico 2.0 · gêmeo, p. 28 do estudo). Duas regras
 * mantêm qualquer corte anterior reconstruível:
 *
 * 1. Histórico das leituras: antes da primeira leitura nova de uma página (OCR,
 *    revisão humana), a leitura nativa entra no histórico com o instante em que a
 *    página foi registrada. Daí em diante, o texto vigente num instante T é a última
 *    leitura adotada até T (função autos_paginas_no_corte, migração 0009).
 * 2. Menções com validade: quando o texto vigente muda, as menções antigas recebem
 *    `valida_ate` e as novas começam a valer; nada é apagado.
 */

type Transacao = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Pagina = { id: number; processoId: string; userId: string };

/** Garante a leitura nativa no histórico da página antes de registrar outra leitura. */
export async function garantirLeituraNativa(tx: Transacao, paginaId: number) {
  await tx.execute(sql`
    insert into autos_leituras (pagina_id, rota, versao, estado, texto, vigente, criada_em)
    select p.id, 'nativa', p.versao_leitor, p.estado, p.texto, true, p.registrada_em
      from autos_paginas p
     where p.id = ${paginaId}
       and not exists (select 1 from autos_leituras l where l.pagina_id = p.id and l.rota = 'nativa')`);
}

function linhasDeMencao(pagina: Pagina, texto: string, validaDe?: Date) {
  return extrairMencoes(texto).map((m) => ({
    ...m,
    paginaId: pagina.id,
    processoId: pagina.processoId,
    userId: pagina.userId,
    versao: VERSAO_MENCOES,
    ...(validaDe && { validaDe }),
  }));
}

/** Menções da página recém-lida (leitura nativa), na mesma transação que grava a página. */
export async function registrarMencoes(tx: Transacao, paginas: (Pagina & { texto: string })[]) {
  const linhas = paginas.flatMap((p) => linhasDeMencao(p, p.texto));
  if (linhas.length) await tx.insert(autosMencoes).values(linhas);
  if (paginas.length) {
    await tx
      .update(autosPaginas)
      .set({ mencoesVersao: VERSAO_MENCOES })
      .where(sql`${autosPaginas.id} in (${sql.join(paginas.map((p) => sql`${p.id}`), sql`, `)})`);
  }
}

/**
 * O texto vigente da página mudou: encerra as menções antigas e registra as novas.
 * Sem `validaDe`, vale o instante da transação (o mesmo now() das leituras gravadas
 * nela), para texto e menções mudarem no mesmo instante.
 */
export async function substituirMencoes(tx: Transacao, pagina: Pagina, texto: string, validaDe?: Date) {
  await tx
    .update(autosMencoes)
    .set({ validaAte: validaDe ?? sql`now()` })
    .where(and(eq(autosMencoes.paginaId, pagina.id), isNull(autosMencoes.validaAte)));
  const linhas = linhasDeMencao(pagina, texto, validaDe);
  if (linhas.length) await tx.insert(autosMencoes).values(linhas);
  await tx.update(autosPaginas).set({ mencoesVersao: VERSAO_MENCOES }).where(eq(autosPaginas.id, pagina.id));
}

/**
 * Troca de versão do extrator: as páginas extraídas por outra versão ficam
 * "pendente". Roda uma vez quando a fila sobe (percorre a tabela), não a cada
 * varredura.
 */
export async function marcarMencoesDesatualizadas() {
  const { rowCount } = await pool.query(
    `update autos_paginas set mencoes_versao = 'pendente'
      where mencoes_versao is not null and mencoes_versao not in ($1, 'pendente')`,
    [VERSAO_MENCOES],
  );
  return rowCount ?? 0;
}

/**
 * Reprocessamento seletivo das menções: só as páginas nunca extraídas (como as
 * lidas antes desta etapa) ou pendentes de uma versão nova do extrator. Na primeira
 * extração, a menção vale desde que o texto vigente passou a valer; numa troca de
 * versão, a partir de agora, e o corte anterior continua com as menções antigas.
 * Usa o índice parcial das pendentes: barata mesmo rodando a cada poucos segundos.
 */
export async function atualizarMencoesPendentes(limite = 300) {
  const { rows } = await pool.query<{
    id: number;
    processoId: string;
    userId: string;
    texto: string;
    nuncaExtraida: boolean;
    vigenteDesde: Date;
  }>(
    `select p.id, p.processo_id as "processoId", p.user_id as "userId", p.texto,
            p.mencoes_versao is null as "nuncaExtraida",
            coalesce((select max(l.criada_em) from autos_leituras l where l.pagina_id = p.id and l.vigente), p.registrada_em) as "vigenteDesde"
       from autos_paginas p
      where p.mencoes_versao is null or p.mencoes_versao = 'pendente'
      order by p.id
      limit $1`,
    [limite],
  );
  if (!rows.length) return 0;
  await db.transaction(async (tx) => {
    for (const p of rows) await substituirMencoes(tx, p, p.texto, p.nuncaExtraida ? p.vigenteDesde : undefined);
  });
  return rows.length;
}
