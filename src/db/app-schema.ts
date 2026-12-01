import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  bigint,
  bigserial,
  boolean,
  customType,
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  smallint,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { users } from "./auth-schema";
import type { Conferencia, DadosNorma } from "@/lib/acervo/tipos-curadoria";
import type { CartaProposta, ContractAnalysisData, RecomendacaoPecaData, ResearchData } from "@/lib/ai/schemas";
import type { AnaliseCaso } from "@/lib/ai/analise-caso";
import type { ErroMaterial, CriterioAcionado } from "@/lib/autos/criterios";
import type { EscopoDaAnalise, RespostaDaAnalise } from "@/lib/autos/tipos-validacao";
import type { AfirmacaoConferida } from "@/lib/autos/verificacao";
import type { RespostasTriagem } from "@/lib/triagem";
import type { ParametrosPrazo, Ramo } from "@/lib/prazos/calculo";
import type { BillingFormat, PricingInputs, PricingResult } from "@/lib/pricing/engine";

/*
 * Tabelas da aplicação. Colunas em snake_case (o cliente usa casing: "snake_case").
 * A autorização é feita no servidor: toda consulta de dado de usuário filtra
 * por user_id na camada de acesso (src/lib/data).
 */

const tsvector = customType<{ data: string }>({ dataType: () => "tsvector" });
const agora = () => timestamp({ withTimezone: true }).notNull().defaultNow();

export const planTier = pgEnum("plan_tier", ["basico", "profissional", "escritorio"]);
export const billingCycle = pgEnum("billing_cycle", ["mensal", "anual"]);
export const subscriptionStatus = pgEnum("subscription_status", ["pendente", "ativa", "inadimplente", "cancelada"]);
export const jobStatus = pgEnum("job_status", ["processando", "concluido", "erro"]);

// ---------------------------------------------------------------------------
// Assinaturas e pagamentos
// ---------------------------------------------------------------------------

export const subscriptions = pgTable("subscriptions", {
  id: uuid().primaryKey().defaultRandom(),
  // set null: o histórico de cobrança é guardado após a exclusão da conta
  // (obrigação legal/fiscal, LGPD art. 16, I).
  userId: uuid().unique().references(() => users.id, { onDelete: "set null" }),
  plan: planTier().notNull(),
  cycle: billingCycle().notNull(),
  status: subscriptionStatus().notNull().default("pendente"),
  provider: text().notNull().default("asaas"),
  providerCustomerId: text(),
  providerSubscriptionId: text().unique(),
  billingType: text(),
  valueCents: integer().notNull(),
  currentPeriodEnd: timestamp({ withTimezone: true }),
  firstPaymentAt: timestamp({ withTimezone: true }),
  lastPaymentAt: timestamp({ withTimezone: true }),
  lastPaymentId: text(),
  lastInvoiceUrl: text(),
  canceledAt: timestamp({ withTimezone: true }),
  refundedAt: timestamp({ withTimezone: true }),
  createdAt: agora(),
  updatedAt: agora().$onUpdate(() => new Date()),
});

export const billingEvents = pgTable("billing_events", {
  id: text().primaryKey(),
  provider: text().notNull().default("asaas"),
  event: text().notNull(),
  payload: jsonb().notNull(),
  receivedAt: agora(),
  processedAt: timestamp({ withTimezone: true }),
  error: text(),
});

/**
 * Livro de cobranças: uma linha por cobrança do Asaas, com a situação mais
 * recente. Base do faturamento na administração (bruto, líquido, estornos).
 */
export const pagamentos = pgTable(
  "pagamentos",
  {
    /** ID da cobrança no Asaas (pay_...). */
    id: text().primaryKey(),
    provider: text().notNull().default("asaas"),
    assinaturaId: uuid().references(() => subscriptions.id, { onDelete: "set null" }),
    userId: uuid().references(() => users.id, { onDelete: "set null" }),
    status: text({ enum: ["pendente", "vencido", "confirmado", "recebido", "cancelado", "estornado", "contestado"] }).notNull(),
    forma: text(),
    valorCents: integer().notNull(),
    valorLiquidoCents: integer(),
    vencimento: date(),
    pagoEm: timestamp({ withTimezone: true }),
    estornadoEm: timestamp({ withTimezone: true }),
    faturaUrl: text(),
    criadoEm: agora(),
    atualizadoEm: agora(),
  },
  (t) => [index().on(t.pagoEm), index().on(t.userId), index().on(t.status)],
);

// ---------------------------------------------------------------------------
// Módulos
// ---------------------------------------------------------------------------

export const contracts = pgTable(
  "contracts",
  {
    id: uuid().primaryKey().defaultRandom(),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    kind: text({ enum: ["analise", "minuta"] }).notNull(),
    title: text().notNull(),
    source: text({ enum: ["texto", "pdf", "docx", "modelo"] }).notNull(),
    content: text().notNull().default(""),
    templateId: text(),
    params: jsonb().$type<Record<string, string>>().notNull().default({}),
    // Minutas antigas (kind = 'minuta', recurso retirado) guardavam outro formato e não são mais exibidas.
    analysis: jsonb().$type<ContractAnalysisData>(),
    riskScore: smallint(),
    clienteId: uuid().references(() => clientes.id, { onDelete: "set null" }),
    status: jobStatus().notNull().default("processando"),
    progress: text(),
    error: text(),
    createdAt: agora(),
    updatedAt: agora().$onUpdate(() => new Date()),
  },
  (t) => [index().on(t.userId, t.createdAt)],
);

