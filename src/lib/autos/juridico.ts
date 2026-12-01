/*
 * Regras jurídicas conferíveis da Etapa 3 (Causídico 2.0, p. 83 do estudo:
 * "verificar fonte, data, cabimento e ônus"). São regras puras, sem IA e sem
 * banco: a resposta do modelo é comparada com elas, e não o contrário.
 *
 * O alcance é declarado: a tabela de vias cobre o procedimento comum cível de
 * primeiro grau no CPC. Fora dele, o cabimento fica "fora do alcance" em vez de
 * ser adivinhado (p. 90 do estudo: "uma resposta sem pretensão conclusiva pode
 * ser a resposta correta").
 *
 * Testadas em tests/e2e/autos-validacao.spec.ts.
 */

export const VERSAO_REGRAS = "juridico-1 (CPC: ônus do art. 373, vias e prazos do procedimento comum cível)";

export type Polo = "autor" | "reu";

export const NOMES_POLO: Record<Polo, string> = { autor: "autora", reu: "ré" };

// ---------------------------------------------------------------------------
// Ônus da prova (CPC art. 373)
// ---------------------------------------------------------------------------

/**
 * Natureza do fato afirmado. O CPC distribui o ônus por ela: fato constitutivo é
 * do autor (art. 373, I); impeditivo, modificativo e extintivo são do réu
 * (art. 373, II). O que é matéria processual não se distribui por esse artigo.
 */
export type TipoFato = "constitutivo" | "impeditivo" | "modificativo" | "extintivo" | "processual";

export const NOMES_TIPO_FATO: Record<TipoFato, string> = {
  constitutivo: "fato constitutivo do direito do autor",
  impeditivo: "fato impeditivo do direito do autor",
  modificativo: "fato modificativo do direito do autor",
  extintivo: "fato extintivo do direito do autor (pagamento, prescrição, compensação)",
  processual: "questão processual",
};

export type Onus = { de: Polo | "nenhum"; dispositivo: string; explicacao: string };

/** De quem é o ônus de provar um fato dessa natureza, pela regra legal. */
export function onusDoFato(tipo: TipoFato): Onus {
  if (tipo === "constitutivo") {
    return {
      de: "autor",
      dispositivo: "CPC, art. 373, I",
      explicacao: "O autor prova o fato constitutivo do seu direito.",
    };
  }
  if (tipo === "processual") {
    return {
      de: "nenhum",
      dispositivo: "CPC, art. 373, e art. 337, § 5º",
      explicacao: "Questão processual não se distribui pelo art. 373; parte dela o juízo conhece de ofício.",
    };
  }
  return {
    de: "reu",
    dispositivo: "CPC, art. 373, II",
    explicacao: "O réu prova o fato impeditivo, modificativo ou extintivo do direito do autor.",
  };
}

/**
 * O ônus daquele fato é de quem representamos? É o que decide se uma afirmação
 * sem prova nos autos derruba a conclusão (ônus nosso) ou enfraquece a do outro
 * lado (ônus dele).
 */
export function onusEhNosso(tipo: TipoFato, polo: Polo) {
  const { de } = onusDoFato(tipo);
  return de === polo;
}

/**
 * A distribuição legal pode ser invertida pelo juízo (CPC art. 373, § 1º) ou por
 * convenção (§ 3º). A regra aqui é a legal; uma decisão que redistribuiu o ônus
 * nos autos é fato a provar como qualquer outro, e aparece como afirmação própria.
 */
export const RESSALVA_ONUS = "Distribuição legal (CPC, art. 373). Decisão que inverta o ônus no caso concreto (§ 1º) precisa ser apontada como afirmação, com a folha.";

// ---------------------------------------------------------------------------
// Cabimento e prazo (procedimento comum cível, CPC)
// ---------------------------------------------------------------------------

/** O ato de que se quer recorrer, ou a posição processual em que se está. */
export type Ato = "sentenca" | "decisao_interlocutoria" | "decisao_monocratica" | "acordao" | "despacho" | "citacao" | "nenhum";

export const NOMES_ATO: Record<Ato, string> = {
  sentenca: "sentença",
  decisao_interlocutoria: "decisão interlocutória",
  decisao_monocratica: "decisão monocrática de relator",
  acordao: "acórdão",
  despacho: "despacho",
  citacao: "citação ou intimação para responder",
  nenhum: "nenhum ato específico",
};

