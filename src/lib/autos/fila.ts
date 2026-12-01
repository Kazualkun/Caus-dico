import "server-only";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { db, pool } from "@/db";
import { autosArquivos, autosImportacoes, autosLeituras, autosPaginas, autosRecebimentos } from "@/db/schema";
import { varrerInvestigacao } from "./investigacao";
import { lerOriginal } from "./armazenamento";
import { classificarOcr, detectarCarimbos, hashDoTexto } from "./classificacao";
import { autosHabilitado } from "./habilitado";
import { atualizarMencoesPendentes, garantirLeituraNativa, marcarMencoesDesatualizadas, registrarMencoes, substituirMencoes } from "./historico";
import { abrirPdf, fecharPdf, lerPagina, PdfInvalidoError, PdfProtegidoError, VERSAO_LEITOR, type LeituraPagina } from "./leitor";
import { lerPorOcr, ocrHabilitado, OcrIndisponivelError, VERSAO_OCR } from "./ocr";

/*
 * Fila da leitura dos autos (Causídico 2.0 · M01), em duas etapas por arquivo:
 *
 * 1. Leitura nativa: abre o PDF e lê todas as páginas em lotes de 25, cada lote
 *    gravado numa transação com o ponto de retomada (`paginas_lidas`). Rápida: dá o
 *    primeiro índice dos autos.
 * 2. OCR seletivo: só as páginas digitalizadas ou com texto nativo duvidoso, uma a
 *    uma, cada uma gravada com a sua leitura no histórico (`autos_leituras`).
 *
 * As duas etapas usam a mesma ideia de concessão: o número da tentativa vai em
 * cada gravação, e quem a perdeu (outro trabalhador retomou o arquivo, ou o
 * advogado apagou os autos) não grava mais. Se o processo cair, outra tentativa
 * continua de onde parou, sem refazer o que já foi publicado.
 *
 * A leitura nativa tem prioridade sobre o OCR. AUTOS_PARALELO e AUTOS_OCR_PARALELO
 * definem quantos arquivos cada etapa trata ao mesmo tempo (padrão 1 e 1);
 * AUTOS_FILA=false desliga a execução neste processo.
 */

const VAGAS_LEITURA = Math.max(1, Number(process.env.AUTOS_PARALELO ?? 1) || 1);
const VAGAS_OCR = Math.max(1, Number(process.env.AUTOS_OCR_PARALELO ?? 1) || 1);
/** Tamanho máximo de cada arquivo enviado (volumes maiores são divididos pelo advogado). */
export const TAMANHO_MAXIMO_AUTOS = Math.max(1, Number(process.env.AUTOS_TAMANHO_MAXIMO_MB ?? 300) || 300) * 1024 * 1024;
const LOTE = 25;
const BATIMENTO_MS = 15_000;
const ABANDONO_SEGUNDOS = 90;
const MAX_TENTATIVAS = 3;
const VARREDURA_MS = 5_000;

type EstadoFila = { leituras: number; ocrs: number; buscando: boolean; deNovo: boolean };
const global = globalThis as unknown as { filaAutos?: EstadoFila };

/**
 * Liga a execução da fila neste processo: no servidor web (src/instrumentation.ts),
 * a menos que AUTOS_FILA=false, ou num processo trabalhador separado
 * (npm run autos:trabalhar), que passa `separado`.
 */
export function iniciarFilaAutos({ separado = false } = {}) {
  if (global.filaAutos || !autosHabilitado() || (!separado && process.env.AUTOS_FILA === "false")) return;
  global.filaAutos = { leituras: 0, ocrs: 0, buscando: false, deNovo: false };
  void marcarMencoesDesatualizadas()
    .then((n) => n && console.warn(`[autos] ${n} página(s) com menções de versão anterior: reprocessando`))
    .catch((e) => console.error("[autos] falha ao conferir a versão das menções", e));
  const varrer = () =>
    void recuperarAbandonados()
      .then(() => atualizarMencoesPendentes())
      .catch((e) => console.error("[autos] falha ao atualizar menções", e))
      .finally(acordarFilaAutos);
  varrer();
  setInterval(varrer, VARREDURA_MS).unref();
}

