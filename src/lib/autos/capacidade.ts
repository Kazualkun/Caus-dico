import "server-only";
import { pool } from "@/db";
import { custoDoDossie, type Precos } from "./medidas";

/*
 * Instrumento de capacidade (Causídico 2.0 · Etapa 5, p. 83: "dimensionar
 * capacidade com p95, taxa de falhas, custo de reprocessamento, duração da fila
 * e custo por dossiê revisado").
 *
 * Tudo sai do que o banco já guarda, com o denominador declarado em cada número.
 * Onde o dado não existe, o relatório diz que não existe em vez de estimar:
 *
 * - o tempo por página não é gravado (só por arquivo), então a leitura aparece
 *   como páginas por segundo e segundos por página do arquivo; o p95 por página
 *   vem de `npm run autos:medir`, que mede fora do banco;
 * - o instante em que a leitura de um arquivo começou não é gravado, então a
 *   fila dos autos aparece como "do envio até a leitura concluída", que é o que
 *   o advogado sente, não como espera na fila;
 * - a fila de IA guarda os três instantes (pedido, início, fim), então espera e
 *   duração são medidas de verdade.
 *
 * O custo é modelado, não medido: as horas de processamento vêm do banco e os
 * preços vêm de quem roda o relatório (src/lib/autos/medidas.ts).
 */

export const VERSAO_CAPACIDADE = "capacidade-1";

const quantis = (coluna: string, alias: string) =>
  `percentile_cont(0.5) within group (order by ${coluna}) as "${alias}P50",
   percentile_cont(0.95) within group (order by ${coluna}) as "${alias}P95"`;

export type Capacidade = {
  janela: { dias: number; de: Date; ate: Date };
  leitura: {
    arquivos: number;
    paginas: number;
    segundos: number;
    paginasPorSegundo: number | null;
    /** Segundos por página, por arquivo (o p95 por página vem do autos:medir). */
    segundosPorPaginaP50: number | null;
    segundosPorPaginaP95: number | null;
    falhas: number;
    protegidos: number;
  };
  ocr: { arquivos: number; paginas: number; falhas: number; indisponivel: number; emRevisao: number; segundosP50: number | null; segundosP95: number | null };
  entrega: { arquivos: number; segundosP50: number | null; segundosP95: number | null };
  filaIa: {
    tarefas: number;
    esperaP50: number | null;
    esperaP95: number | null;
    duracaoP50: number | null;
    duracaoP95: number | null;
    erros: number;
    taxaDeErro: number | null;
    /** Tarefas que voltaram para a fila por abandono (tentativas acima de 1). */
    retomadas: number;
  };
  validacao: { analises: number; respondidas: number; bloqueadas: number; abstidas: number; erros: number; duracaoP50: number | null; duracaoP95: number | null };
  reprocessamento: { versoes: number; paginasNovas: number; paginasNoManifesto: number; fracaoRelidaP50: number | null };
  ia: { chamadas: number; tokensEntrada: number; tokensSaida: number; segundos: number; falhas: number };
  dossies: { comAutos: number; comAnalise: number; revisados: number };
  custo: ReturnType<typeof custoDoDossie> & { porDossieRevisado: number | null };
  precos: Precos;
};

/**
 * Relatório de capacidade da janela. `userId` limita a uma conta (útil num banco
 * compartilhado); sem ele, é o servidor inteiro.
 */