export type Via = {
  via: string;
  /** Atos contra os quais a via cabe. */
  atos: Ato[];
  prazoDias: number;
  /** CPC art. 219: nos prazos processuais contam-se somente os dias úteis. */
  uteis: boolean;
  dispositivo: string;
  /** Condição que o advogado precisa conferir antes de usar a via. */
  condicao: string;
};

/**
 * Vias do procedimento comum cível. Não é a lista completa do CPC: é a lista que
 * o sistema sabe conferir. Uma via afirmada fora desta tabela não é tratada como
 * errada, e sim como "fora do alcance da regra" (conferência humana).
 */
export const VIAS: Via[] = [
  {
    via: "apelação",
    atos: ["sentenca"],
    prazoDias: 15,
    uteis: true,
    dispositivo: "CPC, arts. 1.009 e 1.003, § 5º",
    condicao: "Cabe da sentença. O prazo corre da intimação; o preparo é devido salvo gratuidade.",
  },
  {
    via: "agravo de instrumento",
    atos: ["decisao_interlocutoria"],
    prazoDias: 15,
    uteis: true,
    dispositivo: "CPC, arts. 1.015 e 1.003, § 5º",
    condicao: "Só nas hipóteses do art. 1.015. Fora delas, a questão não precluí e volta na apelação (art. 1.009, § 1º).",
  },
  {
    via: "embargos de declaração",
    atos: ["sentenca", "decisao_interlocutoria", "decisao_monocratica", "acordao"],
    prazoDias: 5,
    uteis: true,
    dispositivo: "CPC, arts. 1.022 e 1.023",
    condicao: "Exige obscuridade, contradição, omissão ou erro material apontados no próprio ato. Discordância de mérito não é omissão.",
  },
  {
    via: "agravo interno",
    atos: ["decisao_monocratica"],
    prazoDias: 15,
    uteis: true,
    dispositivo: "CPC, art. 1.021, § 2º",
    condicao: "Cabe da decisão do relator, para o órgão colegiado.",
  },
  {
    via: "recurso especial",
    atos: ["acordao"],
    prazoDias: 15,
    uteis: true,
    dispositivo: "CF, art. 105, III; CPC, art. 1.029",
    condicao: "Exige questão federal infraconstitucional prequestionada e esgotamento da instância; não reexamina prova (Súmula 7 do STJ).",
  },
  {
    via: "recurso extraordinário",
    atos: ["acordao"],
    prazoDias: 15,
    uteis: true,
    dispositivo: "CF, art. 102, III; CPC, art. 1.029",
    condicao: "Exige questão constitucional prequestionada, ofensa direta e repercussão geral.",
  },
  {
    via: "contestação",
    atos: ["citacao"],
    prazoDias: 15,
    uteis: true,
    dispositivo: "CPC, arts. 335 e 336",
    condicao: "Prazo da juntada do aviso ou da audiência de conciliação frustrada; exige impugnação específica (art. 341).",
  },
  {
    via: "impugnação ao cumprimento de sentença",
    atos: ["nenhum"],
    prazoDias: 15,
    uteis: true,
    dispositivo: "CPC, art. 525",
    condicao: "Corre depois do prazo de pagamento do art. 523, sem nova intimação, e tem matérias limitadas.",
  },
];

/** Dos despachos não cabe recurso (CPC, art. 1.001). */
export const SEM_RECURSO: Record<string, string> = { despacho: "CPC, art. 1.001: dos despachos não cabe recurso." };

export type ResultadoCabimento =
  | { estado: "confere"; via: Via }
  | { estado: "incabivel"; motivo: string; cabiveis: string[] }
  | { estado: "prazo_divergente"; via: Via; prazoAfirmado: number }
  | { estado: "fora_do_alcance"; motivo: string };

const semAcento = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();

/**
 * Ritos que a tabela cobre (procedimento comum cível, inclusive a fase de
 * cumprimento) e ritos que ela não cobre: o Juizado tem recurso e prazos
 * próprios (Lei 9.099), e as esferas trabalhista, penal e fiscal, os seus.
 */