export function acordarFilaAutos() {
  const f = global.filaAutos;
  if (!f) return;
  if (f.buscando) {
    f.deNovo = true;
    return;
  }
  f.buscando = true;
  void (async () => {
    try {
      while (f.leituras < VAGAS_LEITURA) {
        const concessao = await reivindicar("leitura");
        if (!concessao) break;
        f.leituras++;
        void lerArquivo(concessao.id, concessao.tentativa).finally(() => {
          f.leituras--;
          acordarFilaAutos();
        });
      }
      while (f.ocrs < VAGAS_OCR) {
        const concessao = await reivindicar("ocr");
        if (!concessao) break;
        f.ocrs++;
        void fazerOcr(concessao.id, concessao.tentativa).finally(() => {
          f.ocrs--;
          acordarFilaAutos();
        });
      }
    } catch (e) {
      console.error("[autos] falha ao buscar arquivos", e);
    } finally {
      f.buscando = false;
      if (f.deNovo) {
        f.deNovo = false;
        acordarFilaAutos();
      }
    }
  })();
}

/**
 * Próximo arquivo da etapa: primeiro de quem tem menos arquivos nela, depois o mais
 * antigo. O número da tentativa é a concessão.
 */
async function reivindicar(etapa: "leitura" | "ocr"): Promise<{ id: string; tentativa: number } | null> {
  const [status, batimento, tentativas] =
    etapa === "leitura" ? ["status", "batimento_em", "tentativas"] : ["ocr_status", "ocr_batimento_em", "ocr_tentativas"];
  const { rows } = await pool.query<{ id: string; tentativa: number }>(
    `update autos_arquivos set ${status} = 'processando', ${batimento} = now(), ${tentativas} = ${tentativas} + 1
      where id = (
        select a.id from autos_arquivos a
         where a.${status} = 'na_fila'
         order by (select count(*) from autos_arquivos r where r.user_id = a.user_id and r.${status} = 'processando'),
                  a.criado_em, a.ordem
         limit 1
         for update skip locked)
      returning id, ${tentativas} as tentativa`,
  );
  return rows[0] ?? null;
}

async function recuperarAbandonados() {
  try {
    const leitura = await pool.query(
      `update autos_arquivos
          set status = case when tentativas >= $1 then 'falha' else 'na_fila' end,
              erro = case when tentativas >= $1 then 'A leitura foi interrompida repetidas vezes.' else erro end
        where status = 'processando' and batimento_em < now() - make_interval(secs => $2)`,
      [MAX_TENTATIVAS, ABANDONO_SEGUNDOS],
    );
    const ocr = await pool.query(
      `update autos_arquivos
          set ocr_status = case when ocr_tentativas >= $1 then 'falha' else 'na_fila' end,
              ocr_erro = case when ocr_tentativas >= $1 then 'O OCR foi interrompido repetidas vezes.' else ocr_erro end
        where ocr_status = 'processando' and ocr_batimento_em < now() - make_interval(secs => $2)`,
      [MAX_TENTATIVAS, ABANDONO_SEGUNDOS],
    );
    const total = (leitura.rowCount ?? 0) + (ocr.rowCount ?? 0);
    if (total) console.warn(`[autos] ${total} leitura(s) interrompida(s) retomada(s)`);
  } catch (e) {
    console.error("[autos] falha ao recuperar leituras", e);
  }
}

const pausa = () => new Promise<void>((ok) => setImmediate(ok));

// ---------------------------------------------------------------------------
// Etapa 1: leitura nativa
// ---------------------------------------------------------------------------

/**
 * Lê um arquivo do ponto de retomada até o fim. Cada gravação confere que o arquivo
 * ainda existe e continua com esta concessão: se o advogado apagou o dossiê no meio
 * da leitura, ou outro trabalhador retomou o arquivo, nada mais é publicado por aqui.
 */
