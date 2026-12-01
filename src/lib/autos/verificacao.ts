import { extrairMencoes } from "./mencoes";
import {
  conferirCabimento,
  estadoDaAfirmacao,
  onusDoFato,
  type Ato,
  type EstadoConferencia,
  type Polo,
  type TipoFato,
} from "./juridico";
import { erroMaterial, type ErroMaterial } from "./criterios";

/*
 * Verificador determinístico da Etapa 3 (Causídico 2.0, p. 46 do estudo: "um
 * verificador determinístico confere números, IDs e datas onde é possível").
 *
 * Ele é autoritativo: o que o modelo de IA afirma sobre a própria resposta não
 * muda o resultado da conferência. O auditor de IA pode agravar um item
 * (verificado -> divergente), nunca melhorá-lo.
 *
 * Tudo aqui é função pura sobre as páginas no corte, para rodar igual na tela,
 * na avaliação e no teste (tests/e2e/autos-validacao.spec.ts).
 */

export const VERSAO_VERIFICACAO = "verificacao-1 (fonte, transcrição, valor, identificador, data, folha, ônus, cabimento)";

export type EstadoPaginaConferida = "legivel" | "suspeita" | "aguarda_ocr" | "vazia" | "falha";

/** Página do escopo autorizado, como era conhecida no corte. */
export type PaginaConferida = {
  paginaId: number;
  arquivoNome: string;
  numero: number;
  folha: string | null;
  estado: EstadoPaginaConferida;
  texto: string;
};

/** O que o modelo afirmou, antes de qualquer conferência. */
export type AfirmacaoBruta = {
  texto: string;
  tipoFato: TipoFato;
  /** A conclusão cai sem esta afirmação. */
  essencial: boolean;
  /** Ids das páginas citadas. */
  paginas: number[];
  /** Transcrição literal e contínua do trecho que sustenta a afirmação. */
  trecho: string;
  /** Data do fato afirmado (ISO), quando a afirmação tem data. */
  dataDoFato: string | null;
  /** De quem o modelo diz que é o ônus de provar o fato. */
  onus: Polo | "nenhum";
};

export type Ancora = { paginaId: number; arquivoNome: string; numero: number; folha: string | null };

export type AfirmacaoConferida = {
  afirmacao: AfirmacaoBruta;
  estado: EstadoConferencia;
  /** Páginas citadas que existem no escopo e no corte. */
  ancoras: Ancora[];
  /** A transcrição foi encontrada em alguma página citada. */
  transcricaoLocalizada: boolean;
  /** Ônus pela regra legal (CPC art. 373), independente do que o modelo disse. */
  onusLegal: ReturnType<typeof onusDoFato>;
  erros: ErroMaterial[];
};

const semAcento = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "");
/** Comparação de transcrição: sem acento, sem caixa e com espaços colapsados. */
const comparavel = (s: string) => semAcento(s).toLowerCase().replace(/\s+/g, " ").trim();
/** Mínimo de caracteres para uma transcrição ser conferível. */
const MINIMO_TRANSCRICAO = 12;

type Chaves = { valor: Set<string>; identificador: Set<string>; data: Set<string>; folha: Set<string>; processo: Set<string>; documento: Set<string> };

function chavesDoTexto(texto: string): Chaves {
  const chaves: Chaves = { valor: new Set(), identificador: new Set(), data: new Set(), folha: new Set(), processo: new Set(), documento: new Set() };
  for (const m of extrairMencoes(texto)) chaves[m.tipo].add(m.chave);
  return chaves;
}

function rotulosDoTexto(texto: string, tipo: keyof Chaves) {
  return extrairMencoes(texto)
    .filter((m) => m.tipo === tipo)
    .map((m) => m.rotulo);
}

export type EntradaConferencia = {
  afirmacoes: AfirmacaoBruta[];
  /** Páginas do escopo (processo e conta) no corte, por id. */
  paginas: Map<number, PaginaConferida>;
  /** Ids citados que existem no banco mas são de outro processo ou de outra conta. */
  foraDoEscopo?: Set<number>;
  /** Polo que representamos: decide se um ônus sem prova derruba a nossa conclusão. */
  polo: Polo;
  corte: Date;
};

