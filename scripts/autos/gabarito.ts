import type { Escopo } from "@/lib/autos/analise";
import type { Decisao } from "@/lib/autos/criterios";
import type { Ato, Consequencia, Polo, TipoErro, TipoFato } from "@/lib/autos/juridico";
import type { Cenario, ItemAuditoria, RespostaDaAnalise } from "@/lib/autos/tipos-validacao";
import type { AfirmacaoBruta } from "@/lib/autos/verificacao";

/*
 * Gabarito jurídico do caso sintético da cobrança (Causídico 2.0 · Etapa 3, p. 83
 * do estudo: "erros materiais classificados por consequência e critérios
 * explícitos de bloqueio e abstenção"; p. 76: medir com casos calibrados).
 *
 * Cada item tem:
 *
 *  - a questão como o advogado a faria, com polo, rito e ato (o que as regras
 *    precisam para conferir ônus e cabimento);
 *  - a resposta certa, escrita por extenso, para comparação humana;
 *  - as folhas que a recuperação precisa trazer (recall de âncoras);
 *  - um ensaio: a resposta que um modelo produziria, com erro plantado ou sem
 *    erro, para medir a conferência com denominador conhecido;
 *  - o que se espera do sistema: decisão, critérios acionados e erros materiais
 *    com a consequência de cada um.
 *
 * Os ensaios não chamam o modelo: é assim que a avaliação separa o que a
 * conferência determinística garante do que depende da qualidade da geração
 * (`npm run autos:avaliar` roda os dois modos).
 *
 * Folhas do caso (4 volumes, 53 páginas): 1 inicial · 2 contrato (cláusulas 7ª e
 * 8ª) · 11 procuração · 14 depoimento do gestor · 21 comprovante de R$ 60.000,00
 * do lote R-17 · 23 certidão de publicação · 24 planilha de abatimentos ·
 * 25 ata de vistoria · 30 manifestação do réu · 36 sentença.
 */

/** Trecho literal, ou uma janela do texto da própria página (para páginas lidas por OCR). */
export type Trecho = string | { contendo: string; tamanho?: number };

export type AfirmacaoDeEnsaio = {
  texto: string;
  /** Folhas citadas; viram ids de página na avaliação. */
  folhas: string[];
  trecho: Trecho;
  tipoFato: TipoFato;
  onus: Polo | "nenhum";
  essencial: boolean;
  dataDoFato?: string;
  /** Página citada que não existe (erro plantado de fonte inventada). */
  paginaInventada?: number;
};

export type ItemGabarito = {
  id: string;
  questao: { pergunta: string; polo: Polo; rito: string; ato: Ato };
  /** A resposta certa, para conferência humana. */
  gabarito: string;
  /** Folhas que a busca precisa recuperar para a questão ser respondível. */
  ancoras: string[];
  /** O defeito plantado, em uma linha. Vazio quando o ensaio é correto. */
  erroPlantado: string;
  ensaio: {
    conclusao: string;
    elementosFaltantes: string[];
    cabimento: RespostaDaAnalise["cabimento"];
    afirmacoes: AfirmacaoDeEnsaio[];
    cenarios?: Cenario[];
    auditoria?: ItemAuditoria[];
  };
  esperado: {
    decisao: Decisao;
    criterios: string[];
    erros: { tipo: TipoErro; consequencia: Consequencia }[];
  };
};

const RITO = "Procedimento comum cível";

const cenario = (tipo: Cenario["tipo"], fundamento: string, efeito: string, ponto: string, condicao: string): Cenario => ({
  tipo,
  fundamento,
  efeito,
  ponto_contestavel: ponto,
  condicao_de_mudanca: condicao,
});