export const pricingProposals = pgTable(
  "pricing_proposals",
  {
    id: uuid().primaryKey().defaultRandom(),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    clientName: text().notNull(),
    caseTitle: text().notNull(),
    area: text().notNull(),
    uf: text().notNull(),
    inputs: jsonb().$type<PricingInputs>().notNull(),
    result: jsonb().$type<PricingResult>().notNull(),
    billingFormat: text().$type<BillingFormat>().notNull(),
    proposedValueCents: bigint({ mode: "number" }),
    proposalLetter: jsonb().$type<CartaProposta>(),
    clienteId: uuid().references(() => clientes.id, { onDelete: "set null" }),
    situacao: text({ enum: ["rascunho", "enviada", "aceita", "recusada"] }).notNull().default("rascunho"),
    situacaoEm: timestamp({ withTimezone: true }),
    createdAt: agora(),
  },
  (t) => [index().on(t.userId, t.createdAt)],
);

export const searchHistory = pgTable(
  "search_history",
  {
    id: uuid().primaryKey().defaultRandom(),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    query: text().notNull(),
    area: text(),
    params: jsonb().$type<{ fatos?: string; uf?: string; normaId?: number }>().notNull().default({}),
    result: jsonb().$type<ResearchData>(),
    status: jobStatus().notNull().default("processando"),
    progress: text(),
    error: text(),
    createdAt: agora(),
    updatedAt: agora().$onUpdate(() => new Date()),
  },
  (t) => [index().on(t.userId, t.createdAt)],
);

export const oabFeeReferences = pgTable(
  "oab_fee_references",
  {
    id: bigserial({ mode: "number" }).primaryKey(),
    uf: text().notNull(),
    area: text().notNull(),
    servico: text().notNull(),
    valorMinimoCents: bigint({ mode: "number" }),
    percentualMinimo: numeric({ precision: 5, scale: 2, mode: "number" }),
    observacao: text(),
    fonteUrl: text(),
    vigencia: text(),
    ilustrativo: boolean().notNull().default(false),
  },
  (t) => [unique().on(t.uf, t.area, t.servico)],
);

// ---------------------------------------------------------------------------
// Acervo jurídico (sincronizado com github.com/ctresb/leis)
// ---------------------------------------------------------------------------

export const normas = pgTable(
  "normas",
  {
    id: bigserial({ mode: "number" }).primaryKey(),
    /** Caminho do arquivo no repositório: identificador estável da norma. */
    caminho: text().notNull().unique(),
    fonte: text().notNull().default("ctresb/leis"),
    esfera: text({ enum: ["federal", "estadual", "municipal", "jurisprudencia", "regulador", "tratado"] }).notNull(),
    uf: text(),
    municipio: text(),
    /** Tribunal (jurisprudência) ou órgão (atos de reguladores). */
    orgao: text(),
    tipo: text().notNull(),
    tipoSlug: text().notNull(),
    numero: text(),
    ano: smallint(),
    data: date(),
    titulo: text().notNull(),
    /** Nome pelo qual a norma é conhecida ("Código Civil", "Lei Maria da Penha"). */
    apelido: text(),
    /** Ementa: o resumo oficial de para que a norma serve. */
    ementa: text(),
    situacao: text(),
    revogada: boolean().notNull().default(false),
    versaoTexto: text(),
    urn: text(),
    fonteUrl: text(),
    repoUrl: text().notNull(),
    areas: text().array().notNull().default(sql`'{}'::text[]`),
    /** Nomes populares oficiais (normas.leg.br, alternateName). */
    nomesPopulares: text().array().notNull().default(sql`'{}'::text[]`),
    /** Indexação temática oficial (normas.leg.br, keywords), em texto corrido. */
    indexacao: text(),
    enriquecidaEm: timestamp({ withTimezone: true }),
    texto: text().notNull(),
    tamanho: integer().notNull(),
    sumario: jsonb().$type<{ nivel: number; titulo: string; ancora: string }[]>().notNull().default([]),
    /** Explicação em linguagem simples, gerada sob demanda e guardada. */
    explicacao: text(),
    explicacaoEm: timestamp({ withTimezone: true }),
    gitSha: text().notNull(),
    removidaEm: timestamp({ withTimezone: true }),
    ingeridaEm: agora(),
    atualizadaEm: agora(),
    /** Incluída ou corrigida pela curadoria: a sincronização não sobrescreve. */
    curada: boolean().notNull().default(false),
    /** SHA-256 do texto aprovado pela curadoria (verificação de integridade). */
    hashTexto: text(),
    conferidaEm: timestamp({ withTimezone: true }),
    conferencia: jsonb().$type<Conferencia>(),
    /** Norma curada que mudou no repositório de origem depois da curadoria. */
    origemSha: text(),
    origemMudouEm: timestamp({ withTimezone: true }),
    tsv: tsvector()
      .notNull()
      .generatedAlwaysAs(
        sql`setweight(to_tsvector('public.pt_unaccent', coalesce(apelido, '') || ' ' || titulo), 'A') || setweight(to_tsvector('public.pt_unaccent', coalesce(ementa, '')), 'B') || setweight(to_tsvector('public.pt_unaccent', coalesce(indexacao, '')), 'C')`,
      ),
  },
  (t) => [
    index("normas_tsv_idx").using("gin", t.tsv),
    index("normas_areas_idx").using("gin", t.areas),
    index("normas_filtro_idx").on(t.esfera, t.uf, t.tipoSlug, t.ano),
    index("normas_numero_idx").on(t.numero, t.ano),
    // Índices parciais: contam curadas e conferidas sem varrer o acervo inteiro.
    index("normas_curadas_idx").on(t.id).where(sql`curada`),
    index("normas_conferidas_idx").on(t.conferidaEm).where(sql`conferida_em is not null`),
    // A busca por nome procura o apelido ("CDC") com ilike '%…%': sem este índice, cada
    // busca lia a tabela inteira. Só as poucas normas com apelido entram.
    index("normas_apelido_trgm_idx").using("gin", sql`${t.apelido} gin_trgm_ops`).where(sql`apelido is not null`),
  ],
);