const RITO_NO_ALCANCE = /comum|civel|civil|sumari|ordinari|execucao|cumprimento/;
const RITO_FORA_DO_ALCANCE = /juizado|9\.?099|trabalh|penal|criminal|fiscal|eleitoral|militar|arbitr/;

/** A via afirmada cabe contra aquele ato, e o prazo afirmado é o da lei? */
export function conferirCabimento(entrada: { ato: Ato; via: string; prazoDias?: number | null; rito?: string | null }): ResultadoCabimento {
  const rito = semAcento(entrada.rito ?? "");
  if (rito && (RITO_FORA_DO_ALCANCE.test(rito) || !RITO_NO_ALCANCE.test(rito))) {
    return { estado: "fora_do_alcance", motivo: `A tabela de vias cobre o procedimento comum cível; o rito informado é "${entrada.rito}".` };
  }
  const via = VIAS.find((v) => semAcento(v.via) === semAcento(entrada.via));
  if (!via) return { estado: "fora_do_alcance", motivo: `A via "${entrada.via}" não está na tabela de vias conferidas.` };
  if (entrada.ato === "despacho" && via.via !== "embargos de declaração") {
    return { estado: "incabivel", motivo: SEM_RECURSO.despacho, cabiveis: [] };
  }
  if (!via.atos.includes(entrada.ato)) {
    const cabiveis = VIAS.filter((v) => v.atos.includes(entrada.ato)).map((v) => v.via);
    return {
      estado: "incabivel",
      motivo: `${via.via} não cabe contra ${NOMES_ATO[entrada.ato]} (${via.dispositivo}).`,
      cabiveis,
    };
  }
  if (entrada.prazoDias != null && entrada.prazoDias !== via.prazoDias) {
    return { estado: "prazo_divergente", via, prazoAfirmado: entrada.prazoDias };
  }
  return { estado: "confere", via };
}

export const CONTAGEM_DE_PRAZO = "CPC, art. 219: contam-se somente os dias úteis. O termo inicial depende do ato de intimação, que precisa estar nos autos.";

// ---------------------------------------------------------------------------
// Erros materiais classificados por consequência (evidência da Etapa 3)
// ---------------------------------------------------------------------------

/**
 * Como o estudo pede (p. 83), o erro é classificado pelo que ele muda, não pelo
 * seu tipo: é a consequência que decide bloquear, avisar ou apenas registrar.
 */
export type Consequencia = "muda_o_resultado" | "muda_o_fundamento" | "muda_a_forma" | "imaterial";

export const NOMES_CONSEQUENCIA: Record<Consequencia, string> = {
  muda_o_resultado: "muda o resultado",
  muda_o_fundamento: "muda o fundamento",
  muda_a_forma: "muda a forma",
  imaterial: "sem efeito prático",
};

export const EXPLICACAO_CONSEQUENCIA: Record<Consequencia, string> = {
  muda_o_resultado: "Corrigido o erro, a conclusão cai ou se inverte. Bloqueia a entrega como conclusão.",
  muda_o_fundamento: "A conclusão pode se sustentar, mas por outra razão ou com outra prova. Precisa de revisão antes de usar.",
  muda_a_forma: "A conclusão e o fundamento ficam, só a citação, a âncora ou a redação precisam de ajuste.",
  imaterial: "Registrado para auditoria; não muda nada do que o advogado vai decidir.",
};

/** Estado de cada afirmação na saída da auditoria (p. 46 do estudo). */
export type EstadoConferencia = "verificado" | "divergente" | "sem_fonte" | "depende_de_revisao" | "imaterial";

export const NOMES_ESTADO_CONFERENCIA: Record<EstadoConferencia, string> = {
  verificado: "verificado",
  divergente: "divergente",
  sem_fonte: "sem fonte",
  depende_de_revisao: "depende de revisão",
  imaterial: "imaterial",
};

/** Tipos de defeito que o verificador determinístico sabe encontrar. */
export type TipoErro =
  | "pagina_inexistente"
  | "pagina_fora_do_escopo"
  | "sem_pagina_citada"
  | "transcricao_nao_encontrada"
  | "valor_divergente"
  | "identificador_divergente"
  | "data_sem_fonte"
  | "data_posterior_ao_corte"
  | "folha_divergente"
  | "pagina_sem_leitura"
  | "onus_no_polo_errado"
  | "via_incabivel"
  | "prazo_divergente";

