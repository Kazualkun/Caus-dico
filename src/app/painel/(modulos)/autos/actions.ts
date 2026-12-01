"use server";

import { revalidatePath } from "next/cache";
import { notFound, redirect } from "next/navigation";
import { and, count, eq, inArray, max, or, sql } from "drizzle-orm";
import { db } from "@/db";
import { autosAchados, autosAnalises, autosArquivos, autosConsultas, autosImportacoes, autosLeituras, autosPaginas, autosPiloto, autosQuestoes, autosRecebimentos, autosRoteiro, processos } from "@/db/schema";
import { requireSubscriber } from "@/lib/auth";
import { clienteDoUsuario } from "@/lib/crm";
import { removerOriginaisDoProcesso } from "@/lib/autos/armazenamento";
import { hashDoTexto, normalizarTexto, qualidadeDoTexto, textoUtil } from "@/lib/autos/classificacao";
import { garantirLeituraNativa, substituirMencoes } from "@/lib/autos/historico";
import { concluirSeProntas, reenfileirar } from "@/lib/autos/fila";
import { autosHabilitado } from "@/lib/autos/habilitado";
import { processoDoUsuario } from "@/lib/autos/dossie";
import { questaoDoUsuario } from "@/lib/autos/questoes";
import { varrerInvestigacao } from "@/lib/autos/investigacao";
import { CONTESTACAO } from "@/lib/autos/rito";
import { enfileirar } from "@/lib/ai/fila";
import { buscarHibrido, impressaoDoResultado, type AchadoHibrido, type ResultadoBusca } from "@/lib/autos/recuperacao";
import type { ActionState } from "@/lib/types";

const uuid = (v: unknown) => (typeof v === "string" && /^[0-9a-f-]{36}$/i.test(v) ? v : null);

async function assinante() {
  if (!autosHabilitado()) notFound();
  return requireSubscriber();
}

/** Abre o dossiê de um processo já cadastrado ou cadastra o processo agora. */
export async function criarDossie(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const viewer = await assinante();
  let processoId = uuid(formData.get("processoId"));

  if (processoId) {
    if (!(await processoDoUsuario(viewer.id, processoId))) return { error: "Processo não encontrado." };
  } else {
    const titulo = String(formData.get("titulo") ?? "").trim().slice(0, 200);
    const numero = String(formData.get("numero") ?? "").trim().slice(0, 40);
    const ramo = formData.get("ramo");
    if (titulo.length < 3) return { error: "Dê um nome ao processo (ex.: Cobrança — Construtora x Condomínio)." };
    if (ramo !== "civel" && ramo !== "trabalhista" && ramo !== "penal") return { error: "Escolha o ramo do processo." };
    if (numero && !/^[\d.\-\s]{7,30}$/.test(numero)) return { error: "O número do processo deve ter só dígitos, pontos e traços." };
    const [p] = await db
      .insert(processos)
      .values({
        userId: viewer.id,
        clienteId: await clienteDoUsuario(viewer.id, formData.get("clienteId")),
        titulo,
        numero: numero || null,
        ramo,
      })
      .returning({ id: processos.id });
    processoId = p.id;
  }
  redirect(`/painel/autos/${processoId}`);
}

export type ImportacaoAberta = { importacaoId: string; versao: number } | { error: string };

/**
 * Abre a importação (uma nova versão dos autos) ou devolve a que já está em
 * recebimento neste processo: o envio interrompido continua na mesma versão.
 * A chave vem do navegador; repetir o pedido devolve a mesma importação.
 */