export async function lerArquivo(id: string, tentativa: number) {
  const [arquivo] = await db.select().from(autosArquivos).where(eq(autosArquivos.id, id)).limit(1);
  if (!arquivo) return;
  const comConcessao = and(eq(autosArquivos.id, id), eq(autosArquivos.status, "processando"), eq(autosArquivos.tentativas, tentativa));

  const batimento = setInterval(() => {
    void db
      .update(autosArquivos)
      .set({ batimentoEm: new Date() })
      .where(comConcessao)
      .catch((e) => console.error("[autos] falha no batimento", id, e));
  }, BATIMENTO_MS);

  try {
    const bytes = await lerOriginal(arquivo.chaveObjeto, arquivo.sha256);
    const { documento, paginas, metadados } = await abrirPdf(bytes);
    try {
      await db.update(autosArquivos).set({ paginas, metadados, versaoLeitor: VERSAO_LEITOR }).where(comConcessao);

      for (let inicio = arquivo.paginasLidas + 1; inicio <= paginas; inicio += LOTE) {
        const fim = Math.min(paginas, inicio + LOTE - 1);
        const lote: LeituraPagina[] = [];
        for (let n = inicio; n <= fim; n++) {
          lote.push(await lerPagina(documento, n));
          await pausa(); // devolve a vez ao servidor entre páginas
        }
        const continua = await db.transaction(async (tx) => {
          const [atual] = await tx
            .update(autosArquivos)
            .set({ paginasLidas: fim, batimentoEm: new Date() })
            .where(comConcessao)
            .returning({ id: autosArquivos.id });
          if (!atual) return false;
          const gravadas = await tx
            .insert(autosPaginas)
            .values(
              lote.map((p) => ({
                ...p,
                arquivoId: id,
                processoId: arquivo.processoId,
                userId: arquivo.userId,
                versaoLeitor: VERSAO_LEITOR,
              })),
            )
            .onConflictDoNothing({ target: [autosPaginas.arquivoId, autosPaginas.numero] })
            .returning({ id: autosPaginas.id, texto: autosPaginas.texto });
          await registrarMencoes(
            tx,
            gravadas.map((g) => ({ ...g, processoId: arquivo.processoId, userId: arquivo.userId })),
          );
          return true;
        });
        if (!continua) return;
      }
    } finally {
      await fecharPdf(documento).catch(() => {});
    }

    const versao = await possivelVersao(id, arquivo.processoId);
    await db.transaction(async (tx) => {
      const [concluido] = await tx
        .update(autosArquivos)
        .set({ status: "concluido", erro: null, concluidoEm: new Date(), possivelVersaoDe: versao?.arquivoId ?? null, sobreposicao: versao?.percentual ?? null })
        .where(comConcessao)
        .returning({ id: autosArquivos.id });
      if (concluido) await encaminharParaOcr(tx, id);
    });
  } catch (e) {
    const protegido = e instanceof PdfProtegidoError;
    const conhecido = protegido || e instanceof PdfInvalidoError;
    if (!conhecido) console.error("[autos] falha ao ler", id, e);
    await db
      .update(autosArquivos)
      .set({
        status: protegido ? "protegido" : "falha",
        erro: conhecido ? (e as Error).message : "Não foi possível ler o arquivo. Tente reprocessar; se persistir, exporte o PDF de novo.",
        concluidoEm: new Date(),
      })
      .where(comConcessao)
      .catch(() => {});
  } finally {
    clearInterval(batimento);
    await concluirImportacoesProntas(id).catch((e) => console.error("[autos] falha ao concluir importação", e));
  }
}

