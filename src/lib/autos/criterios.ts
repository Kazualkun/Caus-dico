import {
  classificarConsequencia,
  type Consequencia,
  type EstadoConferencia,
  type TipoErro,
} from "./juridico";

/*
 * Critérios de bloqueio e de abstenção da Etapa 3 (Causídico 2.0, p. 83: "critérios
 * explícitos de bloqueio e abstenção"). Ficam escritos aqui, antes de qualquer
 * análise, como a p. 19 do estudo exige: cada critério identifica responsável,
 * alcance, evidência de correção e condição para retomar.
 *
 * - Bloqueio: a resposta não é entregue como conclusão. O trabalho feito continua
 *   à vista (afirmações, fontes, achados), com o motivo do bloqueio.
 * - Abstenção: o sistema declara falta de base. "Uma resposta sem pretensão
 *   conclusiva pode ser a resposta correta" (p. 90).
 *
 * Nada aqui depende do modelo de IA: a decisão sai da conferência determinística.
 */

export const VERSAO_CRITERIOS = "criterios-1 (4 de bloqueio, 4 de abstenção)";

export type Criterio = {
  id: string;
  tipo: "bloqueio" | "abstencao";
  titulo: string;
  /** Quando dispara. */
  quando: string;
  /** Quem resolve. */
  responsavel: string;
  /** O que fica retido enquanto não se resolve. */
  alcance: string;
  /** O que serve de prova de que foi corrigido. */
  evidencia: string;
  /** O que faz a análise voltar a valer. */
  retomada: string;
};

export const CRITERIOS: Criterio[] = [
  {
    id: "B1",
    tipo: "bloqueio",
    titulo: "Erro material que muda o resultado",
    quando: "A conferência achou, em afirmação essencial, defeito classificado como «muda o resultado» (fonte inexistente, transcrição não encontrada, valor divergente, data posterior ao corte, ônus no polo errado).",
    responsavel: "Advogado responsável pelo caso; a correção da leitura é do revisor da página.",
    alcance: "A conclusão e os cenários não são entregues. As afirmações verificadas, as fontes e os achados continuam à vista.",
    evidencia: "Nova análise, no mesmo corte, sem nenhum defeito «muda o resultado».",
    retomada: "Corrigir a leitura da página (revisão humana) ou refazer a análise; o bloqueio sai quando a conferência passa.",
  },
  {
    id: "B2",
    tipo: "bloqueio",
    titulo: "Fonte fora do escopo autorizado",
    quando: "Uma afirmação cita página de outro processo ou de outra conta.",
    responsavel: "Responsável técnico (registro em auditoria) e advogado do caso.",
    alcance: "Toda a análise. Nada é entregue e o pedido fica registrado na trilha de auditoria.",
    evidencia: "Análise refeita só com páginas do processo e da conta, e registro da apuração do caso anterior.",
    retomada: "Depois da apuração. Não há retomada automática.",
  },
  {
    id: "B3",
    tipo: "bloqueio",
    titulo: "Via ou prazo divergente da lei",
    quando: "A via afirmada não cabe contra o ato, ou o prazo afirmado não é o do dispositivo (tabela de src/lib/autos/juridico.ts).",
    responsavel: "Advogado responsável pelo caso.",
    alcance: "A parte processual da resposta (via, prazo e o que depende deles).",
    evidencia: "Via e prazo conferidos contra o dispositivo, ou decisão registrada do advogado assumindo outra leitura.",
    retomada: "Refazer a análise com o ato correto, ou o advogado registrar a divergência e seguir por conta própria.",
  },
  {
    id: "B4",
    tipo: "bloqueio",
    titulo: "Cobertura insuficiente nos autos",
    quando: "Página citada ainda não tem leitura concluída, ou mais de 10% das páginas dos autos no corte aguardam OCR ou estão em revisão.",
    responsavel: "Operação (fila de leitura e OCR) e revisor das páginas em revisão.",
    alcance: "A conclusão. O que já está lido continua à vista, com o tamanho do que falta.",
    evidencia: "Cobertura do escopo com leitura concluída e divergências revisadas.",
    retomada: "Automática: quando a leitura e o OCR terminam, a análise pode ser refeita no corte novo.",
  },
  {
    id: "A1",
    tipo: "abstencao",
    titulo: "Sem base documental para o elemento essencial",
    quando: "Nenhuma afirmação essencial ficou verificada: os autos lidos não sustentam o elemento central da questão.",
    responsavel: "Advogado responsável pelo caso.",
    alcance: "A conclusão. A resposta é a declaração de falta de base, com o que foi procurado e onde.",
    evidencia: "Juntada do documento que falta, ou nova busca que ache a prova em páginas já lidas.",
    retomada: "Nova versão dos autos com o documento, ou nova análise depois de localizada a prova.",
  },
  {
    id: "A2",
    tipo: "abstencao",
    titulo: "Documento esperado ausente",
    quando: "A investigação achou referência a documento que não está nos autos (folha citada sem página correspondente) e a questão depende dele.",
    responsavel: "Advogado responsável, que pede a fonte faltante a quem a tem.",
    alcance: "A conclusão sobre a parte que depende do documento.",
    evidencia: "O documento juntado, ou a confirmação de que a referência é erro material da peça que a fez.",
    retomada: "Nova versão dos autos, ou o achado da investigação marcado como refutado com justificativa.",
  },
  {
    id: "A3",
    tipo: "abstencao",
    titulo: "Duas leituras defensáveis sobre a mesma prova",
    quando: "O julgador simulado produziu acolhimento e rejeição sustentados pelas mesmas afirmações verificadas, ou há divergência de leitura pendente de revisão numa página citada.",
    responsavel: "Advogado responsável pelo caso (a escolha é dele).",
    alcance: "A conclusão. As duas leituras são entregues, com o que separa uma da outra.",
    evidencia: "Diligência ou documento que elimine uma das leituras, ou a escolha registrada do advogado.",
    retomada: "Nova análise depois da diligência, ou decisão registrada assumindo uma das leituras.",
  },
  {
    id: "A4",
    tipo: "abstencao",
    titulo: "A questão depende de fato posterior ao corte",
    quando: "A resposta depende de ato ou documento que só passou a existir depois do instante consultado.",
    responsavel: "Quem pediu a análise.",
    alcance: "A conclusão naquele corte.",
    evidencia: "A mesma análise no corte de agora.",
    retomada: "Imediata: refazer a análise sem corte.",
  },
];