/**
 * Inclusões, correções e conferências do acervo feitas pela equipe. Nada é
 * publicado sem a aprovação de um revisor diferente do autor (ou, na
 * conferência sem mudança de texto, sem a confirmação automática da fonte
 * oficial). As aprovadas formam o histórico de versões de cada norma.
 */
export const normasRevisoes = pgTable(
  "normas_revisoes",
  {
    id: uuid().primaryKey().defaultRandom(),
    normaId: bigint({ mode: "number" }).references(() => normas.id, { onDelete: "set null" }),
    tipo: text({ enum: ["inclusao", "edicao", "conferencia"] }).notNull(),
    status: text({ enum: ["pendente", "aprovada", "rejeitada", "cancelada"] }).notNull().default("pendente"),
    dados: jsonb().$type<DadosNorma>(),
    texto: text(),
    hashTexto: text(),
    fonteOficial: text().notNull(),
    justificativa: text().notNull(),
    conferencia: jsonb().$type<Conferencia>(),
    /** Versão substituída (edições), para comparar e desfazer. */
    anterior: jsonb().$type<{ dados: DadosNorma; texto: string; hashTexto: string }>(),
    autorId: uuid().references(() => users.id, { onDelete: "set null" }),
    autorEmail: text().notNull(),
    revisorId: uuid().references(() => users.id, { onDelete: "set null" }),
    revisorEmail: text(),
    revisadaEm: timestamp({ withTimezone: true }),
    /** Observação do revisor, motivo da rejeição ou justificativa para aprovar com divergência. */
    parecer: text(),
    createdAt: agora(),
  },
  (t) => [
    index().on(t.status, t.createdAt),
    index().on(t.normaId, t.createdAt),
    // Uma revisão pendente por norma, para duas pessoas não editarem a mesma lei ao mesmo tempo.
    uniqueIndex("normas_revisoes_pendente_unica").on(t.normaId).where(sql`status = 'pendente' and norma_id is not null`),
  ],
);

/**
 * Artigos (ou enunciados) de cada norma. O texto não é duplicado: guarda-se a
 * posição dentro de normas.texto e o tsvector para a busca.
 */
export const dispositivos = pgTable(
  "dispositivos",
  {
    id: bigserial({ mode: "number" }).primaryKey(),
    normaId: bigint({ mode: "number" })
      .notNull()
      .references(() => normas.id, { onDelete: "cascade" }),
    ordem: integer().notNull(),
    referencia: text().notNull(),
    contexto: text(),
    ancora: text().notNull(),
    inicio: integer().notNull(),
    fim: integer().notNull(),
    tsv: tsvector().notNull(),
  },
  (t) => [index("dispositivos_tsv_idx").using("gin", t.tsv), index().on(t.normaId, t.ordem)],
);

export const acervoSincronizacoes = pgTable("acervo_sincronizacoes", {
  id: bigserial({ mode: "number" }).primaryKey(),
  tipo: text({ enum: ["completa", "incremental", "oficial", "enriquecimento"] }).notNull(),
  estrategia: text({ enum: ["git", "dou", "normas-leg"] }).notNull(),
  status: text({ enum: ["executando", "concluida", "erro"] }).notNull().default("executando"),
  commitDe: text(),
  commitAte: text(),
  processadas: integer().notNull().default(0),
  inseridas: integer().notNull().default(0),
  atualizadas: integer().notNull().default(0),
  removidas: integer().notNull().default(0),
  inalteradas: integer().notNull().default(0),
  erros: integer().notNull().default(0),
  mensagem: text(),
  amostraErros: jsonb().$type<{ caminho: string; erro: string }[]>().notNull().default([]),
  disparadaPor: text(),
  iniciadaEm: agora(),
  atualizadaEm: agora(),
  concluidaEm: timestamp({ withTimezone: true }),
});

export const acervoEstado = pgTable("acervo_estado", {
  chave: text().primaryKey(),
  valor: jsonb().notNull(),
  atualizadoEm: agora(),
});

/** Normas federais publicadas em fonte oficial (LexML) ainda sem texto no acervo. */
export const acervoPublicacoes = pgTable(
  "acervo_publicacoes",
  {
    id: bigserial({ mode: "number" }).primaryKey(),
    fonte: text().notNull(),
    urn: text().notNull().unique(),
    tipo: text().notNull(),
    numero: text(),
    ano: smallint(),
    data: date(),
    titulo: text().notNull(),
    ementa: text(),
    link: text(),
    normaId: bigint({ mode: "number" }).references(() => normas.id, { onDelete: "set null" }),
    detectadaEm: agora(),
    incorporadaEm: timestamp({ withTimezone: true }),
  },
  (t) => [index().on(t.tipo, t.numero, t.ano)],
);

// ---------------------------------------------------------------------------
// Operação, auditoria e conformidade
// ---------------------------------------------------------------------------

/** Cada chamada ao modelo: tokens, duração e custo estimado (painel do desenvolvedor). */
export const aiUsage = pgTable(
  "ai_usage",
  {
    id: bigserial({ mode: "number" }).primaryKey(),
    userId: uuid().references(() => users.id, { onDelete: "set null" }),
    recurso: text().notNull(),
    referenciaId: text(),
    modelo: text().notNull(),
    inputTokens: integer().notNull().default(0),
    outputTokens: integer().notNull().default(0),
    cacheReadTokens: integer().notNull().default(0),
    cacheWriteTokens: integer().notNull().default(0),
    duracaoMs: integer().notNull(),
    sucesso: boolean().notNull(),
    erro: text(),
    createdAt: agora(),
  },
  (t) => [index().on(t.createdAt), index().on(t.recurso, t.createdAt)],
);

/**
 * Fila das tarefas de IA em segundo plano (src/lib/ai/fila.ts) e, ao mesmo tempo,
 * o registro de consumo do plano: a linha não guarda conteúdo e continua aqui
 * quando o usuário apaga o item, então excluir não devolve a cota. Tarefa que
 * termina em erro ou é cancelada antes de começar não conta.
 */