type Transacao = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** Páginas digitalizadas ou com texto nativo duvidoso vão para o OCR seletivo. */
async function encaminharParaOcr(tx: Transacao, arquivoId: string) {
  const marcadas = await tx
    .update(autosPaginas)
    .set({ ocr: "na_fila" })
    .where(and(eq(autosPaginas.arquivoId, arquivoId), inArray(autosPaginas.estado, ["aguarda_ocr", "suspeita"]), sql`${autosPaginas.ocr} is null`))
    .returning({ id: autosPaginas.id });
  if (!marcadas.length) return;
  await tx
    .update(autosArquivos)
    .set({
      ocrStatus: ocrHabilitado() ? "na_fila" : "indisponivel",
      ocrErro: ocrHabilitado() ? null : "O OCR está desligado neste servidor (OCR_HABILITADO=false).",
      ocrPaginas: sql`${autosArquivos.ocrPaginas} + ${marcadas.length}`,
    })
    .where(eq(autosArquivos.id, arquivoId));
}

// ---------------------------------------------------------------------------
// Etapa 2: OCR seletivo
// ---------------------------------------------------------------------------

/**
 * OCR das páginas do arquivo que estão na fila. No ponto de retomada não há
 * contador: a página feita sai da fila (`ocr` = concluido) na mesma transação que
 * grava a leitura, então uma nova tentativa só vê as que faltam.
 *
 * Qual leitura vale: na página digitalizada, a do OCR. Na página com texto nativo
 * duvidoso, a do OCR só se ela sair legível; senão continua a nativa, em revisão.
 * Todas as tentativas ficam no histórico.
 */
export async function fazerOcr(id: string, tentativa: number) {
  const [arquivo] = await db.select().from(autosArquivos).where(eq(autosArquivos.id, id)).limit(1);
  if (!arquivo) return;
  const comConcessao = and(eq(autosArquivos.id, id), eq(autosArquivos.ocrStatus, "processando"), eq(autosArquivos.ocrTentativas, tentativa));

  const batimento = setInterval(() => {
    void db
      .update(autosArquivos)
      .set({ ocrBatimentoEm: new Date() })
      .where(comConcessao)
      .catch((e) => console.error("[autos] falha no batimento do OCR", id, e));
  }, BATIMENTO_MS);

  try {
    if (!ocrHabilitado()) throw new OcrIndisponivelError("O OCR está desligado neste servidor (OCR_HABILITADO=false).");
    const bytes = await lerOriginal(arquivo.chaveObjeto, arquivo.sha256);
    const { documento } = await abrirPdf(bytes);
    try {
      for (;;) {
        const pendentes = await db
          .select({ id: autosPaginas.id, numero: autosPaginas.numero, estado: autosPaginas.estado, texto: autosPaginas.texto, folha: autosPaginas.folha })
          .from(autosPaginas)
          .where(and(eq(autosPaginas.arquivoId, id), eq(autosPaginas.ocr, "na_fila")))
          .orderBy(asc(autosPaginas.numero))
          .limit(10);
        if (!pendentes.length) break;

        for (const pagina of pendentes) {
          let leitura;
          try {
            leitura = await lerPorOcr(documento, pagina.numero);
          } catch (e) {
            if (e instanceof OcrIndisponivelError) throw e;
            console.error("[autos] falha no OCR da página", id, pagina.numero, e);
            const continua = await gravarFalhaDeOcr(comConcessao, pagina.id, e);
            if (!continua) return;
            continue;
          }

          const { estado, qualidade } = classificarOcr({ texto: leitura.texto, confianca: leitura.confianca, divergente: Boolean(leitura.divergencias) });
          const vale = pagina.estado === "aguarda_ocr" || estado === "legivel";
          const continua = await db.transaction(async (tx) => {
            const [atual] = await tx
              .update(autosArquivos)
              .set({ ocrFeitas: sql`${autosArquivos.ocrFeitas} + 1`, ocrBatimentoEm: new Date() })
              .where(comConcessao)
              .returning({ id: autosArquivos.id });
            if (!atual) return false;
            await garantirLeituraNativa(tx, pagina.id);
            await tx.insert(autosLeituras).values({
              paginaId: pagina.id,
              rota: "ocr",
              versao: VERSAO_OCR,
              estado,
              texto: leitura.texto,
              confianca: leitura.confianca,
              vigente: vale,
              detalhes: {
                dpi: leitura.dpi,
                criticos: leitura.criticos,
                palavrasFracas: leitura.palavrasFracas,
                segunda: leitura.segunda,
                divergencias: leitura.divergencias,
                duracaoMs: leitura.duracaoMs,
              },
            });
            if (vale) {
              await tx
                .update(autosPaginas)
                .set({
                  ocr: "concluido",
                  estado,
                  rota: "ocr",
                  texto: leitura.texto,
                  caracteres: leitura.texto.length,
                  qualidade,
                  confianca: leitura.confianca,
                  hashTexto: estado === "legivel" ? hashDoTexto(leitura.texto) : null,
                  versaoLeitor: VERSAO_OCR,
                  divergencias: leitura.divergencias,
                  textoNativo: pagina.texto || null,
                  folha: pagina.folha ?? detectarCarimbos(leitura.texto).folha,
                  lidaEm: new Date(),
                })
                .where(eq(autosPaginas.id, pagina.id));
              await substituirMencoes(tx, { id: pagina.id, processoId: arquivo.processoId, userId: arquivo.userId }, leitura.texto);
            } else {
              await tx.update(autosPaginas).set({ ocr: "concluido" }).where(eq(autosPaginas.id, pagina.id));
            }
            return true;
          });
          if (!continua) return;
          await pausa();
        }
      }
    } finally {
      await fecharPdf(documento).catch(() => {});
    }

    // Com o texto das páginas digitalizadas, a comparação de versões pode mudar.
    const versao = await possivelVersao(id, arquivo.processoId);
    await db
      .update(autosArquivos)
      .set({ ocrStatus: "concluido", ocrErro: null, possivelVersaoDe: versao?.arquivoId ?? null, sobreposicao: versao?.percentual ?? null })
      .where(comConcessao);
  } catch (e) {
    const indisponivel = e instanceof OcrIndisponivelError;
    if (!indisponivel) console.error("[autos] falha no OCR", id, e);
    else console.warn("[autos] OCR indisponível:", (e as Error).message);
    await db
      .update(autosArquivos)
      .set({
        ocrStatus: indisponivel ? "indisponivel" : "falha",
        ocrErro: indisponivel ? (e as Error).message : "O OCR deste arquivo falhou. Tente de novo; as páginas já lidas continuam valendo.",
      })
      .where(comConcessao)
      .catch(() => {});
  } finally {
    clearInterval(batimento);
    await concluirImportacoesProntas(id).catch((e) => console.error("[autos] falha ao concluir importação", e));
  }
}

