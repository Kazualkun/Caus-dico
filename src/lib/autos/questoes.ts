import "server-only";
import { and, desc, eq } from "drizzle-orm";
import { db, pool } from "@/db";
import { autosAnalises, autosQuestoes, processos } from "@/db/schema";

/*
 * Consultas das questões jurídicas e das análises (Etapa 3). Como no resto do
 * módulo, toda consulta filtra pelo dono (user_id) além do id da URL.
 */

export type Questao = typeof autosQuestoes.$inferSelect;
export type Analise = typeof autosAnalises.$inferSelect;

export async function questaoDoUsuario(userId: string, questaoId: string) {
  if (!/^[0-9a-f-]{36}$/i.test(questaoId)) return null;
  const [row] = await db
    .select({ q: autosQuestoes, processoTitulo: processos.titulo })
    .from(autosQuestoes)
    .innerJoin(processos, eq(processos.id, autosQuestoes.processoId))
    .where(and(eq(autosQuestoes.id, questaoId), eq(autosQuestoes.userId, userId)))
    .limit(1);
  return row ?? null;
}

export async function analiseDoUsuario(userId: string, analiseId: string) {
  if (!/^[0-9a-f-]{36}$/i.test(analiseId)) return null;
  const [row] = await db
    .select({ a: autosAnalises, q: autosQuestoes })
    .from(autosAnalises)
    .innerJoin(autosQuestoes, eq(autosQuestoes.id, autosAnalises.questaoId))
    .where(and(eq(autosAnalises.id, analiseId), eq(autosAnalises.userId, userId)))
    .limit(1);
  return row ?? null;
}

export function analisesDaQuestao(userId: string, questaoId: string, limite = 10) {
  return db
    .select()
    .from(autosAnalises)
    .where(and(eq(autosAnalises.questaoId, questaoId), eq(autosAnalises.userId, userId)))
    .orderBy(desc(autosAnalises.criadaEm))
    .limit(limite);
}

export type QuestaoNaLista = {
  id: string;
  pergunta: string;
  polo: Questao["polo"];
  rito: string;
  ato: Questao["ato"];
  criadaEm: Date;
  analises: number;
  ultimaEm: Date | null;
  ultimoStatus: Analise["status"] | null;
  ultimaDecisao: Analise["decisao"];
  /** Erros materiais que mudam o resultado na última análise. */
  mudamResultado: number;
};

/** Questões do processo, com a situação da análise mais recente de cada uma. */
export async function questoesDoProcesso(userId: string, processoId: string): Promise<QuestaoNaLista[]> {
  const { rows } = await pool.query<QuestaoNaLista>(
    `select q.id, q.pergunta, q.polo, q.rito, q.ato, q.criada_em as "criadaEm",
            coalesce(n.analises, 0)::int as analises,
            u.criada_em as "ultimaEm", u.status as "ultimoStatus", u.decisao as "ultimaDecisao",
            coalesce((select count(*) from jsonb_array_elements(u.erros) e
                       where e ->> 'consequencia' = 'muda_o_resultado'), 0)::int as "mudamResultado"
       from autos_questoes q
       left join (select questao_id, count(*) as analises from autos_analises group by questao_id) n on n.questao_id = q.id
       left join lateral (select a.criada_em, a.status, a.decisao, a.erros from autos_analises a
                           where a.questao_id = q.id order by a.criada_em desc limit 1) u on true
      where q.processo_id = $1 and q.user_id = $2
      order by q.criada_em desc`,
    [processoId, userId],
  );
  return rows;
}