export const tarefasIa = pgTable(
  "tarefas_ia",
  {
    id: bigserial({ mode: "number" }).primaryKey(),
    userId: uuid().references(() => users.id, { onDelete: "cascade" }),
    tipo: text({ enum: ["auditoria", "pesquisa", "peca", "triagem", "validacao"] }).notNull(),
    referenciaId: uuid().notNull(),
    status: text({ enum: ["na_fila", "processando", "concluida", "erro", "cancelada"] }).notNull().default("na_fila"),
    /** 0 = alguém espera o resultado; 1 = segundo plano (triagem pública). */
    prioridade: smallint().notNull().default(0),
    tentativas: smallint().notNull().default(0),
    erro: text(),
    criadaEm: agora(),
    iniciadaEm: timestamp({ withTimezone: true }),
    concluidaEm: timestamp({ withTimezone: true }),
    /** Sinal de vida do processo que executa a tarefa: parado por muito tempo, ela volta para a fila. */
    batimentoEm: timestamp({ withTimezone: true }),
  },
  (t) => [
    index().on(t.status, t.prioridade, t.criadaEm),
    index().on(t.userId, t.tipo, t.criadaEm),
    index().on(t.tipo, t.referenciaId),
  ],
);

/** Trilha de auditoria de ações administrativas e de privacidade. */
export const auditLog = pgTable(
  "audit_log",
  {
    id: bigserial({ mode: "number" }).primaryKey(),
    atorId: uuid().references(() => users.id, { onDelete: "set null" }),
    atorEmail: text(),
    acao: text().notNull(),
    alvoTipo: text(),
    alvoId: text(),
    detalhes: jsonb().$type<Record<string, unknown>>().notNull().default({}),
    createdAt: agora(),
  },
  (t) => [index().on(t.createdAt), index().on(t.acao)],
);

/**
 * Registros de acesso (Marco Civil da Internet, art. 15): guardados por 6 meses.
 * Sem chave estrangeira de propósito — a obrigação de guarda continua mesmo se a conta for excluída.
 */
export const registrosAcesso = pgTable(
  "registros_acesso",
  {
    id: bigserial({ mode: "number" }).primaryKey(),
    userId: uuid(),
    ip: text(),
    userAgent: text(),
    evento: text().notNull(),
    createdAt: agora(),
  },
  (t) => [index().on(t.createdAt), index().on(t.userId)],
);

/** Aceite dos documentos legais (versão aceita, quando e de onde). */
export const aceitesTermos = pgTable("aceites_termos", {
  id: bigserial({ mode: "number" }).primaryKey(),
  userId: uuid()
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  documento: text({ enum: ["termos", "privacidade"] }).notNull(),
  versao: text().notNull(),
  ip: text(),
  aceitoEm: agora(),
});

/** Solicitações de titulares de dados (LGPD art. 18). */
export const lgpdSolicitacoes = pgTable(
  "lgpd_solicitacoes",
  {
    id: uuid().primaryKey().defaultRandom(),
    userId: uuid().references(() => users.id, { onDelete: "set null" }),
    nome: text().notNull(),
    email: text().notNull(),
    tipo: text({
      enum: ["confirmacao", "acesso", "correcao", "anonimizacao", "portabilidade", "exclusao", "compartilhamento", "revogacao", "oposicao", "outro"],
    }).notNull(),
    descricao: text(),
    status: text({ enum: ["aberta", "em_andamento", "concluida", "indeferida"] }).notNull().default("aberta"),
    resposta: text(),
    prazoEm: timestamp({ withTimezone: true }).notNull(),
    respondidaEm: timestamp({ withTimezone: true }),
    respondidaPor: uuid().references(() => users.id, { onDelete: "set null" }),
    createdAt: agora(),
  },
  (t) => [index().on(t.status, t.prazoEm)],
);

/** Mensagens do formulário de contato (Decreto 7.962/2013, art. 4º: resposta em até 5 dias). */
export const contatos = pgTable(
  "contatos",
  {
    id: uuid().primaryKey().defaultRandom(),
    userId: uuid().references(() => users.id, { onDelete: "set null" }),
    nome: text().notNull(),
    email: text().notNull(),
    assunto: text({ enum: ["duvida", "suporte", "assinatura", "sugestao", "parceria", "outro"] }).notNull(),
    mensagem: text().notNull(),
    status: text({ enum: ["aberta", "respondida", "arquivada"] }).notNull().default("aberta"),
    resposta: text(),
    respondidaEm: timestamp({ withTimezone: true }),
    respondidaPor: uuid().references(() => users.id, { onDelete: "set null" }),
    createdAt: agora(),
  },
  (t) => [index().on(t.status, t.createdAt)],
);

/** Caixa de saída de e-mails: em desenvolvimento, sem provedor, as mensagens ficam aqui. */
export const emailsSaida = pgTable("emails_saida", {
  id: bigserial({ mode: "number" }).primaryKey(),
  para: text().notNull(),
  assunto: text().notNull(),
  texto: text().notNull(),
  via: text({ enum: ["console", "resend"] }).notNull(),
  erro: text(),
  createdAt: agora(),
});

/**
 * Contadores de tentativas (login, cadastro, senha, formulários). Ficam no banco
 * para valer entre instâncias do servidor. A chave é um hash: não guarda IP nem e-mail.
 */
export const limitesTaxa = pgTable(
  "limites_taxa",
  {
    chave: text().primaryKey(),
    contagem: integer().notNull().default(0),
    inicioJanela: agora(),
  },
  (t) => [index().on(t.inicioJanela)],
);

// ---------------------------------------------------------------------------
// CRM: clientes, triagem, processos e prazos, recomendações de peça
// Em relação a esses dados, o advogado é o controlador e o Causídico, operador.
// ---------------------------------------------------------------------------

export const clienteStatus = pgEnum("cliente_status", ["lead", "negociacao", "cliente", "encerrado", "perdido"]);