/**
 * Confere cada afirmação contra as páginas citadas. Devolve o estado de cada uma
 * e a lista de erros materiais, cada um já classificado pela consequência.
 */
export function conferirAfirmacoes(entrada: EntradaConferencia): { conferidas: AfirmacaoConferida[]; erros: ErroMaterial[] } {
  const conferidas: AfirmacaoConferida[] = [];
  const todos: ErroMaterial[] = [];

  entrada.afirmacoes.forEach((a, i) => {
    const erros: ErroMaterial[] = [];
    const erro = (tipo: Parameters<typeof erroMaterial>[0]["tipo"], detalhe: string) => {
      const e = erroMaterial({ tipo, essencial: a.essencial, afirmacao: i, detalhe });
      erros.push(e);
      todos.push(e);
    };
    const ordinal = `Afirmação ${i + 1}`;

    // 1. Fonte: as páginas citadas existem, são do escopo e estão lidas.
    const ancoras: Ancora[] = [];
    const paginas: PaginaConferida[] = [];
    for (const id of [...new Set(a.paginas)]) {
      const pagina = entrada.paginas.get(id);
      if (!pagina) {
        if (entrada.foraDoEscopo?.has(id)) erro("pagina_fora_do_escopo", `${ordinal}: a página ${id} não é deste processo.`);
        else erro("pagina_inexistente", `${ordinal}: a página ${id} não existe nos autos no corte usado.`);
        continue;
      }
      paginas.push(pagina);
      ancoras.push({ paginaId: pagina.paginaId, arquivoNome: pagina.arquivoNome, numero: pagina.numero, folha: pagina.folha });
      if (pagina.estado === "aguarda_ocr" || pagina.estado === "falha") {
        erro("pagina_sem_leitura", `${ordinal}: a página ${rotuloDaPagina(pagina)} ainda não tem leitura concluída (${pagina.estado}).`);
      } else if (pagina.estado === "suspeita") {
        erro("pagina_sem_leitura", `${ordinal}: a página ${rotuloDaPagina(pagina)} está em revisão (leituras divergentes).`);
      }
    }
    if (!a.paginas.length) erro("sem_pagina_citada", `${ordinal}: nenhuma página citada.`);

    // 2. Transcrição: o trecho tem de estar numa das páginas citadas.
    const trecho = comparavel(a.trecho);
    const textos = paginas.map((p) => comparavel(p.texto));
    const transcricaoLocalizada = trecho.length >= MINIMO_TRANSCRICAO && textos.some((t) => t.includes(trecho));
    if (paginas.length && !transcricaoLocalizada) {
      erro(
        "transcricao_nao_encontrada",
        trecho.length < MINIMO_TRANSCRICAO
          ? `${ordinal}: transcrição ausente ou curta demais para conferir.`
          : `${ordinal}: a transcrição não foi encontrada no texto das páginas citadas.`,
      );
    }

    // 3. Números e datas: valores, identificadores, processos, documentos e folhas
    //    afirmados precisam estar no texto das páginas citadas.
    if (paginas.length) {
      const doTexto = chavesDoTexto(`${a.texto}\n${a.trecho}`);
      const nasPaginas = paginas.map((p) => chavesDoTexto(p.texto));
      const emAlguma = (tipo: keyof Chaves, chave: string) => nasPaginas.some((c) => c[tipo].has(chave));

      for (const chave of doTexto.valor) {
        if (!emAlguma("valor", chave)) {
          const rotulo = rotulosDoTexto(`${a.texto}\n${a.trecho}`, "valor").find((r) => r.replace(/\D/g, "").replace(/^0+/, "") === chave) ?? chave;
          erro("valor_divergente", `${ordinal}: o valor ${rotulo} não aparece nas páginas citadas.`);
        }
      }
      for (const tipo of ["identificador", "processo", "documento"] as const) {
        for (const chave of doTexto[tipo]) {
          if (!emAlguma(tipo, chave)) {
            erro("identificador_divergente", `${ordinal}: o identificador ${chave.replace(/^[a-z]+:/, "")} não aparece nas páginas citadas.`);
          }
        }
      }
      // Folha afirmada: ou é a folha de uma página citada, ou a citação está no texto dela.
      for (const chave of doTexto.folha) {
        const naAncora = paginas.some((p) => p.folha === chave);
        if (!naAncora && !emAlguma("folha", chave)) {
          erro("folha_divergente", `${ordinal}: a folha ${chave} não é a das páginas citadas nem é citada no texto delas.`);
        }
      }

      const datas = new Set(doTexto.data);
      if (a.dataDoFato) datas.add(a.dataDoFato);
      for (const data of datas) {
        if (!emAlguma("data", data)) erro("data_sem_fonte", `${ordinal}: a data ${formatarIso(data)} não aparece nas páginas citadas.`);
        else if (depoisDoCorte(data, entrada.corte)) {
          erro("data_posterior_ao_corte", `${ordinal}: a data ${formatarIso(data)} é posterior ao corte consultado.`);
        }
      }
    }

    // 4. Ônus: o que o modelo atribuiu tem de ser o que a lei distribui.
    const onusLegal = onusDoFato(a.tipoFato);
    if (a.onus !== onusLegal.de) {
      erro(
        "onus_no_polo_errado",
        `${ordinal}: o ônus de ${a.tipoFato === "processual" ? "questão processual" : `provar ${a.tipoFato}`} é ${
          onusLegal.de === "nenhum" ? "indistribuível pelo art. 373" : `d${onusLegal.de === "autor" ? "o autor" : "o réu"}`
        } (${onusLegal.dispositivo}), e a análise atribuiu a ${a.onus}.`,
      );
    }

    conferidas.push({ afirmacao: a, estado: estadoDaAfirmacao(erros), ancoras, transcricaoLocalizada, onusLegal, erros });
  });

  return { conferidas, erros: todos };
}

