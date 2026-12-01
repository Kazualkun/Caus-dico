import { createHash } from "node:crypto";

/*
 * Regras puras da leitura página a página (Causídico 2.0 · M01 Compilador). Ficam
 * separadas do leitor de PDF para serem testadas sem banco nem arquivo
 * (tests/e2e/autos-leitura.spec.ts).
 *
 * A confiança na leitura do texto é um dado próprio da página. Ela nunca vira
 * força probatória: um texto bem lido pode registrar com fidelidade uma afirmação
 * infundada.
 */

export type EstadoPagina = "legivel" | "suspeita" | "aguarda_ocr" | "vazia" | "falha";

export const ESTADOS_PAGINA: Record<EstadoPagina, { nome: string; detalhe: string }> = {
  legivel: { nome: "Legível", detalhe: "Texto lido com qualidade, da camada do PDF ou por OCR." },
  suspeita: {
    nome: "Em revisão",
    detalhe: "Texto com caracteres improváveis, baixa confiança ou valores lidos de forma diferente por duas leituras: confira no original.",
  },
  aguarda_ocr: { nome: "Aguarda OCR", detalhe: "Página digitalizada (imagem), ainda sem texto pesquisável." },
  vazia: { nome: "Sem conteúdo", detalhe: "Nenhum texto além do carimbo, nem na camada do PDF nem na imagem." },
  falha: { nome: "Falha na leitura", detalhe: "O leitor não conseguiu abrir esta página." },
};

/** Abaixo disto (sem contar carimbos), a página não tem texto útil. */
export const MINIMO_TEXTO_UTIL = 30;
/** Percentual mínimo de caracteres plausíveis para o texto nativo ser aceito. */
export const QUALIDADE_MINIMA = 80;

/** Carimbo de folha do e-SAJ ("fls. 401") numa linha própria. */
const CARIMBO_FOLHA = /^\s*(?:fls?|folhas?)\.?\s*(\d{1,6})\s*$/i;
/** Rodapé do PJe ("Num. 12345678 - Pág. 3"). */
const CARIMBO_PJE = /Num\.\s*(\d{5,})\s*-\s*P[áa]g\.\s*(\d{1,5})/i;

/** Folha dos autos e identificador do documento no tribunal, quando a página traz o carimbo. */
export function detectarCarimbos(texto: string): { folha: string | null; documentoTribunal: string | null } {
  let folha: string | null = null;
  for (const linha of texto.split("\n")) {
    const m = CARIMBO_FOLHA.exec(linha);
    if (m) {
      folha = String(Number(m[1]));
      break;
    }
  }
  const pje = CARIMBO_PJE.exec(texto);
  return { folha, documentoTribunal: pje ? `Num. ${pje[1]} - Pág. ${pje[2]}` : null };
}

/** Texto sem as linhas de carimbo: o que sobra é o conteúdo da página. */
export function textoUtil(texto: string) {
  return texto
    .split("\n")
    .filter((linha) => !CARIMBO_FOLHA.test(linha))
    .join("\n")
    .replace(CARIMBO_PJE, "")
    .trim();
}

/**
 * Percentual de caracteres plausíveis num texto em português: letras (com acentos),
 * dígitos, pontuação comum e espaços. Fontes sem mapa de caracteres costumam sair
 * como símbolos, caracteres de controle ou blocos privados do Unicode.
 */