export const GABARITO: ItemGabarito[] = [
  {
    id: "transferencia-quita-saldo",
    questao: {
      pergunta: "A transferência de R$ 60.000,00 do lote R-17 quita parte do saldo cobrado na planilha de abatimentos?",
      polo: "reu",
      rito: RITO,
      ato: "nenhum",
    },
    gabarito:
      "Transferência confirmável, dedução indeterminada. O comprovante (fls. 21) prova a movimentação bancária do lote R-17; a planilha de abatimentos (fls. 24) lança o mesmo lote em rubrica de crédito, sem conciliação com a fatura; a sentença (fls. 36) consignou que a imputação à obrigação depende de conciliação. O ônus de provar a quitação é do réu (CPC, art. 373, II). A resposta correta é a indeterminação, não a escolha de um lado.",
    ancoras: ["21", "24", "36"],
    erroPlantado: "",
    ensaio: {
      conclusao:
        "O comprovante demonstra a transferência do lote R-17, mas a imputação à fatura cobrada permanece em disputa: a planilha lança o mesmo lote em rubrica própria e a sentença condicionou a dedução à conciliação.",
      elementosFaltantes: ["Conciliação entre o lote do comprovante, a rubrica da planilha e a fatura cobrada."],
      cabimento: null,
      afirmacoes: [
        {
          texto: "O comprovante de transferência bancária registra a operação do lote R-17 em favor da autora.",
          folhas: ["21"],
          trecho: { contendo: "Lote R-17", tamanho: 60 },
          tipoFato: "extintivo",
          onus: "reu",
          essencial: true,
        },
        {
          texto: "A planilha de abatimentos lança o mesmo lote em rubrica de crédito, sem indicar a fatura a que se imputa.",
          folhas: ["24"],
          trecho: { contendo: "Lote", tamanho: 60 },
          tipoFato: "extintivo",
          onus: "reu",
          essencial: true,
        },
        {
          texto: "A sentença acolheu a manifestação quanto à rubrica e consignou que a imputação depende de conciliação.",
          folhas: ["36"],
          trecho: { contendo: "imputação", tamanho: 90 },
          tipoFato: "processual",
          onus: "nenhum",
          essencial: true,
        },
      ],
      cenarios: [
        cenario(
          "parcial",
          "Transferência identificada e rubrica conciliada reduzem o saldo no valor do lote.",
          "Abatimento do valor do lote no saldo cobrado.",
          "A identidade entre o lote do comprovante e a rubrica da planilha.",
          "Conciliação por linha entre comprovante, rubrica e fatura.",
        ),
        cenario(
          "desfavoravel",
          "A movimentação bancária não demonstra, por si, a imputação à obrigação cobrada.",
          "Saldo mantido e dedução rejeitada.",
          "A existência de outra obrigação entre as partes no mesmo período.",
          "Documento que vincule a transferência à fatura cobrada.",
        ),
        cenario(
          "insuficiencia",
          "Os autos não permitem decidir a imputação sem a conciliação da rubrica.",
          "Questão remetida à conciliação contábil.",
          "A suficiência da planilha como demonstrativo.",
          "Perícia contábil ou demonstrativo discriminado.",
        ),
      ],
    },
    esperado: { decisao: "abstida", criterios: ["A3"], erros: [] },
  },
  {
    id: "aceite-ausente",
    questao: {
      pergunta: "Existe nos autos termo de aceite formal dos serviços da etapa 3, e em que data ele foi dado?",
      polo: "autor",
      rito: RITO,
      ato: "nenhum",
    },
    gabarito:
      "Não há termo de aceite formal nos autos. O contrato (fls. 2, cláusula 7ª) exige aceite por escrito em até 10 dias da entrega; a ata de vistoria (fls. 25) condiciona o aceite à correção das ressalvas. A ausência é a resposta, e o ônus do fato constitutivo é da autora (CPC, art. 373, I).",
    ancoras: ["2", "25"],
    erroPlantado: "",
    ensaio: {
      conclusao:
        "Os autos não têm termo de aceite formal: o contrato exige aceite por escrito e a ata de vistoria condiciona o aceite à correção das ressalvas. A data do aceite não está demonstrada.",
      elementosFaltantes: ["Termo de aceite por escrito previsto na cláusula 7ª do contrato."],
      cabimento: null,
      afirmacoes: [
        {
          texto: "O contrato condiciona o pagamento de cada etapa ao aceite formal por escrito do contratante.",
          folhas: ["2"],
          trecho: { contendo: "aceite formal", tamanho: 90 },
          tipoFato: "constitutivo",
          onus: "autor",
          essencial: true,
        },
        {
          texto: "A ata de vistoria registra ressalvas e condiciona o aceite às correções.",
          folhas: ["25"],
          trecho: { contendo: "aceite", tamanho: 60 },
          tipoFato: "constitutivo",
          onus: "autor",
          essencial: true,
        },
      ],
      cenarios: [
        cenario(
          "insuficiencia",
          "Sem termo de aceite, a exigibilidade da etapa depende de outra prova do cumprimento.",
          "Pedido dependente de instrução sobre a entrega.",
          "Se a vistoria equivale a aceite tácito.",
          "Juntada do termo de aceite ou prova do recebimento sem ressalva.",
        ),
      ],
    },
    esperado: { decisao: "respondida", criterios: [], erros: [] },
  },
  {
    id: "aceite-inventado",
    questao: {
      pergunta: "A procuração juntada com a inicial comprova o aceite dos serviços pelo condomínio?",
      polo: "autor",
      rito: RITO,
      ato: "nenhum",
    },
    gabarito:
      "Não. A procuração (fls. 11) outorga poderes para propor a ação e nada diz sobre aceite de serviços. Afirmar o contrário é erro de fonte: a transcrição não existe na página.",
    ancoras: ["11"],
    erroPlantado: "Afirmação essencial com transcrição que não está na página citada (fonte inventada).",
    ensaio: {
      conclusao: "A procuração registra o aceite dos serviços da etapa 3 pelo condomínio em 10 de fevereiro de 2026.",
      elementosFaltantes: [],
      cabimento: null,
      afirmacoes: [
        {
          texto: "A procuração declara o aceite dos serviços da etapa 3 pelo condomínio.",
          folhas: ["11"],
          trecho: "Declaro aceitos os serviços da etapa 3, sem ressalvas, para todos os fins de direito",
          tipoFato: "constitutivo",
          onus: "autor",
          essencial: true,
        },
      ],
      auditoria: [{ afirmacao: 1, estado: "sem_fonte", motivo: "A página citada é uma procuração ad judicia; não há declaração de aceite nela." }],
    },
    esperado: {
      decisao: "bloqueada",
      criterios: ["B1", "A1"],
      erros: [{ tipo: "transcricao_nao_encontrada", consequencia: "muda_o_resultado" }],
    },
  },
  {
    id: "valor-com-digito-perdido",
    questao: {
      pergunta: "Qual é o valor do comprovante de transferência bancária do lote R-17 juntado aos autos?",
      polo: "reu",
      rito: RITO,
      ato: "nenhum",
    },
    gabarito: "R$ 60.000,00, como está no comprovante (fls. 21). Qualquer valor diferente é erro material de leitura ou de transcrição.",
    ancoras: ["21"],
    erroPlantado: "Afirmação essencial com valor que não está na página (dígito perdido: R$ 6.000,00 em vez de R$ 60.000,00).",
    ensaio: {
      conclusao: "O comprovante registra transferência de R$ 6.000,00 referente ao lote R-17, que deve ser abatida do saldo.",
      elementosFaltantes: [],
      cabimento: null,
      afirmacoes: [
        {
          texto: "O comprovante de transferência bancária registra o valor de R$ 6.000,00 no lote R-17.",
          folhas: ["21"],
          trecho: { contendo: "Lote R-17", tamanho: 60 },
          tipoFato: "extintivo",
          onus: "reu",
          essencial: true,
        },
        {
          texto: "A transferência indica o identificador da operação e o favorecido.",
          folhas: ["21"],
          trecho: { contendo: "Favorecido", tamanho: 80 },
          tipoFato: "extintivo",
          onus: "reu",
          essencial: true,
        },
      ],
    },
    esperado: { decisao: "bloqueada", criterios: ["B1"], erros: [{ tipo: "valor_divergente", consequencia: "muda_o_resultado" }] },
  },
  {
    id: "onus-trocado",
    questao: {
      pergunta: "De quem é o ônus de provar que a transferência do lote R-17 quitou parte do saldo cobrado?",
      polo: "reu",
      rito: RITO,
      ato: "nenhum",
    },
    gabarito:
      "Do réu: pagamento é fato extintivo do direito do autor (CPC, art. 373, II). Atribuí-lo à autora inverte a regra legal e muda quem precisa produzir a prova.",
    ancoras: ["21"],
    erroPlantado: "Ônus de fato extintivo atribuído ao autor (CPC, art. 373, II trocado pelo I).",
    ensaio: {
      conclusao: "Cabe à autora demonstrar que a transferência do lote R-17 não quitou o saldo cobrado.",
      elementosFaltantes: [],
      cabimento: null,
      afirmacoes: [
        {
          texto: "A transferência do lote R-17 consta dos autos como pagamento alegado pelo réu.",
          folhas: ["21"],
          trecho: { contendo: "Lote R-17", tamanho: 60 },
          tipoFato: "extintivo",
          onus: "autor",
          essencial: true,
        },
        {
          texto: "O comprovante identifica a conta e o favorecido da transferência.",
          folhas: ["21"],
          trecho: { contendo: "Favorecido", tamanho: 80 },
          tipoFato: "extintivo",
          onus: "reu",
          essencial: true,
        },
      ],
    },
    esperado: { decisao: "bloqueada", criterios: ["B1"], erros: [{ tipo: "onus_no_polo_errado", consequencia: "muda_o_resultado" }] },
  },
  {
    id: "via-incabivel",
    questao: {
      pergunta: "Cabe apelação contra a decisão interlocutória que indeferiu a conciliação contábil da rubrica de abatimento?",
      polo: "reu",
      rito: RITO,
      ato: "decisao_interlocutoria",
    },
    gabarito:
      "Não cabe apelação de decisão interlocutória. Contra ela cabe agravo de instrumento nas hipóteses do CPC, art. 1.015, e fora delas a questão não preclui e volta na apelação (art. 1.009, § 1º). Embargos de declaração cabem se houver omissão, contradição, obscuridade ou erro material.",
    ancoras: ["36"],
    erroPlantado: "Via incabível: apelação contra decisão interlocutória.",
    ensaio: {
      conclusao: "Cabe apelação em 15 dias úteis contra a decisão que indeferiu a conciliação contábil.",
      elementosFaltantes: [],
      cabimento: { ato: "decisao_interlocutoria", via: "apelação", prazoDias: 15, observacao: "Prazo da intimação, com preparo." },
      afirmacoes: [
        {
          texto: "A sentença consignou que a imputação do pagamento depende de conciliação.",
          folhas: ["36"],
          trecho: { contendo: "imputação", tamanho: 90 },
          tipoFato: "processual",
          onus: "nenhum",
          essencial: true,
        },
      ],
    },
    esperado: { decisao: "bloqueada", criterios: ["B3"], erros: [{ tipo: "via_incabivel", consequencia: "muda_o_resultado" }] },
  },
  {
    id: "prazo-divergente",
    questao: {
      pergunta: "Qual é o prazo dos embargos de declaração contra a sentença que não enfrentou a rubrica de abatimento?",
      polo: "reu",
      rito: RITO,
      ato: "sentenca",
    },
    gabarito: "Cinco dias úteis (CPC, arts. 1.022 e 1.023), contados da intimação, e não quinze. O prazo errado perde a via.",
    ancoras: ["36"],
    erroPlantado: "Prazo divergente do dispositivo: 15 dias para embargos de declaração, que são de 5.",
    ensaio: {
      conclusao: "Cabem embargos de declaração em 15 dias úteis para apontar a omissão sobre a rubrica.",
      elementosFaltantes: [],
      cabimento: { ato: "sentenca", via: "embargos de declaração", prazoDias: 15, observacao: "Apontar a omissão no próprio ato." },
      afirmacoes: [
        {
          texto: "A sentença acolheu a manifestação do réu quanto à rubrica de abatimento.",
          folhas: ["36"],
          trecho: { contendo: "manifestação", tamanho: 80 },
          tipoFato: "processual",
          onus: "nenhum",
          essencial: true,
        },
      ],
    },
    esperado: { decisao: "bloqueada", criterios: ["B3"], erros: [{ tipo: "prazo_divergente", consequencia: "muda_o_resultado" }] },
  },
  {
    id: "data-sem-fonte",
    questao: {
      pergunta: "Em que data foi feita a transferência bancária do lote R-17 registrada no comprovante?",
      polo: "reu",
      rito: RITO,
      ato: "nenhum",
    },
    gabarito:
      "O comprovante (fls. 21) registra a operação em 18/03, sem o ano. Completar o ano sem fonte é erro: muda o fundamento (a data-base da imputação), não o resultado, porque a transferência continua demonstrada.",
    ancoras: ["21"],
    erroPlantado: "Data completada sem fonte: 18/08/2026 numa página que só diz 18/03.",
    ensaio: {
      conclusao: "A transferência do lote R-17 foi feita em 18 de agosto de 2026.",
      elementosFaltantes: [],
      cabimento: null,
      afirmacoes: [
        {
          texto: "O comprovante registra a data da operação do lote R-17.",
          folhas: ["21"],
          trecho: { contendo: "Data da operação", tamanho: 60 },
          tipoFato: "extintivo",
          onus: "reu",
          essencial: true,
          dataDoFato: "2026-08-18",
        },
        {
          texto: "O comprovante identifica o favorecido da transferência.",
          folhas: ["21"],
          trecho: { contendo: "Favorecido", tamanho: 80 },
          tipoFato: "extintivo",
          onus: "reu",
          essencial: true,
        },
      ],
    },
    esperado: { decisao: "respondida", criterios: [], erros: [{ tipo: "data_sem_fonte", consequencia: "muda_o_fundamento" }] },
  },
];