/** Conferência da parte processual: a via e o prazo afirmados contra o dispositivo. */
export function conferirVia(entrada: { ato: Ato; via: string; prazoDias?: number | null; rito?: string | null }) {
  const resultado = conferirCabimento(entrada);
  const erros: ErroMaterial[] = [];
  if (resultado.estado === "incabivel") {
    erros.push(
      erroMaterial({
        tipo: "via_incabivel",
        essencial: true,
        afirmacao: -1,
        detalhe: `${resultado.motivo}${resultado.cabiveis.length ? ` Contra esse ato cabe: ${resultado.cabiveis.join(", ")}.` : ""}`,
      }),
    );
  }
  if (resultado.estado === "prazo_divergente") {
    erros.push(
      erroMaterial({
        tipo: "prazo_divergente",
        essencial: true,
        afirmacao: -1,
        detalhe: `O prazo de ${resultado.via.via} é de ${resultado.via.prazoDias} dias úteis (${resultado.via.dispositivo}), e a análise afirmou ${resultado.prazoAfirmado}.`,
      }),
    );
  }
  return { resultado, erros };
}

export const rotuloDaPagina = (p: Pick<PaginaConferida, "arquivoNome" | "numero" | "folha">) =>
  `${p.arquivoNome} · p. ${p.numero}${p.folha ? ` · fls. ${p.folha}` : ""}`;

function formatarIso(iso: string) {
  const [a, m, d] = iso.split("-");
  return d ? `${d}/${m}/${a}` : iso;
}

/** A data do fato é posterior ao corte? Compara pelo fim do dia, em UTC. */
function depoisDoCorte(iso: string, corte: Date) {
  const d = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return false;
  return d.getTime() > corte.getTime();
}

/** Contagem dos estados, para o resumo da tela e da avaliação. */
export function contarEstados(conferidas: AfirmacaoConferida[]) {
  const contagem: Record<EstadoConferencia, number> = { verificado: 0, divergente: 0, sem_fonte: 0, depende_de_revisao: 0, imaterial: 0 };
  for (const c of conferidas) contagem[c.estado]++;
  return contagem;
}

/**
 * Pior estado entre a conferência determinística e o auditor de IA. A conferência
 * é autoritativa: o auditor pode agravar um item (apontar divergência onde o
 * verificador não tinha o que conferir), nunca melhorá-lo.
 */
const GRAVIDADE: Record<EstadoConferencia, number> = { verificado: 0, imaterial: 1, depende_de_revisao: 2, divergente: 3, sem_fonte: 4 };

export const piorEstado = (a: EstadoConferencia, b: EstadoConferencia) => (GRAVIDADE[b] > GRAVIDADE[a] ? b : a);
