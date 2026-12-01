/*
 * Roteiro do rito (Causídico 2.0 · Etapa 4, operação assistida, p. 83: "medir o
 * fluxo completo em um rito"). O piloto do estudo é a contestação cível
 * contratual no TJSP (pp. 9 e 104), e é esse o rito escrito aqui.
 *
 * O roteiro é a lista do que o rito exige, com o dispositivo e a consequência de
 * não atender. Ele não redige nada e não decide nada: diz o que precisa estar
 * coberto, aponta o material dos autos que *pode* servir (as questões já
 * conferidas na Etapa 3 e os achados da investigação) e espera a decisão do
 * advogado em cada item, com justificativa.
 *
 * As pistas são casamento de palavras, e servem para ordenar o que olhar: nunca
 * provam que aquela questão atende àquela exigência. Quem liga é o advogado.
 *
 * Regras puras, testadas em tests/e2e/autos-rito.spec.ts.
 */

export const VERSAO_RITO = "rito-1 (contestação cível, procedimento comum do CPC)";

export const RITOS = { contestacao_civel: "Contestação cível (procedimento comum)" } as const;
export type Rito = keyof typeof RITOS;

export type TipoExigencia = "prazo" | "forma" | "preliminar" | "impugnacao" | "merito" | "prova" | "pedido";

export const NOMES_TIPO_EXIGENCIA: Record<TipoExigencia, string> = {
  prazo: "Prazo e tempestividade",
  forma: "Regularidade da peça",
  preliminar: "Preliminares (art. 337)",
  impugnacao: "Impugnação dos fatos",
  merito: "Defesa de mérito",
  prova: "Provas e documentos",
  pedido: "Pedidos e providências",
};

export type Exigencia = {
  id: string;
  tipo: TipoExigencia;
  titulo: string;
  dispositivo: string;
  /** O que precisa estar na peça, ou o que conferir nos autos. */
  conferir: string;
  /** O que se perde se o item não for atendido. */
  consequencia: string;
  /** O que dos autos já lidos pode cobrir o item (sugestão para o advogado). */
  pistas?: string[];
};

/**
 * Contestação cível no procedimento comum. A ordem é a do trabalho: primeiro o
 * que tranca prazo, depois regularidade, preliminares, fatos, mérito, prova e
 * pedidos.
 */