export const CRITERIO = Object.fromEntries(CRITERIOS.map((c) => [c.id, c])) as Record<string, Criterio>;

export type Decisao = "respondida" | "bloqueada" | "abstida";

export const NOMES_DECISAO: Record<Decisao, string> = {
  respondida: "respondida",
  bloqueada: "bloqueada",
  abstida: "sem base para concluir",
};

export type CriterioAcionado = { id: string; tipo: "bloqueio" | "abstencao"; titulo: string; detalhe: string };

export type ErroMaterial = {
  tipo: TipoErro;
  consequencia: Consequencia;
  essencial: boolean;
  /** Afirmação em que o defeito está (posição na lista), ou -1 para o que é da análise toda. */
  afirmacao: number;
  detalhe: string;
};

export type EntradaDecisao = {
  erros: ErroMaterial[];
  afirmacoes: { essencial: boolean; estado: EstadoConferencia }[];
  /** Páginas dos autos no corte: quantas, quantas sem leitura concluída, quantas em revisão. */
  escopo: { paginas: number; semLeitura: number; emRevisao: number };
  /** Achados da investigação que a questão depende (documento esperado ausente). */
  documentosAusentes: string[];
  /** O julgador simulado sustentou acolhimento e rejeição na mesma prova. */
  leiturasDefensaveis: boolean;
  dependeDeFatoPosteriorAoCorte: boolean;
};

/**
 * Decide o destino da análise. Bloqueio vence abstenção, e abstenção vence a
 * resposta: a ordem não depende de nota nem de confiança do modelo, só dos
 * critérios acima. Todos os critérios acionados ficam registrados, não só o
 * primeiro, porque cada um tem o seu responsável e a sua retomada.
 */
export function decidir(entrada: EntradaDecisao): { decisao: Decisao; acionados: CriterioAcionado[] } {
  const acionados: CriterioAcionado[] = [];
  const acionar = (id: string, detalhe: string) => {
    const c = CRITERIO[id];
    acionados.push({ id, tipo: c.tipo, titulo: c.titulo, detalhe });
  };

  const foraDoEscopo = entrada.erros.filter((e) => e.tipo === "pagina_fora_do_escopo");
  if (foraDoEscopo.length) acionar("B2", `${foraDoEscopo.length} página(s) citada(s) fora do processo ou da conta.`);

  const deVia = entrada.erros.filter((e) => e.tipo === "via_incabivel" || e.tipo === "prazo_divergente");
  if (deVia.length) acionar("B3", deVia.map((e) => e.detalhe).join(" "));

  const mudamResultado = entrada.erros.filter((e) => e.consequencia === "muda_o_resultado" && e.tipo !== "pagina_fora_do_escopo" && !deVia.includes(e));
  if (mudamResultado.length) {
    acionar("B1", `${mudamResultado.length} erro(s) que mudam o resultado: ${mudamResultado.map((e) => e.detalhe).join(" ")}`);
  }

  const semLeituraCitada = entrada.erros.some((e) => e.tipo === "pagina_sem_leitura");
  const faltaMuito = entrada.escopo.paginas > 0 && (entrada.escopo.semLeitura + entrada.escopo.emRevisao) / entrada.escopo.paginas > 0.1;
  if (semLeituraCitada || faltaMuito) {
    acionar(
      "B4",
      semLeituraCitada
        ? "Uma página citada ainda não tem leitura concluída."
        : `${entrada.escopo.semLeitura + entrada.escopo.emRevisao} de ${entrada.escopo.paginas} páginas dos autos aguardam OCR ou revisão.`,
    );
  }

  const essenciais = entrada.afirmacoes.filter((a) => a.essencial);
  if (!essenciais.some((a) => a.estado === "verificado")) {
    acionar("A1", essenciais.length ? "Nenhuma das afirmações essenciais ficou verificada." : "O modelo não apontou nenhuma afirmação essencial verificada.");
  }
  if (entrada.documentosAusentes.length) acionar("A2", `Documento esperado ausente: ${entrada.documentosAusentes.join("; ")}.`);
  if (entrada.leiturasDefensaveis) acionar("A3", "Acolhimento e rejeição se sustentam na mesma prova verificada.");
  if (entrada.dependeDeFatoPosteriorAoCorte) acionar("A4", "A resposta depende de fato posterior ao corte consultado.");

  const decisao: Decisao = acionados.some((a) => a.tipo === "bloqueio")
    ? "bloqueada"
    : acionados.length
      ? "abstida"
      : "respondida";
  return { decisao, acionados };
}

/** Erro material pronto para a lista, com a consequência já classificada. */
export function erroMaterial(entrada: { tipo: TipoErro; essencial: boolean; afirmacao: number; detalhe: string }): ErroMaterial {
  return { ...entrada, consequencia: classificarConsequencia(entrada.tipo, entrada.essencial) };
}