export const NOMES_ERRO: Record<TipoErro, string> = {
  pagina_inexistente: "página citada não existe no corte",
  pagina_fora_do_escopo: "página citada não é deste processo",
  sem_pagina_citada: "afirmação sem página citada",
  transcricao_nao_encontrada: "transcrição não encontrada na página citada",
  valor_divergente: "valor citado não está na página",
  identificador_divergente: "identificador citado não está na página",
  data_sem_fonte: "data citada não está na página",
  data_posterior_ao_corte: "data posterior ao corte usado",
  folha_divergente: "folha citada diferente da folha da página",
  pagina_sem_leitura: "página citada ainda não foi lida por inteiro",
  onus_no_polo_errado: "ônus da prova atribuído ao polo errado",
  via_incabivel: "via processual incabível contra o ato",
  prazo_divergente: "prazo divergente do prazo legal",
};

/**
 * Consequência de cada defeito, em afirmação essencial (a conclusão cai sem ela)
 * e em afirmação acessória. Uma só tabela, explícita: é ela que o teste confere.
 */
const CONSEQUENCIA_DO_ERRO: Record<TipoErro, { essencial: Consequencia; acessoria: Consequencia }> = {
  pagina_inexistente: { essencial: "muda_o_resultado", acessoria: "muda_o_fundamento" },
  pagina_fora_do_escopo: { essencial: "muda_o_resultado", acessoria: "muda_o_resultado" },
  sem_pagina_citada: { essencial: "muda_o_resultado", acessoria: "muda_o_fundamento" },
  transcricao_nao_encontrada: { essencial: "muda_o_resultado", acessoria: "muda_o_fundamento" },
  valor_divergente: { essencial: "muda_o_resultado", acessoria: "muda_o_fundamento" },
  identificador_divergente: { essencial: "muda_o_fundamento", acessoria: "muda_a_forma" },
  data_sem_fonte: { essencial: "muda_o_fundamento", acessoria: "muda_a_forma" },
  data_posterior_ao_corte: { essencial: "muda_o_resultado", acessoria: "muda_o_fundamento" },
  folha_divergente: { essencial: "muda_a_forma", acessoria: "imaterial" },
  pagina_sem_leitura: { essencial: "muda_o_fundamento", acessoria: "muda_a_forma" },
  onus_no_polo_errado: { essencial: "muda_o_resultado", acessoria: "muda_o_fundamento" },
  via_incabivel: { essencial: "muda_o_resultado", acessoria: "muda_o_resultado" },
  prazo_divergente: { essencial: "muda_o_resultado", acessoria: "muda_o_resultado" },
};

export function classificarConsequencia(tipo: TipoErro, essencial: boolean): Consequencia {
  return CONSEQUENCIA_DO_ERRO[tipo][essencial ? "essencial" : "acessoria"];
}

/** Estado da afirmação a partir dos defeitos encontrados nela. */
export function estadoDaAfirmacao(erros: { tipo: TipoErro; consequencia: Consequencia }[]): EstadoConferencia {
  if (!erros.length) return "verificado";
  if (erros.some((e) => e.tipo === "sem_pagina_citada" || e.tipo === "pagina_inexistente" || e.tipo === "pagina_fora_do_escopo")) return "sem_fonte";
  if (erros.some((e) => e.tipo === "pagina_sem_leitura")) return "depende_de_revisao";
  if (erros.every((e) => e.consequencia === "imaterial")) return "imaterial";
  return "divergente";
}

export const ORDEM_CONSEQUENCIA: Consequencia[] = ["muda_o_resultado", "muda_o_fundamento", "muda_a_forma", "imaterial"];

/** Contagem por consequência, na ordem da gravidade (relatório da avaliação). */
export function contarPorConsequencia(erros: { consequencia: Consequencia }[]) {
  const contagem = { muda_o_resultado: 0, muda_o_fundamento: 0, muda_a_forma: 0, imaterial: 0 };
  for (const e of erros) contagem[e.consequencia]++;
  return contagem;
}
