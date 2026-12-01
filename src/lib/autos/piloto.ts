import "server-only";
import { and, eq } from "drizzle-orm";
import { db, pool } from "@/db";
import { autosPiloto, autosRoteiro } from "@/db/schema";
import { latenciaDeRevisao, mediana, percentil } from "./medidas";
import { ROTEIROS, sugerirMaterial, type EstadoExigencia, type Exigencia, type Rito, type Sugestao } from "./rito";

/*
 * Andamento do caso e roteiro do rito (Causídico 2.0 · Etapa 4). Os marcos de
 * relógio são derivados das tabelas que já existem — nada é gravado duas vezes:
 *
 *   autos chegaram        primeira importação
 *   leitura concluída     última importação concluída
 *   primeira revisão      primeira leitura humana
 *   primeira questão      primeira questão jurídica
 *   primeira análise      primeira análise concluída
 *   última decisão        última decisão humana (revisão, achado ou roteiro)
 *
 * A latência de revisão sai da distância entre cada análise pronta e a primeira
 * decisão humana depois dela. O tempo ativo do advogado não é derivável: fica em
 * autos_piloto, declarado por ele.
 */

export type Andamento = {
  marcos: { autosEm: Date | null; leituraEm: Date | null; primeiraRevisaoEm: Date | null; primeiraQuestaoEm: Date | null; primeiraAnaliseEm: Date | null; ultimaDecisaoEm: Date | null };
  autos: { arquivos: number; paginas: number; legiveis: number; emRevisao: number; semLeitura: number; revisadas: number };
  analises: { total: number; respondidas: number; bloqueadas: number; abstidas: number; emAndamento: number; comErro: number };
  /** Medianas em milissegundos. */
  tempos: { leituraMs: number | null; filaMs: number | null; analiseMs: number | null; revisaoMs: number | null; revisaoP90Ms: number | null };
  revisaoPendente: number;
  achados: { total: number; abertos: number; confirmados: number; refutados: number };
  piloto: typeof autosPiloto.$inferSelect | null;
};