async function gravarFalhaDeOcr(comConcessao: ReturnType<typeof and>, paginaId: number, e: unknown) {
  return db.transaction(async (tx) => {
    const [atual] = await tx
      .update(autosArquivos)
      .set({ ocrFeitas: sql`${autosArquivos.ocrFeitas} + 1`, ocrBatimentoEm: new Date() })
      .where(comConcessao)
      .returning({ id: autosArquivos.id });
    if (!atual) return false;
    await garantirLeituraNativa(tx, paginaId);
    await tx.insert(autosLeituras).values({
      paginaId,
      rota: "ocr",
      versao: VERSAO_OCR,
      estado: "falha",
      detalhes: { erro: (e instanceof Error ? e.message : String(e)).slice(0, 300) },
    });
    await tx.update(autosPaginas).set({ ocr: "falha" }).where(eq(autosPaginas.id, paginaId));
    return true;
  });
}

// ---------------------------------------------------------------------------
// Versões, importações e nova tentativa
// ---------------------------------------------------------------------------

/**
 * Possível duplicata de versão: outro arquivo do processo que tem metade ou mais
 * das páginas legíveis deste com o mesmo conteúdo. O arquivo não é descartado:
 * datas, assinaturas e diferenças materiais ficam preservadas para comparação.
 */