export const CONTESTACAO: Exigencia[] = [
  {
    id: "C01",
    tipo: "prazo",
    titulo: "Prazo de 15 dias úteis e seu termo inicial",
    dispositivo: "CPC, arts. 335, 219 e 231",
    conferir:
      "Identificar nos autos o ato que abre o prazo: audiência de conciliação sem acordo ou com ausência (art. 335, I), protocolo do pedido de cancelamento da audiência (II) ou a data do art. 231 conforme o modo da citação (III). O prazo corre em dias úteis.",
    consequencia: "Contestação intempestiva leva à revelia, com presunção de veracidade dos fatos alegados (CPC, art. 344).",
    pistas: ["citacao", "citação", "aviso de recebimento", "mandado", "juntada", "audiencia de conciliacao", "audiência de conciliação", "intimacao", "intimação"],
  },
  {
    id: "C02",
    tipo: "prazo",
    titulo: "Prazo em dobro, se for o caso",
    dispositivo: "CPC, arts. 229, 180, 183 e 186",
    conferir:
      "Conferir se há litisconsortes com procuradores diferentes, de escritórios distintos (dobro do art. 229), ou se a parte é Fazenda Pública, Ministério Público ou Defensoria (prazos em dobro próprios).",
    consequencia: "Contar o prazo simples quando cabia o dobro encurta o trabalho sem necessidade; contar em dobro quando não cabia perde o prazo.",
    pistas: ["litisconsorte", "fazenda", "municipio", "município", "estado", "defensoria", "ministerio publico", "ministério público"],
  },
  {
    id: "C03",
    tipo: "prazo",
    titulo: "Desinteresse na audiência de conciliação",
    dispositivo: "CPC, art. 334, § 5º",
    conferir: "Se o cliente não quer a autocomposição, a petição precisa ser protocolada até 10 dias antes da audiência designada.",
    consequencia: "Perdido esse prazo, a audiência acontece e o não comparecimento injustificado é ato atentatório à dignidade da justiça (art. 334, § 8º).",
    pistas: ["audiencia de conciliacao", "audiência de conciliação", "mediacao", "mediação", "designada"],
  },
  {
    id: "C04",
    tipo: "forma",
    titulo: "Representação e procuração nos autos",
    dispositivo: "CPC, arts. 103 e 104",
    conferir: "Procuração do cliente juntada, com poderes para o ato, e qualificação correta das partes e do processo no endereçamento.",
    consequencia: "Sem procuração, o ato é considerado ineficaz se não ratificado no prazo do art. 104, § 1º.",
    pistas: ["procuracao", "procuração", "outorgante", "poderes"],
  },
  {
    id: "C05",
    tipo: "forma",
    titulo: "Toda a matéria de defesa numa só peça",
    dispositivo: "CPC, arts. 336 e 342",
    conferir:
      "Reunir nesta contestação toda a defesa: razões de fato e de direito contra cada pedido e a especificação das provas. Depois dela, só cabem alegações novas nas hipóteses do art. 342 (direito ou fato superveniente, matéria conhecível de ofício, autorização legal expressa).",
    consequencia: "A defesa que ficar de fora, em regra, preclui.",
  },
  {
    id: "C06",
    tipo: "preliminar",
    titulo: "Preliminares do art. 337",
    dispositivo: "CPC, art. 337, I a XIII, e § 5º",
    conferir:
      "Percorrer o rol: inexistência ou nulidade da citação; incompetência absoluta e relativa; incorreção do valor da causa; inépcia da inicial; perempção; litispendência; coisa julgada; conexão; incapacidade da parte, defeito de representação ou falta de autorização; convenção de arbitragem; ausência de legitimidade ou de interesse; falta de caução exigida como preliminar; indevida concessão de gratuidade.",
    consequencia:
      "O juiz conhece de ofício dessas matérias, exceto a convenção de arbitragem e a incompetência relativa (art. 337, § 5º): essas duas, não alegadas agora, precluem.",
    pistas: ["incompetencia", "incompetência", "litispendencia", "litispendência", "coisa julgada", "arbitragem", "ilegitimidade", "legitimidade", "inepcia", "inépcia", "valor da causa", "gratuidade", "conexao", "conexão", "perempcao", "perempção"],
  },
  {
    id: "C07",
    tipo: "preliminar",
    titulo: "Impugnação do valor da causa",
    dispositivo: "CPC, arts. 293 e 337, III",
    conferir: "Se o valor atribuído na inicial não corresponde ao proveito econômico pretendido, impugnar aqui, com o valor que se entende correto.",
    consequencia: "Não impugnado na contestação, o valor preclui, com efeito sobre custas, honorários e rito.",
    pistas: ["valor da causa", "proveito economico", "proveito econômico"],
  },
  {
    id: "C08",
    tipo: "preliminar",
    titulo: "Impugnação da gratuidade de justiça",
    dispositivo: "CPC, art. 100",
    conferir: "Se o autor obteve gratuidade e há elementos que afastem a alegada insuficiência de recursos, impugnar na contestação.",
    consequencia: "A impugnação tem momento próprio; depois dele, o benefício se mantém até revogação por outro fundamento.",
    pistas: ["gratuidade", "hipossuficiencia", "hipossuficiência", "justica gratuita", "justiça gratuita"],
  },
  {
    id: "C09",
    tipo: "impugnacao",
    titulo: "Impugnação específica de cada fato da inicial",
    dispositivo: "CPC, art. 341",
    conferir:
      "Listar os fatos alegados na inicial e responder a cada um, de forma precisa. As exceções do art. 341 (fato sobre o qual não cabe confissão, falta de instrumento da substância do ato, contradição com a defesa em conjunto) afastam a presunção, mas não substituem a impugnação.",
    consequencia: "Fato não impugnado presume-se verdadeiro, mesmo com defesa forte no resto.",
  },
  {
    id: "C10",
    tipo: "merito",
    titulo: "Fatos impeditivos, modificativos ou extintivos",
    dispositivo: "CPC, arts. 350 e 373, II",
    conferir:
      "Alegar e provar o que extingue ou modifica o direito do autor: pagamento, quitação, compensação, novação, transação, prescrição, decadência, condição não cumprida, exceção do contrato não cumprido. O ônus desses fatos é do réu, e o autor será ouvido em réplica.",
    consequencia: "Alegado sem prova, o fato extintivo não aproveita ao réu, porque o ônus é dele.",
    pistas: ["pagamento", "quita", "quitacao", "quitação", "compensacao", "compensação", "novacao", "novação", "transacao", "transação", "prescricao", "prescrição", "decadencia", "decadência", "abatimento", "deducao", "dedução", "aceite", "inadimplemento", "exceção do contrato", "excecao do contrato"],
  },
  {
    id: "C11",
    tipo: "merito",
    titulo: "Defesa sobre o próprio contrato",
    dispositivo: "Código Civil, arts. 421, 422, 476 e 884; CDC, se houver relação de consumo",
    conferir:
      "Conferir no instrumento juntado: o que foi efetivamente contratado, as condições de exigibilidade (aceite, medição, vistoria), os índices e os encargos cobrados, e se há cláusula abusiva ou cobrança em excesso. Se houver relação de consumo, o regime do CDC muda a interpretação e a prova.",
    consequencia: "Discutir só o valor sem atacar a exigibilidade deixa de fora a defesa mais forte do contrato.",
    pistas: ["contrato", "aditivo", "clausula", "cláusula", "aceite", "vistoria", "medicao", "medição", "reajuste", "indice", "índice", "multa", "juros", "correcao", "correção"],
  },
  {
    id: "C12",
    tipo: "prova",
    titulo: "Documentos juntados com a contestação",
    dispositivo: "CPC, arts. 336, 434 e 435",
    conferir:
      "Juntar agora os documentos que provam as alegações do réu. Documento novo só depois, nas hipóteses do art. 435, com justificativa do momento.",
    consequencia: "Documento que podia ser juntado agora e não foi tende a ser recusado depois.",
  },
  {
    id: "C13",
    tipo: "prova",
    titulo: "Provas a produzir e o que ainda falta nos autos",
    dispositivo: "CPC, arts. 336 e 373",
    conferir:
      "Especificar as provas pretendidas (documental complementar, pericial com quesitos, testemunhal com a finalidade de cada depoimento) e pedir o que falta: documento citado e não localizado, exibição, ofício.",
    consequencia: "Prova não especificada na contestação pode ser considerada precluída no saneamento.",
    pistas: ["pericia", "perícia", "quesito", "testemunha", "depoimento", "exibicao", "exibição", "oficio", "ofício", "ausente", "nao localizada", "não localizada"],
  },
  {
    id: "C14",
    tipo: "pedido",
    titulo: "Reconvenção, se cabível",
    dispositivo: "CPC, art. 343",
    conferir: "Se o cliente tem pretensão conexa com a ação ou com o fundamento da defesa, ela vem na própria contestação, com valor e pedido próprios.",
    consequencia: "Fora daqui, a pretensão exige ação autônoma, com custo e tempo próprios.",
    pistas: ["reconvencao", "reconvenção", "credito", "crédito", "contra o autor", "danos"],
  },
];