export async function andamentoDoCaso(userId: string, processoId: string, rito: Rito = "contestacao_civel"): Promise<Andamento> {
  const [resumo, analises, decisoes, piloto] = await Promise.all([
    pool.query<{
      autosEm: Date | null;
      leituraEm: Date | null;
      primeiraRevisaoEm: Date | null;
      primeiraQuestaoEm: Date | null;
      arquivos: number;
      paginas: number;
      legiveis: number;
      emRevisao: number;
      semLeitura: number;
      revisadas: number;
      achados: number;
      abertos: number;
      confirmados: number;
      refutados: number;
    }>(
      `select (select min(criada_em) from autos_importacoes where processo_id = $1 and user_id = $2) as "autosEm",
              (select max(concluida_em) from autos_importacoes where processo_id = $1 and user_id = $2 and status = 'concluida') as "leituraEm",
              (select min(l.criada_em) from autos_leituras l join autos_paginas p on p.id = l.pagina_id
                where p.processo_id = $1 and p.user_id = $2 and l.rota = 'humana') as "primeiraRevisaoEm",
              (select min(criada_em) from autos_questoes where processo_id = $1 and user_id = $2) as "primeiraQuestaoEm",
              (select count(*)::int from autos_arquivos where processo_id = $1 and user_id = $2) as arquivos,
              (select count(*)::int from autos_paginas where processo_id = $1 and user_id = $2) as paginas,
              (select count(*)::int from autos_paginas where processo_id = $1 and user_id = $2 and estado = 'legivel') as legiveis,
              (select count(*)::int from autos_paginas where processo_id = $1 and user_id = $2 and estado = 'suspeita') as "emRevisao",
              (select count(*)::int from autos_paginas where processo_id = $1 and user_id = $2 and estado in ('aguarda_ocr', 'falha')) as "semLeitura",
              (select count(*)::int from autos_paginas where processo_id = $1 and user_id = $2 and revisada_em is not null) as revisadas,
              (select count(*)::int from autos_achados where processo_id = $1 and user_id = $2) as achados,
              (select count(*)::int from autos_achados where processo_id = $1 and user_id = $2 and estado = 'aberto') as abertos,
              (select count(*)::int from autos_achados where processo_id = $1 and user_id = $2 and estado in ('confirmado', 'parcial')) as confirmados,
              (select count(*)::int from autos_achados where processo_id = $1 and user_id = $2 and estado = 'refutado') as refutados`,
      [processoId, userId],
    ),
    pool.query<{ status: string; decisao: string | null; concluidaEm: Date | null; duracaoMs: number | null; filaMs: number | null }>(
      `select a.status, a.decisao, a.concluida_em as "concluidaEm", a.duracao_ms as "duracaoMs",
              extract(epoch from (t.iniciada_em - t.criada_em)) * 1000 as "filaMs"
         from autos_analises a
         left join tarefas_ia t on t.tipo = 'validacao' and t.referencia_id = a.id
        where a.processo_id = $1 and a.user_id = $2`,
      [processoId, userId],
    ),
    // Decisões humanas no caso: revisão de página, achado decidido e item do roteiro.
    pool.query<{ quando: Date }>(
      `select l.criada_em as quando from autos_leituras l join autos_paginas p on p.id = l.pagina_id
        where p.processo_id = $1 and p.user_id = $2 and l.rota = 'humana'
       union all
       select decidido_em from autos_achados where processo_id = $1 and user_id = $2 and decidido_em is not null
       union all
       select decidido_em from autos_roteiro where processo_id = $1 and user_id = $2 and decidido_em is not null
       order by 1`,
      [processoId, userId],
    ),
    db
      .select()
      .from(autosPiloto)
      .where(and(eq(autosPiloto.processoId, processoId), eq(autosPiloto.userId, userId), eq(autosPiloto.rito, rito)))
      .limit(1),
  ]);

  const r = resumo.rows[0];
  const linhas = analises.rows;
  const prontas = linhas.filter((a) => a.status === "concluida");
  const humanas = decisoes.rows.map((d) => d.quando);
  const { amostras, semRevisao } = latenciaDeRevisao(
    prontas.map((a) => a.concluidaEm),
    humanas,
  );
  const leituraMs = r.autosEm && r.leituraEm ? r.leituraEm.getTime() - r.autosEm.getTime() : null;

  return {
    marcos: {
      autosEm: r.autosEm,
      leituraEm: r.leituraEm,
      primeiraRevisaoEm: r.primeiraRevisaoEm,
      primeiraQuestaoEm: r.primeiraQuestaoEm,
      primeiraAnaliseEm: prontas.map((a) => a.concluidaEm).filter((d): d is Date => !!d).sort((a, b) => a.getTime() - b.getTime())[0] ?? null,
      ultimaDecisaoEm: humanas.length ? humanas[humanas.length - 1] : null,
    },
    autos: { arquivos: r.arquivos, paginas: r.paginas, legiveis: r.legiveis, emRevisao: r.emRevisao, semLeitura: r.semLeitura, revisadas: r.revisadas },
    analises: {
      total: linhas.length,
      respondidas: prontas.filter((a) => a.decisao === "respondida").length,
      bloqueadas: prontas.filter((a) => a.decisao === "bloqueada").length,
      abstidas: prontas.filter((a) => a.decisao === "abstida").length,
      emAndamento: linhas.filter((a) => a.status === "na_fila" || a.status === "processando").length,
      comErro: linhas.filter((a) => a.status === "erro").length,
    },
    tempos: {
      leituraMs,
      filaMs: mediana(linhas.map((a) => a.filaMs).filter((v): v is number => typeof v === "number" && v >= 0)),
      analiseMs: mediana(prontas.map((a) => a.duracaoMs).filter((v): v is number => typeof v === "number")),
      revisaoMs: mediana(amostras),
      revisaoP90Ms: percentil(amostras, 90),
    },
    revisaoPendente: semRevisao,
    achados: { total: r.achados, abertos: r.abertos, confirmados: r.confirmados, refutados: r.refutados },
    piloto: piloto[0] ?? null,
  };
}

