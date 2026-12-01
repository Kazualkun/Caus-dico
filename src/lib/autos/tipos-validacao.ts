import type { Ato, EstadoConferencia, Polo } from "./juridico";
import type { AfirmacaoBruta } from "./verificacao";

/*
 * Formatos gravados pela Etapa 3 (colunas jsonb de autos_analises). Ficam num
 * módulo sem dependências para o schema do banco e o código do servidor usarem
 * os mesmos tipos.
 */

/** Cenário do julgador simulado (etapa 4 da Arena, p. 46 do estudo). */
export type Cenario = {
  tipo: "favoravel" | "parcial" | "desfavoravel" | "processual" | "insuficiencia";
  fundamento: string;
  efeito: string;
  ponto_contestavel: string;
  condicao_de_mudanca: string;
};

export const NOMES_CENARIO: Record<Cenario["tipo"], string> = {
  favoravel: "acolhimento",
  parcial: "acolhimento parcial",
  desfavoravel: "rejeição",
  processual: "questão processual antes do mérito",
  insuficiencia: "insuficiência de prova",
};

/** Item da saída do auditor independente (p. 46: verificado, divergente, sem fonte, depende de revisão, imaterial). */
export type ItemAuditoria = {
  /** Posição da afirmação na lista. */
  afirmacao: number;
  estado: EstadoConferencia;
  motivo: string;
};

/** A parte processual da resposta: ato, via e prazo afirmados pelo modelo. */
export type CabimentoAfirmado = {
  ato: Ato;
  via: string;
  prazoDias: number | null;
  observacao: string;
};

/** O que o modelo produziu, antes da conferência (gravado como está, para auditoria). */
export type RespostaDaAnalise = {
  conclusao: string;
  afirmacoes: AfirmacaoBruta[];
  cabimento: CabimentoAfirmado | null;
  elementosFaltantes: string[];
  cenarios: Cenario[];
  auditoria: ItemAuditoria[];
  /** Divergências que o auditor manteve mesmo contra o resto da análise. */
  divergenciasDoAuditor: string[];
  polo: Polo;
};

/** Páginas que entraram na análise e a cobertura dos autos no corte. */
export type EscopoDaAnalise = {
  consulta: string;
  /** Páginas recuperadas pela busca. */
  paginas: number;
  /** Páginas dos autos no corte (denominador da cobertura). */
  paginasDoProcesso: number;
  /** Dos autos no corte, quantas páginas ainda não têm leitura concluída. */
  semLeitura: number;
  /** Dos autos no corte, quantas páginas estão em revisão (leituras divergentes). */
  emRevisao: number;
  /** Páginas que vieram por relação, não pelo texto (caminho registrado na busca). */
  porRelacao: number;
};

// ---------------------------------------------------------------------------
// Investigação (M05): os detectores e o estado de cada achado. Ficam aqui, e não
// em investigacao.ts, porque a tela precisa dos nomes e aquele módulo fala com o
// banco.
// ---------------------------------------------------------------------------

export type Detector =
  | "folha_sem_pagina"
  | "valor_repetido_no_identificador"
  | "valores_diferentes_no_identificador"
  | "leituras_divergentes"
  | "paginas_sem_leitura"
  | "volume_com_outra_versao";

export const DETECTORES: Record<Detector, { familia: string; nome: string; prioridade: number }> = {
  // Família de sinal "originais e anexos" (p. 32 do estudo).
  folha_sem_pagina: { familia: "Originais e anexos", nome: "Documento citado que não está nos autos", prioridade: 5 },
  valor_repetido_no_identificador: { familia: "Originais e anexos", nome: "Mesmo valor e mesmo identificador em documentos diferentes", prioridade: 4 },
  valores_diferentes_no_identificador: { familia: "Originais e anexos", nome: "Valores diferentes para o mesmo identificador", prioridade: 3 },
  // Família "versões e cronologia" / cobertura da leitura.
  leituras_divergentes: { familia: "Versões e leitura", nome: "Campo crítico lido de duas formas", prioridade: 4 },
  paginas_sem_leitura: { familia: "Versões e leitura", nome: "Páginas do processo ainda sem leitura", prioridade: 2 },
  volume_com_outra_versao: { familia: "Versões e leitura", nome: "Volume com outra versão nos autos", prioridade: 3 },
};

export type EstadoAchado = "aberto" | "confirmado" | "parcial" | "refutado";

export const NOMES_ESTADO_ACHADO: Record<EstadoAchado, string> = {
  aberto: "a conferir",
  confirmado: "confirmado",
  parcial: "confirmado em parte",
  refutado: "refutado",
};

/** Achado encontrado pela varredura, antes de ser gravado. */
export type AchadoNovo = {
  detector: Detector;
  /** Identidade do sinal dentro do processo: a mesma varredura não cria o achado duas vezes. */
  chave: string;
  titulo: string;
  /** O indício: o que foi observado nos autos. */
  indicio: string;
  /** O que o advogado precisa olhar (de baixo custo, dentro do espaço autorizado). */
  diligencia: string;
  /** O que derruba a hipótese. */
  descarte: string;
  prioridade: number;
  paginas: { paginaId: number; rotulo: string }[];
};

/** Achado como a tela precisa dele (o registro completo está em autos_achados). */
export type AchadoNaTela = {
  id: number;
  detector: string;
  titulo: string;
  indicio: string;
  diligencia: string;
  descarte: string;
  paginas: { paginaId: number; rotulo: string }[];
  estado: string;
  justificativa: string | null;
  decididoEm: Date | null;
  sinalAtivo: boolean;
};