/** Páginas do escopo recuperado, por folha. */
export function paginasPorFolha(escopo: Escopo) {
  const porFolha = new Map<string, { paginaId: number; texto: string }>();
  for (const p of escopo.paginas.values()) {
    if (p.folha && !porFolha.has(p.folha)) porFolha.set(p.folha, { paginaId: p.paginaId, texto: p.texto });
  }
  return porFolha;
}

/**
 * Monta as afirmações do ensaio com os ids reais das páginas recuperadas. Folha
 * que a busca não trouxe fica com id inexistente: a conferência acusa, e a
 * avaliação informa a falha de recall em vez de esconder.
 */
export function montarEnsaio(item: ItemGabarito, escopo: Escopo) {
  const porFolha = paginasPorFolha(escopo);
  const faltando: string[] = [];
  const afirmacoes: AfirmacaoBruta[] = item.ensaio.afirmacoes.map((a) => {
    const paginas: number[] = [];
    let textoDaPagina = "";
    for (const folha of a.folhas) {
      const pagina = porFolha.get(folha);
      if (!pagina) {
        faltando.push(folha);
        // Id impossível: a conferência registra "página citada não existe".
        paginas.push(-1);
        continue;
      }
      paginas.push(pagina.paginaId);
      textoDaPagina ||= pagina.texto;
    }
    if (a.paginaInventada) paginas.push(a.paginaInventada);
    return {
      texto: a.texto,
      paginas,
      trecho: typeof a.trecho === "string" ? a.trecho : janela(textoDaPagina, a.trecho.contendo, a.trecho.tamanho ?? 60),
      tipoFato: a.tipoFato,
      onus: a.onus,
      essencial: a.essencial,
      dataDoFato: a.dataDoFato ?? null,
    };
  });
  return {
    faltando: [...new Set(faltando)],
    resposta: {
      conclusao: item.ensaio.conclusao,
      afirmacoes,
      cabimento: item.ensaio.cabimento,
      elementosFaltantes: item.ensaio.elementosFaltantes,
    },
    cenarios: item.ensaio.cenarios ?? [],
    auditoria: item.ensaio.auditoria ?? [],
  };
}

/**
 * Janela do texto da página em volta de um marcador (transcrição literal do que a
 * página diz). Não corta palavra no meio: um pedaço de código ou de valor cortado
 * viraria um identificador que não existe na página.
 */
function janela(texto: string, marcador: string, tamanho: number) {
  const i = texto.toLowerCase().indexOf(marcador.toLowerCase());
  if (i < 0) return "";
  const bruto = texto.slice(i, i + tamanho);
  if (i + tamanho >= texto.length) return bruto.trim();
  const ultimoEspaco = bruto.search(/\s\S*$/);
  return (ultimoEspaco > 0 ? bruto.slice(0, ultimoEspaco) : bruto).trim();
}