export async function abrirImportacao(dados: {
  processoId: string;
  chave: string;
  paginasEsperadas?: number | null;
  observacao?: string | null;
}): Promise<ImportacaoAberta> {
  const viewer = await assinante();
  const processoId = uuid(dados.processoId);
  const chave = typeof dados.chave === "string" && /^[\w-]{8,64}$/.test(dados.chave) ? dados.chave : null;
  if (!processoId || !chave) return { error: "Pedido inválido. Recarregue a página." };
  if (!(await processoDoUsuario(viewer.id, processoId))) return { error: "Processo não encontrado." };

  const esperadas = dados.paginasEsperadas == null ? null : Math.trunc(Number(dados.paginasEsperadas));
  if (esperadas !== null && (!Number.isFinite(esperadas) || esperadas < 1 || esperadas > 1_000_000)) {
    return { error: "Informe o total de páginas do índice como um número entre 1 e 1.000.000, ou deixe em branco." };
  }
  const observacao = dados.observacao?.trim().slice(0, 500) || null;

  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`autos:${processoId}`}))`);
    const [mesmaChave] = await tx
      .select({ id: autosImportacoes.id, versao: autosImportacoes.versao })
      .from(autosImportacoes)
      .where(and(eq(autosImportacoes.userId, viewer.id), eq(autosImportacoes.chave, chave)))
      .limit(1);
    if (mesmaChave) return { importacaoId: mesmaChave.id, versao: mesmaChave.versao };

    const [aberta] = await tx
      .select({ id: autosImportacoes.id, versao: autosImportacoes.versao })
      .from(autosImportacoes)
      .where(and(eq(autosImportacoes.processoId, processoId), eq(autosImportacoes.status, "recebendo")))
      .limit(1);
    if (aberta) {
      if (esperadas !== null || observacao) {
        await tx
          .update(autosImportacoes)
          .set({ ...(esperadas !== null && { paginasEsperadas: esperadas }), ...(observacao && { observacao }) })
          .where(eq(autosImportacoes.id, aberta.id));
      }
      return { importacaoId: aberta.id, versao: aberta.versao };
    }

    const [{ ultima }] = await tx
      .select({ ultima: max(autosImportacoes.versao) })
      .from(autosImportacoes)
      .where(eq(autosImportacoes.processoId, processoId));
    const [nova] = await tx
      .insert(autosImportacoes)
      .values({ userId: viewer.id, processoId, versao: (ultima ?? 0) + 1, chave, paginasEsperadas: esperadas, observacao })
      .returning({ id: autosImportacoes.id, versao: autosImportacoes.versao });
    return { importacaoId: nova.id, versao: nova.versao };
  });
}

/** Fecha o recebimento: o manifesto desta versão fica definido. Sem nenhum arquivo, a importação é descartada. */
export async function concluirEnvio(importacaoId: string): Promise<ActionState> {
  const viewer = await assinante();
  const id = uuid(importacaoId);
  if (!id) return { error: "Importação não encontrada." };
  const [importacao] = await db
    .select({ id: autosImportacoes.id, processoId: autosImportacoes.processoId, status: autosImportacoes.status })
    .from(autosImportacoes)
    .where(and(eq(autosImportacoes.id, id), eq(autosImportacoes.userId, viewer.id)))
    .limit(1);
  if (!importacao) return { error: "Importação não encontrada." };

  if (importacao.status === "recebendo") {
    const [{ n }] = await db.select({ n: count() }).from(autosRecebimentos).where(eq(autosRecebimentos.importacaoId, id));
    if (n === 0) {
      await db.delete(autosImportacoes).where(eq(autosImportacoes.id, id));
    } else {
      await db.update(autosImportacoes).set({ status: "processando", fechadaEm: new Date() }).where(eq(autosImportacoes.id, id));
      await concluirSeProntas(id);
    }
  }
  revalidatePath(`/painel/autos/${importacao.processoId}`);
  return { ok: true };
}

/** Lê de novo os arquivos que falharam, na leitura ou no OCR (cada etapa continua de onde parou). */
export async function reprocessarFalhas(processoId: string) {
  const viewer = await assinante();
  const id = uuid(processoId);
  if (!id) return;
  const falhas = await db
    .select({ id: autosArquivos.id })
    .from(autosArquivos)
    .where(
      and(
        eq(autosArquivos.processoId, id),
        eq(autosArquivos.userId, viewer.id),
        or(eq(autosArquivos.status, "falha"), inArray(autosArquivos.ocrStatus, ["falha", "indisponivel"])),
      ),
    );
  await reenfileirar(falhas.map((f) => f.id));
  revalidatePath(`/painel/autos/${id}`);
}

/**
 * Apaga os autos do processo: importações, arquivos, recibos, páginas e os
 * originais no armazenamento. O processo e os prazos continuam.
 */
export async function excluirDossie(processoId: string) {
  const viewer = await assinante();
  const id = uuid(processoId);
  if (!id || !(await processoDoUsuario(viewer.id, id))) notFound();
  await db.delete(autosImportacoes).where(and(eq(autosImportacoes.processoId, id), eq(autosImportacoes.userId, viewer.id)));
  // As questões jurídicas e os achados falam das páginas que acabaram de sair: saem com elas.
  await db.delete(autosQuestoes).where(and(eq(autosQuestoes.processoId, id), eq(autosQuestoes.userId, viewer.id)));
  await db.delete(autosAchados).where(and(eq(autosAchados.processoId, id), eq(autosAchados.userId, viewer.id)));
  await removerOriginaisDoProcesso(viewer.id, id);
  redirect("/painel/autos");
}

/**
 * Revisão humana de uma página em revisão: quem conferiu no original confirma o
 * texto como está ou grava a correção. A revisão é um evento próprio no histórico,
 * com autor e data; a leitura anterior continua lá. O texto corrigido volta a ser
 * pesquisável e ganha nova impressão digital.
 */
export async function revisarPagina(dados: { processoId: string; paginaId: number; texto?: string | null }): Promise<ActionState> {
  const viewer = await assinante();
  const processoId = uuid(dados.processoId);
  const paginaId = Number(dados.paginaId);
  if (!processoId || !Number.isSafeInteger(paginaId)) return { error: "Página não encontrada." };

  const [pagina] = await db
    .select({
      id: autosPaginas.id,
      texto: autosPaginas.texto,
      estado: autosPaginas.estado,
      divergencias: autosPaginas.divergencias,
      processoId: autosPaginas.processoId,
      userId: autosPaginas.userId,
    })
    .from(autosPaginas)
    .where(and(eq(autosPaginas.id, paginaId), eq(autosPaginas.processoId, processoId), eq(autosPaginas.userId, viewer.id)))
    .limit(1);
  if (!pagina) return { error: "Página não encontrada." };
  if (pagina.estado !== "suspeita") return { error: "Só páginas em revisão podem ser confirmadas aqui." };

  const corrigido = typeof dados.texto === "string" ? normalizarTexto(dados.texto).slice(0, 100_000) : null;
  const texto = corrigido ?? pagina.texto;
  if (textoUtil(texto).replace(/\s+/g, "").length < 3) return { error: "O texto da página ficou vazio. Confira no original e escreva o que está na página." };
  const mudou = corrigido !== null && corrigido !== pagina.texto;

  await db.transaction(async (tx) => {
    await garantirLeituraNativa(tx, paginaId);
    await tx.insert(autosLeituras).values({
      paginaId,
      rota: "humana",
      versao: "revisão humana",
      estado: "legivel",
      texto,
      vigente: true,
      autorId: viewer.id,
      detalhes: { corrigido: mudou, divergencias: pagina.divergencias },
    });
    await tx
      .update(autosPaginas)
      .set({
        estado: "legivel",
        texto,
        caracteres: texto.length,
        qualidade: qualidadeDoTexto(textoUtil(texto)),
        hashTexto: hashDoTexto(texto),
        divergencias: null,
        revisadaPor: viewer.id,
        revisadaEm: new Date(),
      })
      .where(eq(autosPaginas.id, paginaId));
    if (mudou) await substituirMencoes(tx, pagina, texto);
  });
  revalidatePath(`/painel/autos/${processoId}`);
  revalidatePath(`/painel/autos/${processoId}/paginas/${paginaId}`);
  return { ok: true, mensagem: mudou ? "Correção gravada. A página voltou à busca." : "Leitura confirmada." };
}

// ---------------------------------------------------------------------------
// Buscas reproduzíveis (Etapa 2: reproduzir a resposta num corte anterior)
// ---------------------------------------------------------------------------

type AchadoSalvo = {
  paginaId: number;
  arquivoSha256: string;
  arquivoNome: string;
  evento: string | null;
  numero: number;
  folha: string | null;
  origem: AchadoHibrido["origem"];
  textoHash: string;
};

const resumir = (r: ResultadoBusca): AchadoSalvo[] =>
  r.achados.map((a) => ({
    paginaId: a.paginaId,
    arquivoSha256: a.arquivoSha256,
    arquivoNome: a.arquivoNome,
    evento: a.evento,
    numero: a.numero,
    folha: a.folha,
    origem: a.origem,
    textoHash: a.textoHash,
  }));

/** Corte vindo da tela: um instante válido no passado, ou nulo (agora). */
function corteValido(valor: string | null | undefined) {
  if (!valor) return null;
  const d = new Date(valor);
  return Number.isNaN(d.getTime()) || d.getTime() >= Date.now() ? null : d;
}

/**
 * Salva a busca com o corte usado, as versões das ferramentas e a impressão digital
 * do resultado. A busca é refeita aqui no servidor: o que fica salvo não vem do navegador.
 */
export async function salvarConsulta(dados: { processoId: string; consulta: string; corte?: string | null }): Promise<ActionState> {
  const viewer = await assinante();
  const processoId = uuid(dados.processoId);
  const consulta = String(dados.consulta ?? "").trim().slice(0, 200);
  if (!processoId || !(await processoDoUsuario(viewer.id, processoId))) return { error: "Processo não encontrado." };
  if (consulta.length < 2) return { error: "Escreva o que buscar." };

  const resultado = await buscarHibrido(viewer.id, processoId, consulta, corteValido(dados.corte));
  await db.insert(autosConsultas).values({
    userId: viewer.id,
    processoId,
    consulta,
    corte: resultado.corte,
    versoes: resultado.versoes,
    resultado: resumir(resultado),
    impressao: impressaoDoResultado(resultado.achados),
  });
  revalidatePath(`/painel/autos/${processoId}`);
  return { ok: true, mensagem: "Busca salva com o corte e a impressão digital do resultado." };
}

export type Reproducao = {
  igual: boolean;
  modo: "mesmo_corte" | "agora";
  impressaoSalva: string;
  impressaoNova: string;
  corte: string;
  versoesMudaram: string[];
  novos: AchadoSalvo[];
  sairam: AchadoSalvo[];
  textoMudou: AchadoSalvo[];
  ordemMudou: boolean;
};

const chave = (a: AchadoSalvo) => `${a.arquivoSha256}:${a.numero}`;

/** Refaz uma busca salva no mesmo corte (deve dar o mesmo resultado) ou no estado de agora (o que mudou desde então). */
export async function refazerConsulta(consultaId: string, modo: "mesmo_corte" | "agora"): Promise<Reproducao | { error: string }> {
  const viewer = await assinante();
  const id = uuid(consultaId);
  if (!id) return { error: "Busca não encontrada." };
  const [salva] = await db
    .select()
    .from(autosConsultas)
    .where(and(eq(autosConsultas.id, id), eq(autosConsultas.userId, viewer.id)))
    .limit(1);
  if (!salva) return { error: "Busca não encontrada." };

  const resultado = await buscarHibrido(viewer.id, salva.processoId, salva.consulta, modo === "mesmo_corte" ? salva.corte : null);
  const antes = salva.resultado as AchadoSalvo[];
  const depois = resumir(resultado);
  const mapaAntes = new Map(antes.map((a) => [chave(a), a]));
  const mapaDepois = new Map(depois.map((a) => [chave(a), a]));
  const impressaoNova = impressaoDoResultado(depois);
  return {
    igual: impressaoNova === salva.impressao,
    modo,
    impressaoSalva: salva.impressao,
    impressaoNova,
    corte: resultado.corte.toISOString(),
    versoesMudaram: Object.keys(resultado.versoes).filter((k) => resultado.versoes[k] !== salva.versoes[k]),
    novos: depois.filter((a) => !mapaAntes.has(chave(a))),
    sairam: antes.filter((a) => !mapaDepois.has(chave(a))),
    textoMudou: depois.filter((a) => mapaAntes.has(chave(a)) && mapaAntes.get(chave(a))!.textoHash !== a.textoHash),
    ordemMudou: antes.map(chave).join() !== depois.map(chave).join(),
  };
}

export async function excluirConsulta(consultaId: string) {
  const viewer = await assinante();
  const id = uuid(consultaId);
  if (!id) return;
  const apagadas = await db
    .delete(autosConsultas)
    .where(and(eq(autosConsultas.id, id), eq(autosConsultas.userId, viewer.id)))
    .returning({ processoId: autosConsultas.processoId });
  if (apagadas[0]) revalidatePath(`/painel/autos/${apagadas[0].processoId}`);
}

// ---------------------------------------------------------------------------
// Etapa 3 · questões jurídicas, análises e achados da investigação
// ---------------------------------------------------------------------------

const RITOS = ["Procedimento comum cível", "Juizado Especial Cível", "Execução ou cumprimento de sentença", "Outro rito"] as const;
const ATOS = ["nenhum", "sentenca", "decisao_interlocutoria", "decisao_monocratica", "acordao", "despacho", "citacao"] as const;

/** Cria a questão jurídica e põe a primeira análise na fila de IA. */
export async function criarQuestao(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const viewer = await assinante();
  const processoId = uuid(formData.get("processoId"));
  const pergunta = String(formData.get("pergunta") ?? "").trim().slice(0, 1000);
  const polo = formData.get("polo");
  const rito = String(formData.get("rito") ?? "");
  const ato = String(formData.get("ato") ?? "nenhum");

  if (!processoId) return { error: "Processo não encontrado." };
  if (!(await processoDoUsuario(viewer.id, processoId))) return { error: "Processo não encontrado." };
  if (pergunta.length < 15) return { error: "Escreva a questão jurídica com um pouco mais de detalhe (ao menos 15 caracteres)." };
  if (polo !== "autor" && polo !== "reu") return { error: "Diga qual polo você representa." };
  if (!RITOS.includes(rito as (typeof RITOS)[number])) return { error: "Escolha o rito." };
  if (!ATOS.includes(ato as (typeof ATOS)[number])) return { error: "Escolha o ato em exame." };

  const pedido = await enfileirar({
    userId: viewer.id,
    tipo: "validacao",
    plano: viewer.plano,
    criar: async (tx) => {
      const [questao] = await tx
        .insert(autosQuestoes)
        .values({ userId: viewer.id, processoId, pergunta, polo, rito, ato: ato as (typeof ATOS)[number] })
        .returning({ id: autosQuestoes.id });
      const [analise] = await tx
        .insert(autosAnalises)
        .values({
          questaoId: questao.id,
          userId: viewer.id,
          processoId,
          corte: new Date(),
          status: "processando",
          progresso: "Na fila",
        })
        .returning({ id: autosAnalises.id });
      return analise.id;
    },
  });
  if ("error" in pedido) return pedido;
  revalidatePath(`/painel/autos/${processoId}`);
  return { ok: true, mensagem: "Questão na fila. A análise aparece aqui quando terminar." };
}

/**
 * Nova análise da mesma questão. Com `corte`, repete no mesmo instante de
 * conhecimento da análise anterior (conferir se o resultado se mantém); sem ele,
 * usa o estado de agora.
 */
export async function analisarDeNovo(questaoId: string, corteIso?: string | null): Promise<ActionState> {
  const viewer = await assinante();
  const id = uuid(questaoId);
  if (!id) return { error: "Questão não encontrada." };
  const questao = await questaoDoUsuario(viewer.id, id);
  if (!questao) return { error: "Questão não encontrada." };

  const emAndamento = await db
    .select({ id: autosAnalises.id })
    .from(autosAnalises)
    .where(and(eq(autosAnalises.questaoId, id), inArray(autosAnalises.status, ["na_fila", "processando"])))
    .limit(1);
  if (emAndamento.length) return { error: "Já existe uma análise desta questão em andamento." };

  const corte = corteIso ? new Date(corteIso) : new Date();
  if (Number.isNaN(corte.getTime()) || corte.getTime() > Date.now()) return { error: "Corte inválido." };

  const pedido = await enfileirar({
    userId: viewer.id,
    tipo: "validacao",
    plano: viewer.plano,
    criar: async (tx) => {
      const [analise] = await tx
        .insert(autosAnalises)
        .values({ questaoId: id, userId: viewer.id, processoId: questao.q.processoId, corte, status: "processando", progresso: "Na fila" })
        .returning({ id: autosAnalises.id });
      return analise.id;
    },
  });
  if ("error" in pedido) return pedido;
  revalidatePath(`/painel/autos/${questao.q.processoId}/questoes/${id}`);
  return { ok: true, mensagem: "Análise na fila." };
}

export async function excluirQuestao(questaoId: string) {
  const viewer = await assinante();
  const id = uuid(questaoId);
  if (!id) return;
  const apagadas = await db
    .delete(autosQuestoes)
    .where(and(eq(autosQuestoes.id, id), eq(autosQuestoes.userId, viewer.id)))
    .returning({ processoId: autosQuestoes.processoId });
  if (apagadas[0]) {
    revalidatePath(`/painel/autos/${apagadas[0].processoId}`);
    redirect(`/painel/autos/${apagadas[0].processoId}`);
  }
}

/** Varredura dos detectores da investigação, a pedido do advogado. */
export async function procurarSinais(processoId: string): Promise<ActionState> {
  const viewer = await assinante();
  const id = uuid(processoId);
  if (!id || !(await processoDoUsuario(viewer.id, id))) return { error: "Processo não encontrado." };
  const quantos = await varrerInvestigacao(viewer.id, id);
  revalidatePath(`/painel/autos/${id}`);
  return { ok: true, mensagem: quantos ? `${quantos} sinal(is) na lista.` : "Nenhum sinal encontrado nos autos lidos." };
}

/**
 * Decisão do advogado sobre um achado: confirmado, confirmado em parte ou
 * refutado. A justificativa fica registrada com autor e data; o sinal não é
 * apagado.
 */
export async function decidirAchado(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const viewer = await assinante();
  const id = Number(formData.get("achadoId"));
  const estado = String(formData.get("estado"));
  const justificativa = String(formData.get("justificativa") ?? "").trim().slice(0, 1000);
  if (!Number.isInteger(id) || id <= 0) return { error: "Achado não encontrado." };
  if (!["aberto", "confirmado", "parcial", "refutado"].includes(estado)) return { error: "Decisão inválida." };
  if (estado !== "aberto" && justificativa.length < 3) return { error: "Escreva uma linha dizendo o que você conferiu." };

  const [achado] = await db
    .update(autosAchados)
    .set({
      estado: estado as "aberto" | "confirmado" | "parcial" | "refutado",
      justificativa: justificativa || null,
      decididoPor: estado === "aberto" ? null : viewer.id,
      decididoEm: estado === "aberto" ? null : new Date(),
    })
    .where(and(eq(autosAchados.id, id), eq(autosAchados.userId, viewer.id)))
    .returning({ processoId: autosAchados.processoId });
  if (!achado) return { error: "Achado não encontrado." };
  revalidatePath(`/painel/autos/${achado.processoId}`);
  return { ok: true, mensagem: "Registrado." };
}

// ---------------------------------------------------------------------------
// Etapa 4 · roteiro do rito e medida do piloto
// ---------------------------------------------------------------------------

/**
 * Decisão do advogado numa exigência do rito: coberto, não se aplica ou de volta
 * para a lista. Fica registrada com autor, data e o material dos autos que ele
 * ligou ao item.
 */
export async function decidirExigencia(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const viewer = await assinante();
  const processoId = uuid(formData.get("processoId"));
  const exigenciaId = String(formData.get("exigencia") ?? "");
  const estado = String(formData.get("estado"));
  const justificativa = String(formData.get("justificativa") ?? "").trim().slice(0, 1000);
  const questoes = formData.getAll("questao").map(String).filter((v) => /^[0-9a-f-]{36}$/i.test(v));
  const achados = formData.getAll("achado").map(Number).filter((n) => Number.isInteger(n) && n > 0);

  if (!processoId || !(await processoDoUsuario(viewer.id, processoId))) return { error: "Processo não encontrado." };
  if (!CONTESTACAO.some((e) => e.id === exigenciaId)) return { error: "Item do roteiro não encontrado." };
  if (!["pendente", "atendida", "nao_se_aplica"].includes(estado)) return { error: "Decisão inválida." };
  if (estado === "nao_se_aplica" && justificativa.length < 3) return { error: "Diga em uma linha por que este item não se aplica ao caso." };
  if (estado === "atendida" && justificativa.length < 3 && !questoes.length && !achados.length) {
    return { error: "Para marcar como coberto, vincule uma questão ou um achado, ou escreva onde o item foi coberto." };
  }

  const decidido = estado === "pendente" ? null : new Date();
  await db
    .insert(autosRoteiro)
    .values({
      userId: viewer.id,
      processoId,
      rito: "contestacao_civel",
      exigencia: exigenciaId,
      estado: estado as "pendente" | "atendida" | "nao_se_aplica",
      justificativa: justificativa || null,
      vinculos: { questoes, achados },
      decididoPor: decidido ? viewer.id : null,
      decididoEm: decidido,
    })
    .onConflictDoUpdate({
      target: [autosRoteiro.processoId, autosRoteiro.rito, autosRoteiro.exigencia],
      set: {
        estado: estado as "pendente" | "atendida" | "nao_se_aplica",
        justificativa: justificativa || null,
        vinculos: { questoes, achados },
        decididoPor: decidido ? viewer.id : null,
        decididoEm: decidido,
      },
    });
  revalidatePath(`/painel/autos/${processoId}/rito`);
  return { ok: true, mensagem: "Registrado." };
}

/**
 * O tempo ativo do advogado no caso e a avaliação dele. É a parte da medição da
 * Etapa 4 que o sistema não consegue derivar: sem ela, não há com o que comparar
 * a rotina convencional.
 */
export async function anotarPiloto(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const viewer = await assinante();
  const processoId = uuid(formData.get("processoId"));
  const bruto = String(formData.get("minutosAtivos") ?? "").trim();
  const observacao = String(formData.get("observacao") ?? "").trim().slice(0, 2000);
  if (!processoId || !(await processoDoUsuario(viewer.id, processoId))) return { error: "Processo não encontrado." };

  const minutos = bruto ? Math.trunc(Number(bruto)) : null;
  if (minutos !== null && (!Number.isFinite(minutos) || minutos < 0 || minutos > 100_000)) {
    return { error: "Informe os minutos de trabalho ativo como um número entre 0 e 100.000, ou deixe em branco." };
  }
  if (minutos === null && !observacao) return { error: "Informe os minutos ativos ou escreva a sua avaliação." };

  await db
    .insert(autosPiloto)
    .values({ userId: viewer.id, processoId, rito: "contestacao_civel", minutosAtivos: minutos, observacao: observacao || null, anotadoEm: new Date() })
    .onConflictDoUpdate({
      target: [autosPiloto.processoId, autosPiloto.rito],
      set: { minutosAtivos: minutos, observacao: observacao || null, anotadoEm: new Date() },
    });
  revalidatePath(`/painel/autos/${processoId}/rito`);
  return { ok: true, mensagem: "Anotado." };
}