async function possivelVersao(arquivoId: string, processoId: string) {
  const { rows } = await pool.query<{ arquivoId: string; comuns: number; total: number }>(
    `with deste as (
       select distinct hash_texto from autos_paginas
        where arquivo_id = $1 and estado = 'legivel' and hash_texto is not null
     )
     select o.arquivo_id as "arquivoId", count(distinct o.hash_texto)::int as comuns, (select count(*)::int from deste) as total
       from autos_paginas o
       join deste d on d.hash_texto = o.hash_texto
      where o.processo_id = $2 and o.arquivo_id <> $1
      group by o.arquivo_id
      order by comuns desc
      limit 1`,
    [arquivoId, processoId],
  );
  const r = rows[0];
  if (!r || !r.total) return null;
  const percentual = Math.round((r.comuns / r.total) * 100);
  return percentual >= 50 ? { arquivoId: r.arquivoId, percentual } : null;
}

/** A importação fechada termina quando todos os arquivos dela têm leitura e OCR encerrados. */
async function concluirImportacoesProntas(arquivoId: string) {
  const importacoes = await db
    .select({ id: autosRecebimentos.importacaoId })
    .from(autosRecebimentos)
    .where(eq(autosRecebimentos.arquivoId, arquivoId));
  for (const { id } of importacoes) await concluirSeProntas(id);
}

export async function concluirSeProntas(importacaoId: string) {
  const [concluida] = await db
    .update(autosImportacoes)
    .set({ status: "concluida", concluidaEm: new Date() })
    .where(
      and(
        eq(autosImportacoes.id, importacaoId),
        eq(autosImportacoes.status, "processando"),
        sql`not exists (
          select 1 from ${autosRecebimentos} r join ${autosArquivos} a on a.id = r.arquivo_id
           where r.importacao_id = ${importacaoId}
             and (a.status in ('na_fila', 'processando') or a.ocr_status in ('na_fila', 'processando')))`,
      ),
    )
    .returning({ userId: autosImportacoes.userId, processoId: autosImportacoes.processoId });

  // Versão lida por inteiro: a investigação procura os sinais dos autos novos
  // (M05). Falha de detector não pode derrubar a fila de leitura.
  if (concluida) {
    try {
      await varrerInvestigacao(concluida.userId, concluida.processoId);
    } catch (e) {
      console.error("[autos/investigacao] varredura falhou", concluida.processoId, e);
    }
  }
}

/**
 * Nova tentativa para arquivos com falha: a leitura nativa continua do ponto de
 * retomada; o OCR refaz só as páginas que falharam ou ficaram na fila. As
 * importações deles voltam para "processando".
 */
export async function reenfileirar(arquivoIds: string[]) {
  if (!arquivoIds.length) return;
  const releitura = await db
    .update(autosArquivos)
    .set({ status: "na_fila", erro: null, concluidoEm: null })
    .where(and(inArray(autosArquivos.id, arquivoIds), eq(autosArquivos.status, "falha")))
    .returning({ id: autosArquivos.id });
  const novoOcr = await db
    .update(autosArquivos)
    .set({ ocrStatus: "na_fila", ocrErro: null })
    .where(and(inArray(autosArquivos.id, arquivoIds), inArray(autosArquivos.ocrStatus, ["falha", "indisponivel"])))
    .returning({ id: autosArquivos.id });
  if (novoOcr.length) {
    await db
      .update(autosPaginas)
      .set({ ocr: "na_fila" })
      .where(and(inArray(autosPaginas.arquivoId, novoOcr.map((a) => a.id)), eq(autosPaginas.ocr, "falha")));
  }
  const reabertos = [...releitura, ...novoOcr].map((r) => r.id);
  if (!reabertos.length) return;
  await db
    .update(autosImportacoes)
    .set({ status: "processando", concluidaEm: null })
    .where(
      and(
        eq(autosImportacoes.status, "concluida"),
        inArray(autosImportacoes.id, db.select({ id: autosRecebimentos.importacaoId }).from(autosRecebimentos).where(inArray(autosRecebimentos.arquivoId, reabertos))),
      ),
    );
  acordarFilaAutos();
}