export const clientes = pgTable(
  "clientes",
  {
    id: uuid().primaryKey().defaultRandom(),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    nome: text().notNull(),
    email: text(),
    telefone: text(),
    documento: text(),
    cidade: text(),
    uf: text(),
    origem: text({ enum: ["indicacao", "triagem", "calculadora", "site", "retorno", "outro"] }).notNull().default("outro"),
    indicadoPor: text(),
    status: clienteStatus().notNull().default("lead"),
    observacoes: text(),
    createdAt: agora(),
    updatedAt: agora().$onUpdate(() => new Date()),
  },
  (t) => [index().on(t.userId, t.status, t.updatedAt)],
);

/** Link público de triagem de cada advogado (um por conta). */
export const triagemLinks = pgTable("triagem_links", {
  userId: uuid()
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  codigo: text().notNull().unique(),
  ativo: boolean().notNull().default(true),
  createdAt: agora(),
});

export const triagens = pgTable(
  "triagens",
  {
    id: uuid().primaryKey().defaultRandom(),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    clienteId: uuid().references(() => clientes.id, { onDelete: "cascade" }),
    respostas: jsonb().$type<RespostasTriagem>().notNull(),
    /** Sugestão da IA (área, complexidade e risco), feita depois do envio. */
    analise: jsonb().$type<AnaliseCaso>(),
    status: jobStatus().notNull().default("processando"),
    error: text(),
    vistaEm: timestamp({ withTimezone: true }),
    createdAt: agora(),
    updatedAt: agora().$onUpdate(() => new Date()),
  },
  (t) => [index().on(t.userId, t.createdAt)],
);

export const processos = pgTable(
  "processos",
  {
    id: uuid().primaryKey().defaultRandom(),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    clienteId: uuid().references(() => clientes.id, { onDelete: "set null" }),
    titulo: text().notNull(),
    numero: text(),
    ramo: text().$type<Ramo>().notNull(),
    orgao: text(),
    situacao: text({ enum: ["ativo", "arquivado"] }).notNull().default("ativo"),
    createdAt: agora(),
    updatedAt: agora().$onUpdate(() => new Date()),
  },
  (t) => [index().on(t.userId, t.situacao)],
);

export const prazos = pgTable(
  "prazos",
  {
    id: uuid().primaryKey().defaultRandom(),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    processoId: uuid().references(() => processos.id, { onDelete: "cascade" }),
    descricao: text().notNull(),
    vencimento: date().notNull(),
    /** Parâmetros usados no cálculo, para refazer a conta e mostrar a linha do tempo. */
    parametros: jsonb().$type<ParametrosPrazo>().notNull(),
    cumpridoEm: timestamp({ withTimezone: true }),
    createdAt: agora(),
  },
  (t) => [index().on(t.userId, t.vencimento)],
);

/** Feriados locais e suspensões do tribunal informados pelo advogado. */
export const diasSemExpediente = pgTable(
  "dias_sem_expediente",
  {
    id: bigserial({ mode: "number" }).primaryKey(),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    data: date().notNull(),
    descricao: text().notNull(),
    tipo: text({ enum: ["sem_expediente", "reduzido"] }).notNull().default("sem_expediente"),
    createdAt: agora(),
  },
  (t) => [unique().on(t.userId, t.data)],
);

export const recomendacoesPeca = pgTable(
  "recomendacoes_peca",
  {
    id: uuid().primaryKey().defaultRandom(),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    clienteId: uuid().references(() => clientes.id, { onDelete: "set null" }),
    titulo: text().notNull(),
    params: jsonb()
      .$type<{ polo: "autor" | "reu"; area: string; uf?: string; fatos: string; objetivo?: string }>()
      .notNull(),
    result: jsonb().$type<RecomendacaoPecaData>(),
    status: jobStatus().notNull().default("processando"),
    progress: text(),
    error: text(),
    createdAt: agora(),
    updatedAt: agora().$onUpdate(() => new Date()),
  },
  (t) => [index().on(t.userId, t.createdAt)],
);

// ---------------------------------------------------------------------------
// Autos do processo (Causídico 2.0 · M01 Compilador)
//
// Os originais ficam no armazenamento de objetos (src/lib/autos/armazenamento.ts),
// endereçados pelo SHA-256; aqui ficam o manifesto, os recibos e cada página lida
// com a sua âncora (arquivo, página do PDF, folha dos autos, hash do texto e versão
// do leitor). Ver ROADMAP-2.0.md.
// ---------------------------------------------------------------------------

/**
 * Cada importação é uma versão dos autos: o manifesto da versão N reúne os arquivos
 * recebidos nas importações 1..N. A importação fica "recebendo" até o envio ser
 * concluído, e o advogado pode retomar o envio de onde parou.
 */
export const autosImportacoes = pgTable(
  "autos_importacoes",
  {
    id: uuid().primaryKey().defaultRandom(),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    processoId: uuid()
      .notNull()
      .references(() => processos.id, { onDelete: "cascade" }),
    versao: integer().notNull(),
    /** Gerada no navegador: reenviar o mesmo formulário devolve a mesma importação. */
    chave: text().notNull(),
    /** Total de páginas do índice oficial, quando informado. Denominador da cobertura do recebimento. */
    paginasEsperadas: integer(),
    observacao: text(),
    status: text({ enum: ["recebendo", "processando", "concluida"] }).notNull().default("recebendo"),
    criadaEm: agora(),
    fechadaEm: timestamp({ withTimezone: true }),
    concluidaEm: timestamp({ withTimezone: true }),
  },
  (t) => [unique().on(t.processoId, t.versao), unique().on(t.userId, t.chave), index().on(t.processoId, t.criadaEm)],
);

/**
 * Arquivo original recebido, um por conteúdo (SHA-256) em cada processo: o mesmo PDF
 * enviado de novo vira só um recibo de "duplicata exata" e não é lido outra vez.
 * `paginasLidas` é o ponto de retomada da leitura depois de uma interrupção.
 */