export type ItemDoRoteiro = {
  exigencia: Exigencia;
  estado: EstadoExigencia;
  justificativa: string | null;
  vinculos: { questoes: string[]; achados: number[] };
  decididoEm: Date | null;
  /** Material dos autos que pode cobrir o item (sugestão, não prova). */
  sugestao: Sugestao;
};

/** Material já conferido do processo, que o roteiro oferece como sugestão. */
async function materialDoProcesso(userId: string, processoId: string) {
  const [questoes, achados] = await Promise.all([
    pool.query<{ id: string; pergunta: string; decisao: string | null; conclusao: string | null }>(
      `select q.id, q.pergunta, u.decisao, u.resposta ->> 'conclusao' as conclusao
         from autos_questoes q
         left join lateral (select a.decisao, a.resposta from autos_analises a
                             where a.questao_id = q.id and a.status = 'concluida'
                             order by a.criada_em desc limit 1) u on true
        where q.processo_id = $1 and q.user_id = $2
        order by q.criada_em desc`,
      [processoId, userId],
    ),
    pool.query<{ id: number; titulo: string; indicio: string; estado: string }>(
      `select id::int, titulo, indicio, estado from autos_achados
        where processo_id = $1 and user_id = $2 and estado <> 'refutado'
        order by prioridade desc, id`,
      [processoId, userId],
    ),
  ]);
  return {
    questoes: questoes.rows.map((q) => ({ id: q.id, pergunta: q.pergunta, decisao: q.decisao, texto: `${q.pergunta} ${q.conclusao ?? ""}` })),
    achados: achados.rows.map((a) => ({ id: a.id, titulo: a.titulo, estado: a.estado, texto: `${a.titulo} ${a.indicio}` })),
  };
}

export type Roteiro = {
  rito: Rito;
  itens: ItemDoRoteiro[];
  /** Para a tela mostrar o que foi vinculado e o que pode ser. */
  questoes: { id: string; pergunta: string; decisao: string | null }[];
  achados: { id: number; titulo: string; estado: string }[];
};

export async function roteiroDoProcesso(userId: string, processoId: string, rito: Rito = "contestacao_civel"): Promise<Roteiro> {
  const [material, salvos] = await Promise.all([
    materialDoProcesso(userId, processoId),
    db
      .select()
      .from(autosRoteiro)
      .where(and(eq(autosRoteiro.processoId, processoId), eq(autosRoteiro.userId, userId), eq(autosRoteiro.rito, rito))),
  ]);
  const porExigencia = new Map(salvos.map((s) => [s.exigencia, s]));

  // Material removido depois (os autos foram excluídos, a questão foi apagada) sai
  // dos vínculos na leitura: o roteiro não afirma ter ligado o que já não existe.
  const idsDeQuestoes = new Set(material.questoes.map((q) => q.id));
  const idsDeAchados = new Set(material.achados.map((a) => a.id));
  const itens = ROTEIROS[rito].map((exigencia) => {
    const salvo = porExigencia.get(exigencia.id);
    const vinculos = salvo?.vinculos ?? { questoes: [], achados: [] };
    return {
      exigencia,
      estado: (salvo?.estado ?? "pendente") as EstadoExigencia,
      justificativa: salvo?.justificativa ?? null,
      vinculos: {
        questoes: vinculos.questoes.filter((id) => idsDeQuestoes.has(id)),
        achados: vinculos.achados.filter((id) => idsDeAchados.has(id)),
      },
      decididoEm: salvo?.decididoEm ?? null,
      sugestao: sugerirMaterial(exigencia, material),
    };
  });

  return {
    rito,
    itens,
    questoes: material.questoes.map(({ id, pergunta, decisao }) => ({ id, pergunta, decisao })),
    achados: material.achados.map(({ id, titulo, estado }) => ({ id, titulo, estado })),
  };
}