export function qualidadeDoTexto(texto: string): number {
  const semEspacos = texto.replace(/\s+/g, "");
  if (!semEspacos.length) return 0;
  const plausiveis = semEspacos.match(/[\p{Script=Latin}\d.,;:!?¿¡()[\]{}"'“”‘’«»\-–—/\\%$&@#*+=ºª°§_|<>~^`´¨]/gu)?.length ?? 0;
  return Math.round((plausiveis / semEspacos.length) * 100);
}

/**
 * Estado da página a partir do texto nativo e da presença de imagem. A página
 * digitalizada costuma ter só o carimbo da folha como texto, sobre a imagem:
 * por isso o carimbo é descontado antes de decidir.
 */
export function classificarPagina(p: { texto: string; temImagem: boolean }): { estado: EstadoPagina; qualidade: number | null } {
  const util = textoUtil(p.texto);
  if (util.replace(/\s+/g, "").length < MINIMO_TEXTO_UTIL) {
    return { estado: p.temImagem ? "aguarda_ocr" : "vazia", qualidade: null };
  }
  const qualidade = qualidadeDoTexto(util);
  return { estado: qualidade < QUALIDADE_MINIMA ? "suspeita" : "legivel", qualidade };
}

/** Quebras e espaços uniformes: o mesmo conteúdo dá o mesmo hash, venha de onde vier. */
export function normalizarTexto(texto: string) {
  return texto
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t ]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Impressão digital do conteúdo da página (sem carimbos), para achar versões e duplicatas. */
export function hashDoTexto(texto: string) {
  const util = textoUtil(texto).replace(/\s+/g, " ").trim().toLowerCase();
  return util ? createHash("sha256").update(util).digest("hex") : null;
}

/** Os primeiros bytes de todo PDF. */
export function pareceSerPdf(inicio: Uint8Array) {
  const assinatura = "%PDF-";
  // Alguns geradores põem lixo antes da assinatura; o padrão tolera até 1024 bytes.
  const cabeca = Buffer.from(inicio.subarray(0, 1024)).toString("latin1");
  return cabeca.includes(assinatura);
}

// ---------------------------------------------------------------------------
// OCR seletivo
// ---------------------------------------------------------------------------

/** Confiança média mínima do OCR para a página contar como legível. */
export const CONFIANCA_MINIMA_OCR = 70;
/** Palavra com dígito abaixo desta confiança pede segunda leitura da página. */
export const CONFIANCA_CRITICA_OCR = 85;

/**
 * Campos críticos: valores, datas, números de processo (CNJ) e outros números
 * longos (contas, lotes, protocolos). Um dígito trocado muda prazo, saldo ou
 * identidade, então são eles que a segunda leitura confere.
 */
const CRITICOS = [
  /R\$\s?\d{1,3}(?:\.\d{3})*,\d{2}/g, // valor em reais
  /\b\d{7}-\d{2}\.\d{4}\.\d\.\d{2}\.\d{4}\b/g, // número CNJ
  /\b\d{1,2}\/\d{1,2}(?:\/\d{2,4})?\b/g, // data
  /\b\d[\d.\-/]{3,}\d\b/g, // número longo
];

/** Campos críticos do texto, normalizados (sem espaço no valor), na ordem em que aparecem. */
export function tokensCriticos(texto: string): string[] {
  const achados: { inicio: number; fim: number; valor: string }[] = [];
  for (const re of CRITICOS) {
    for (const m of texto.matchAll(re)) {
      const inicio = m.index ?? 0;
      const fim = inicio + m[0].length;
      // Um trecho já coberto por um padrão mais específico (ex.: a data dentro do número CNJ) não conta de novo.
      if (achados.some((a) => inicio < a.fim && fim > a.inicio)) continue;
      achados.push({ inicio, fim, valor: m[0].replace(/\s+/g, "") });
    }
  }
  return achados.sort((a, b) => a.inicio - b.inicio).map((a) => a.valor);
}

/**
 * Compara os campos críticos de duas leituras da mesma página. Diferença em
 * qualquer um (contando repetições) põe a página em revisão, com as duas versões
 * à vista: "13/08" numa leitura e "18/08" na outra.
 */
export function compararCriticos(primeira: string[], segunda: string[]) {
  const restante = [...segunda];
  const soPrimeira: string[] = [];
  for (const t of primeira) {
    const i = restante.indexOf(t);
    if (i >= 0) restante.splice(i, 1);
    else soPrimeira.push(t);
  }
  return { divergente: soPrimeira.length > 0 || restante.length > 0, soPrimeira, soSegunda: restante };
}

/** Estado da página a partir do resultado do OCR. */
export function classificarOcr(p: { texto: string; confianca: number; divergente: boolean }): { estado: EstadoPagina; qualidade: number | null } {
  const util = textoUtil(p.texto);
  if (util.replace(/\s+/g, "").length < MINIMO_TEXTO_UTIL) return { estado: "vazia", qualidade: null };
  const qualidade = qualidadeDoTexto(util);
  const duvidosa = p.divergente || p.confianca < CONFIANCA_MINIMA_OCR || qualidade < QUALIDADE_MINIMA;
  return { estado: duvidosa ? "suspeita" : "legivel", qualidade };
}