export const autosArquivos = pgTable(
  "autos_arquivos",
  {
    id: uuid().primaryKey().defaultRandom(),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    processoId: uuid()
      .notNull()
      .references(() => processos.id, { onDelete: "cascade" }),
    /** Importação que trouxe o arquivo pela primeira vez. */
    importacaoId: uuid()
      .notNull()
      .references(() => autosImportacoes.id, { onDelete: "cascade" }),
    sha256: text().notNull(),
    nome: text().notNull(),
    /** Evento, movimentação ou peça informada pelo advogado ("Evento 41 · Contestação"). */
    evento: text(),
    /** Ordem declarada no envio (volumes e peças na ordem dos autos). */
    ordem: integer().notNull(),
    tamanho: bigint({ mode: "number" }).notNull(),
    chaveObjeto: text().notNull(),
    paginas: integer(),
    status: text({ enum: ["na_fila", "processando", "concluido", "protegido", "falha"] }).notNull().default("na_fila"),
    paginasLidas: integer().notNull().default(0),
    versaoLeitor: text(),
    tentativas: smallint().notNull().default(0),
    batimentoEm: timestamp({ withTimezone: true }),
    erro: text(),
    /** Possível duplicata de versão: outro arquivo do processo com boa parte das mesmas páginas. */
    possivelVersaoDe: uuid().references((): AnyPgColumn => autosArquivos.id, { onDelete: "set null" }),
    /** Percentual das páginas legíveis deste arquivo que também aparecem no outro. */
    sobreposicao: smallint(),
    metadados: jsonb().$type<{ titulo?: string; autor?: string; produtor?: string; criadoEm?: string }>().notNull().default({}),
    criadoEm: agora(),
    concluidoEm: timestamp({ withTimezone: true }),
    /**
     * OCR seletivo, segunda etapa da leitura: só as páginas digitalizadas ou com texto
     * nativo duvidoso. "indisponivel" quando o motor de OCR não está instalado.
     */
    ocrStatus: text({ enum: ["na_fila", "processando", "concluido", "falha", "indisponivel"] }),
    ocrPaginas: integer().notNull().default(0),
    ocrFeitas: integer().notNull().default(0),
    ocrTentativas: smallint().notNull().default(0),
    ocrBatimentoEm: timestamp({ withTimezone: true }),
    ocrErro: text(),
  },
  (t) => [
    unique().on(t.processoId, t.sha256),
    index().on(t.status, t.criadoEm),
    index().on(t.processoId, t.ordem),
    index().on(t.ocrStatus, t.criadoEm),
  ],
);

/** Recibo de cada envio: o que chegou em qual importação, e se era novo ou repetido. */
export const autosRecebimentos = pgTable(
  "autos_recebimentos",
  {
    id: bigserial({ mode: "number" }).primaryKey(),
    importacaoId: uuid()
      .notNull()
      .references(() => autosImportacoes.id, { onDelete: "cascade" }),
    arquivoId: uuid()
      .notNull()
      .references(() => autosArquivos.id, { onDelete: "cascade" }),
    nomeEnviado: text().notNull(),
    evento: text(),
    resultado: text({ enum: ["novo", "duplicata_exata"] }).notNull(),
    recebidoEm: agora(),
  },
  (t) => [unique().on(t.importacaoId, t.arquivoId), index().on(t.arquivoId)],
);

/**
 * Página lida, com âncora física (arquivo + página do PDF) e processual (folha e
 * identificador do tribunal, quando o carimbo é reconhecido). A confiança na leitura
 * (estado e qualidade) é registrada separadamente de qualquer avaliação da prova.
 */
export const autosPaginas = pgTable(
  "autos_paginas",
  {
    id: bigserial({ mode: "number" }).primaryKey(),
    arquivoId: uuid()
      .notNull()
      .references(() => autosArquivos.id, { onDelete: "cascade" }),
    processoId: uuid()
      .notNull()
      .references(() => processos.id, { onDelete: "cascade" }),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** Página física no PDF (1, 2, 3…), que pode diferir da folha dos autos. */
    numero: integer().notNull(),
    estado: text({ enum: ["legivel", "suspeita", "aguarda_ocr", "vazia", "falha"] }).notNull(),
    rota: text({ enum: ["nativa", "ocr"] }),
    caracteres: integer().notNull().default(0),
    /** Percentual de caracteres plausíveis no texto lido (0 a 100). */
    qualidade: smallint(),
    temImagem: boolean().notNull().default(false),
    largura: integer(),
    altura: integer(),
    rotacao: smallint(),
    /** Folha dos autos pelo carimbo da página ("fls. 401"). */
    folha: text(),
    /** Identificador do documento no tribunal pelo carimbo ("Num. 12345678 - Pág. 3", no PJe). */
    documentoTribunal: text(),
    texto: text().notNull().default(""),
    hashTexto: text(),
    versaoLeitor: text().notNull(),
    erro: text(),
    lidaEm: agora(),
    /** OCR seletivo desta página: na fila, feito ou com falha (vazio quando não precisa). */
    ocr: text({ enum: ["na_fila", "concluido", "falha"] }),
    /** Confiança média do OCR na página (0 a 100), quando a leitura vigente é a do OCR. */
    confianca: smallint(),
    /** Texto da camada nativa, guardado quando outra leitura passou a valer. */
    textoNativo: text(),
    /**
     * Valores, datas e números lidos de forma diferente por duas leituras do OCR: a
     * página fica em revisão até alguém conferir no original.
     */
    divergencias: jsonb().$type<{ primeira: string[]; segunda: string[] }>(),
    revisadaPor: uuid().references(() => users.id, { onDelete: "set null" }),
    revisadaEm: timestamp({ withTimezone: true }),
    /**
     * Quando a página passou a ser conhecida (tempo de registro). Não muda: a leitura
     * vigente pode mudar depois (OCR, revisão), e o histórico fica em autos_leituras.
     */
    registradaEm: agora(),
    /**
     * Versão do extrator de menções aplicada ao texto vigente. Vazio: nunca extraídas;
     * "pendente": extraídas por uma versão anterior, à espera da atual.
     */
    mencoesVersao: text(),
    tsv: tsvector()
      .notNull()
      .generatedAlwaysAs(sql`to_tsvector('public.pt_unaccent', texto)`),
  },
  (t) => [
    unique().on(t.arquivoId, t.numero),
    index("autos_paginas_tsv_idx").using("gin", t.tsv),
    index().on(t.processoId, t.estado),
    index().on(t.processoId, t.hashTexto),
    // A varredura das menções roda a cada poucos segundos: só as páginas pendentes entram no índice.
    index("autos_paginas_mencoes_pendentes_idx").on(t.id).where(sql`mencoes_versao is null or mencoes_versao = 'pendente'`),
  ],
);