export async function capacidadeDoPeriodo({ dias = 30, userId = null, precos }: { dias?: number; userId?: string | null; precos: Precos }): Promise<Capacidade> {
  const filtro = userId ? "and user_id = $2" : "";
  const p = userId ? [dias, userId] : [dias];

  const [leitura, ocr, fila, analises, reprocessamento, ia, dossies] = await Promise.all([
    pool.query<{
      arquivos: number;
      paginas: number;
      segundos: number;
      segundosPorPaginaP50: number | null;
      segundosPorPaginaP95: number | null;
      falhas: number;
      protegidos: number;
    }>(
      `select count(*) filter (where status = 'concluido')::int as arquivos,
              coalesce(sum(paginas) filter (where status = 'concluido'), 0)::int as paginas,
              coalesce(sum(extract(epoch from (concluido_em - criado_em))) filter (where status = 'concluido'), 0)::float as segundos,
              ${quantis("extract(epoch from (concluido_em - criado_em)) / greatest(paginas, 1)", "segundosPorPagina")},
              count(*) filter (where status = 'falha')::int as falhas,
              count(*) filter (where status = 'protegido')::int as protegidos
         from autos_arquivos
        where criado_em > now() - make_interval(days => $1) ${filtro}`,
      p,
    ),
    pool.query<{ arquivos: number; paginas: number; falhas: number; indisponivel: number; emRevisao: number; segundosP50: number | null; segundosP95: number | null }>(
      `select count(*) filter (where ocr_status = 'concluido')::int as arquivos,
              coalesce(sum(ocr_feitas) filter (where ocr_status = 'concluido'), 0)::int as paginas,
              count(*) filter (where ocr_status = 'falha')::int as falhas,
              count(*) filter (where ocr_status = 'indisponivel')::int as indisponivel,
              (select count(*)::int from autos_paginas g
                where g.estado = 'suspeita' and g.revisada_em is null
                  and g.lida_em > now() - make_interval(days => $1) ${userId ? "and g.user_id = $2" : ""}) as "emRevisao",
              ${quantis("extract(epoch from (ocr_batimento_em - concluido_em)) / greatest(ocr_feitas, 1)", "segundos")}
         from autos_arquivos
        where criado_em > now() - make_interval(days => $1) and ocr_status is not null ${filtro}`,
      p,
    ),
    pool.query<{
      tarefas: number;
      esperaP50: number | null;
      esperaP95: number | null;
      duracaoP50: number | null;
      duracaoP95: number | null;
      erros: number;
      retomadas: number;
    }>(
      `select count(*)::int as tarefas,
              ${quantis("extract(epoch from (iniciada_em - criada_em))", "espera")},
              ${quantis("extract(epoch from (concluida_em - iniciada_em))", "duracao")},
              count(*) filter (where status = 'erro')::int as erros,
              count(*) filter (where tentativas > 1)::int as retomadas
         from tarefas_ia
        where criada_em > now() - make_interval(days => $1) ${filtro}`,
      p,
    ),
    pool.query<{ analises: number; respondidas: number; bloqueadas: number; abstidas: number; erros: number; duracaoP50: number | null; duracaoP95: number | null }>(
      `select count(*)::int as analises,
              count(*) filter (where decisao = 'respondida')::int as respondidas,
              count(*) filter (where decisao = 'bloqueada')::int as bloqueadas,
              count(*) filter (where decisao = 'abstida')::int as abstidas,
              count(*) filter (where status = 'erro')::int as erros,
              ${quantis("duracao_ms / 1000.0", "duracao")}
         from autos_analises
        where criada_em > now() - make_interval(days => $1) ${filtro}`,
      p,
    ),
    // Reprocessamento: por versão, quantas páginas foram lidas de novo e quantas
    // o manifesto trouxe. Página relida é a registrada depois de a versão abrir.
    pool.query<{ versoes: number; paginasNovas: number; paginasNoManifesto: number; fracaoRelidaP50: number | null }>(
      `with versao as (
         select i.id, i.criada_em,
                (select coalesce(sum(a.paginas), 0)::int from autos_recebimentos r
                   join autos_arquivos a on a.id = r.arquivo_id where r.importacao_id = i.id) as manifesto,
                (select count(*)::int from autos_paginas g
                   join autos_recebimentos r on r.arquivo_id = g.arquivo_id
                  where r.importacao_id = i.id and g.registrada_em >= i.criada_em) as novas
           from autos_importacoes i
          where i.criada_em > now() - make_interval(days => $1) and i.status = 'concluida' ${userId ? "and i.user_id = $2" : ""})
       select count(*)::int as versoes,
              coalesce(sum(novas), 0)::int as "paginasNovas",
              coalesce(sum(manifesto), 0)::int as "paginasNoManifesto",
              percentile_cont(0.5) within group (order by novas::float / greatest(manifesto, 1)) as "fracaoRelidaP50"
         from versao`,
      p,
    ),
    pool.query<{ chamadas: number; tokensEntrada: number; tokensSaida: number; segundos: number; falhas: number }>(
      `select count(*)::int as chamadas,
              coalesce(sum(input_tokens), 0)::int as "tokensEntrada",
              coalesce(sum(output_tokens), 0)::int as "tokensSaida",
              coalesce(sum(duracao_ms), 0) / 1000.0 as segundos,
              count(*) filter (where not sucesso)::int as falhas
         from ai_usage
        where created_at > now() - make_interval(days => $1) ${filtro}`,
      p,
    ),
    pool.query<{ comAutos: number; comAnalise: number; revisados: number }>(
      `with autos as (select distinct processo_id from autos_arquivos
                       where criado_em > now() - make_interval(days => $1) ${filtro}),
            analisados as (select distinct processo_id from autos_analises
                            where status = 'concluida' and criada_em > now() - make_interval(days => $1) ${filtro}),
            decididos as (
              select distinct processo_id from autos_achados where decidido_em > now() - make_interval(days => $1) ${filtro}
              union
              select distinct processo_id from autos_roteiro where decidido_em > now() - make_interval(days => $1) ${filtro}
              union
              select distinct p.processo_id from autos_leituras l join autos_paginas p on p.id = l.pagina_id
               where l.rota = 'humana' and l.criada_em > now() - make_interval(days => $1) ${userId ? "and p.user_id = $2" : ""})
       select (select count(*)::int from autos) as "comAutos",
              (select count(*)::int from analisados) as "comAnalise",
              (select count(*)::int from analisados where processo_id in (select processo_id from decididos)) as revisados`,
      p,
    ),
  ]);

  const l = leitura.rows[0];
  const o = ocr.rows[0];
  const f = fila.rows[0];
  const a = analises.rows[0];
  const r = reprocessamento.rows[0];
  const u = ia.rows[0];
  const d = dossies.rows[0];

  // O OCR e a leitura rodam na CPU do servidor; as chamadas de IA, na GPU.
  const custo = custoDoDossie(
    { cpuSegundos: Number(l.segundos), gpuSegundos: Number(u.segundos), tokens: u.tokensEntrada + u.tokensSaida },
    precos,
  );

  return {
    janela: { dias, de: new Date(Date.now() - dias * 86_400_000), ate: new Date() },
    leitura: {
      arquivos: l.arquivos,
      paginas: l.paginas,
      segundos: Number(l.segundos),
      paginasPorSegundo: Number(l.segundos) > 0 ? l.paginas / Number(l.segundos) : null,
      segundosPorPaginaP50: l.segundosPorPaginaP50,
      segundosPorPaginaP95: l.segundosPorPaginaP95,
      falhas: l.falhas,
      protegidos: l.protegidos,
    },
    ocr: { ...o, segundosP50: o.segundosP50, segundosP95: o.segundosP95 },
    entrega: { arquivos: l.arquivos, segundosP50: l.segundosPorPaginaP50, segundosP95: l.segundosPorPaginaP95 },
    filaIa: {
      tarefas: f.tarefas,
      esperaP50: f.esperaP50,
      esperaP95: f.esperaP95,
      duracaoP50: f.duracaoP50,
      duracaoP95: f.duracaoP95,
      erros: f.erros,
      taxaDeErro: f.tarefas ? f.erros / f.tarefas : null,
      retomadas: f.retomadas,
    },
    validacao: a,
    reprocessamento: r,
    ia: { ...u, segundos: Number(u.segundos) },
    dossies: d,
    custo: { ...custo, porDossieRevisado: d.revisados ? custo.total / d.revisados : null },
    precos,
  };
}