export const ROTEIROS: Record<Rito, Exigencia[]> = { contestacao_civel: CONTESTACAO };

export type EstadoExigencia = "pendente" | "atendida" | "nao_se_aplica";

export const NOMES_ESTADO_EXIGENCIA: Record<EstadoExigencia, string> = {
  pendente: "a fazer",
  atendida: "coberto",
  nao_se_aplica: "não se aplica",
};

const semAcento = (s: string) =>
  s
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase();

/** Material dos autos que pode cobrir uma exigência, por casamento de palavras. */
export type MaterialDisponivel = {
  questoes: { id: string; texto: string; decisao: string | null }[];
  achados: { id: number; texto: string; estado: string }[];
};

export type Sugestao = {
  questoes: string[];
  achados: number[];
  /** As pistas que casaram, para a tela dizer por que sugeriu. */
  pistas: string[];
};

/**
 * Sugere o que olhar em cada exigência. É ordenação de trabalho, não prova: a
 * palavra "pagamento" numa questão não garante que ela cubra o fato extintivo.
 */
export function sugerirMaterial(exigencia: Exigencia, material: MaterialDisponivel): Sugestao {
  const pistas = exigencia.pistas ?? [];
  if (!pistas.length) return { questoes: [], achados: [], pistas: [] };
  const casadas = new Set<string>();
  const casa = (texto: string) => {
    const t = semAcento(texto);
    const achou = pistas.filter((p) => t.includes(semAcento(p)));
    for (const p of achou) casadas.add(p);
    return achou.length > 0;
  };
  return {
    questoes: material.questoes.filter((q) => casa(q.texto)).map((q) => q.id),
    achados: material.achados.filter((a) => casa(a.texto)).map((a) => a.id),
    pistas: [...casadas],
  };
}

/** Contagem do roteiro por estado, para o painel do caso. */
export function andamentoDoRoteiro(itens: { exigencia: string; estado: EstadoExigencia }[], rito: Rito = "contestacao_civel") {
  const total = ROTEIROS[rito].length;
  const porEstado = { pendente: 0, atendida: 0, nao_se_aplica: 0 };
  const vistos = new Set<string>();
  for (const i of itens) {
    if (vistos.has(i.exigencia)) continue;
    vistos.add(i.exigencia);
    porEstado[i.estado]++;
  }
  porEstado.pendente = total - porEstado.atendida - porEstado.nao_se_aplica;
  return { total, ...porEstado, decididos: porEstado.atendida + porEstado.nao_se_aplica };
}