/**
 * Histórico das leituras de cada página: cada OCR e cada revisão humana é um evento
 * próprio, com versão, autor e resultado. A página guarda só a leitura que vale; as
 * outras ficam aqui para auditoria e comparação.
 */
export const autosLeituras = pgTable(
  "autos_leituras",
  {
    id: bigserial({ mode: "number" }).primaryKey(),
    paginaId: bigint({ mode: "number" })
      .notNull()
      .references(() => autosPaginas.id, { onDelete: "cascade" }),
    rota: text({ enum: ["nativa", "ocr", "humana"] }).notNull(),
    versao: text().notNull(),
    estado: text({ enum: ["legivel", "suspeita", "aguarda_ocr", "vazia", "falha"] }).notNull(),
    texto: text().notNull().default(""),
    confianca: smallint(),
    /** Se esta leitura passou a valer na página. */
    vigente: boolean().notNull().default(false),
    detalhes: jsonb().$type<Record<string, unknown>>().notNull().default({}),
    autorId: uuid().references(() => users.id, { onDelete: "set null" }),
    criadaEm: agora(),
  },
  (t) => [index().on(t.paginaId, t.criadaEm)],
);

/**
 * Menções encontradas no texto de cada página: valores, datas, identificadores
 * (lote, fatura, rubrica), números de processo, documentos do tribunal e citações
 * de folha ("conforme fls. 14"). São a base das relações entre páginas: duas
 * páginas com o mesmo valor ou o mesmo lote, ou uma que cita a folha da outra.
 *
 * Tempo de registro: a menção vale de `validaDe` até `validaAte`. Quando o texto
 * vigente da página muda (OCR, revisão), as menções antigas são encerradas, não
 * apagadas, e a relação pode ser reconstruída em qualquer corte anterior.
 */
export const autosMencoes = pgTable(
  "autos_mencoes",
  {
    id: bigserial({ mode: "number" }).primaryKey(),
    paginaId: bigint({ mode: "number" })
      .notNull()
      .references(() => autosPaginas.id, { onDelete: "cascade" }),
    processoId: uuid()
      .notNull()
      .references(() => processos.id, { onDelete: "cascade" }),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tipo: text({ enum: ["valor", "data", "identificador", "processo", "documento", "folha"] }).notNull(),
    /** Forma normalizada, usada para ligar páginas ("6000000" para R$ 60.000,00; "R-17"). */
    chave: text().notNull(),
    /** Como aparece no texto. */
    rotulo: text().notNull(),
    versao: text().notNull(),
    validaDe: agora(),
    validaAte: timestamp({ withTimezone: true }),
  },
  (t) => [
    index().on(t.paginaId),
    index("autos_mencoes_vigentes_idx").on(t.processoId, t.tipo, t.chave).where(sql`valida_ate is null`),
    index().on(t.processoId, t.validaDe),
  ],
);

/**
 * Buscas salvas nos autos, para reproduzir a resposta: o corte (instante do
 * conhecimento usado), as versões das ferramentas e a impressão digital do
 * resultado. Refazer a busca no mesmo corte deve dar a mesma impressão digital.
 */
export const autosConsultas = pgTable(
  "autos_consultas",
  {
    id: uuid().primaryKey().defaultRandom(),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    processoId: uuid()
      .notNull()
      .references(() => processos.id, { onDelete: "cascade" }),
    consulta: text().notNull(),
    corte: timestamp({ withTimezone: true }).notNull(),
    versoes: jsonb().$type<Record<string, string>>().notNull(),
    resultado: jsonb().$type<unknown[]>().notNull(),
    impressao: text().notNull(),
    criadaEm: agora(),
  },
  (t) => [index().on(t.processoId, t.criadaEm)],
);

/*
 * Etapa 3 do Causídico 2.0 (validação jurídica, p. 83 do estudo): questões
 * jurídicas sobre os autos, análises conferidas e achados da investigação.
 */

/** Questão jurídica sobre um processo: a pergunta, o polo que representamos e o rito. */
export const autosQuestoes = pgTable(
  "autos_questoes",
  {
    id: uuid().primaryKey().defaultRandom(),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    processoId: uuid()
      .notNull()
      .references(() => processos.id, { onDelete: "cascade" }),
    pergunta: text().notNull(),
    polo: text({ enum: ["autor", "reu"] }).notNull(),
    /** Rito informado ("procedimento comum cível"): define o alcance da tabela de vias. */
    rito: text().notNull(),
    /** Ato de que se quer recorrer ou posição processual, quando a pergunta é de cabimento. */
    ato: text({ enum: ["sentenca", "decisao_interlocutoria", "decisao_monocratica", "acordao", "despacho", "citacao", "nenhum"] })
      .notNull()
      .default("nenhum"),
    criadaEm: agora(),
  },
  (t) => [index().on(t.processoId, t.criadaEm), index().on(t.userId, t.criadaEm)],
);

/**
 * Uma análise da questão, num corte: o que o modelo respondeu, o que o verificador
 * determinístico conferiu, os erros materiais classificados por consequência e os
 * critérios de bloqueio ou abstenção que dispararam. A decisão não vem do modelo.
 */
export const autosAnalises = pgTable(
  "autos_analises",
  {
    id: uuid().primaryKey().defaultRandom(),
    questaoId: uuid()
      .notNull()
      .references(() => autosQuestoes.id, { onDelete: "cascade" }),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    processoId: uuid()
      .notNull()
      .references(() => processos.id, { onDelete: "cascade" }),
    /** Instante do conhecimento usado (tempo de registro), como na busca da Etapa 2. */
    corte: timestamp({ withTimezone: true }).notNull(),
    status: text({ enum: ["na_fila", "processando", "concluida", "erro"] }).notNull().default("na_fila"),
    /** Etapa em andamento, mostrada na tela enquanto a análise roda. */
    progresso: text(),
    erro: text(),
    decisao: text({ enum: ["respondida", "bloqueada", "abstida"] }),
    resposta: jsonb().$type<RespostaDaAnalise>(),
    conferencias: jsonb().$type<AfirmacaoConferida[]>(),
    erros: jsonb().$type<ErroMaterial[]>(),
    criterios: jsonb().$type<CriterioAcionado[]>(),
    escopo: jsonb().$type<EscopoDaAnalise>(),
    versoes: jsonb().$type<Record<string, string>>().notNull().default({}),
    /** Impressão digital das páginas usadas, para refazer a análise no mesmo corte. */
    impressao: text(),
    modelo: text(),
    criadaEm: agora(),
    concluidaEm: timestamp({ withTimezone: true }),
    duracaoMs: integer(),
  },
  (t) => [index().on(t.questaoId, t.criadaEm), index().on(t.processoId, t.criadaEm)],
);

/**
 * Achado da investigação proativa (M05): uma hipótese com indício, diligência de
 * baixo custo e condição de descarte. Quem confirma, refuta ou confirma em parte é
 * o advogado; a varredura não decide nada e não apaga decisão tomada.
 */
export const autosAchados = pgTable(
  "autos_achados",
  {
    id: bigserial({ mode: "number" }).primaryKey(),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    processoId: uuid()
      .notNull()
      .references(() => processos.id, { onDelete: "cascade" }),
    detector: text().notNull(),
    /** Identidade do sinal no processo: a varredura não cria o mesmo achado duas vezes. */
    chave: text().notNull(),
    titulo: text().notNull(),
    indicio: text().notNull(),
    diligencia: text().notNull(),
    descarte: text().notNull(),
    prioridade: smallint().notNull().default(1),
    paginas: jsonb().$type<{ paginaId: number; rotulo: string }[]>().notNull().default([]),
    versao: text().notNull(),
    estado: text({ enum: ["aberto", "confirmado", "parcial", "refutado"] }).notNull().default("aberto"),
    justificativa: text(),
    decididoPor: uuid().references(() => users.id, { onDelete: "set null" }),
    decididoEm: timestamp({ withTimezone: true }),
    /** A última varredura ainda viu o sinal nos autos. */
    sinalAtivo: boolean().notNull().default(true),
    vistoEm: agora(),
    criadoEm: agora(),
  },
  (t) => [unique().on(t.processoId, t.detector, t.chave), index().on(t.processoId, t.estado, t.prioridade)],
);

/*
 * Etapa 4 do Causídico 2.0 (operação assistida, p. 83): o roteiro do rito e o
 * registro do piloto. O piloto do estudo é a contestação cível contratual.
 */

/**
 * Decisão do advogado em cada exigência do rito (src/lib/autos/rito.ts). O
 * roteiro não decide nada: guarda o que foi coberto, o que não se aplica e o
 * material dos autos que o advogado vinculou a cada item.
 */
export const autosRoteiro = pgTable(
  "autos_roteiro",
  {
    id: bigserial({ mode: "number" }).primaryKey(),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    processoId: uuid()
      .notNull()
      .references(() => processos.id, { onDelete: "cascade" }),
    rito: text({ enum: ["contestacao_civel"] }).notNull(),
    /** Id da exigência no roteiro do rito ("C09"). */
    exigencia: text().notNull(),
    estado: text({ enum: ["pendente", "atendida", "nao_se_aplica"] }).notNull().default("pendente"),
    justificativa: text(),
    /** Questões conferidas e achados que o advogado ligou a esta exigência. */
    vinculos: jsonb().$type<{ questoes: string[]; achados: number[] }>().notNull().default({ questoes: [], achados: [] }),
    decididoPor: uuid().references(() => users.id, { onDelete: "set null" }),
    decididoEm: timestamp({ withTimezone: true }),
    criadoEm: agora(),
  },
  (t) => [unique().on(t.processoId, t.rito, t.exigencia), index().on(t.processoId, t.estado)],
);

/**
 * Medida do piloto por caso (Etapa 4): o tempo ativo que o advogado declara e a
 * avaliação dele. Os marcos de relógio saem das tabelas existentes
 * (src/lib/autos/piloto.ts); isto é a parte que só a pessoa sabe informar.
 */
export const autosPiloto = pgTable(
  "autos_piloto",
  {
    id: uuid().primaryKey().defaultRandom(),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    processoId: uuid()
      .notNull()
      .references(() => processos.id, { onDelete: "cascade" }),
    rito: text({ enum: ["contestacao_civel"] }).notNull(),
    /** Minutos de trabalho ativo do advogado neste caso, declarados por ele. */
    minutosAtivos: integer(),
    /** Como ficou a qualidade, na avaliação de quem fez: texto livre. */
    observacao: text(),
    anotadoEm: timestamp({ withTimezone: true }),
    criadoEm: agora(),
  },
  (t) => [unique().on(t.processoId, t.rito)],
);
