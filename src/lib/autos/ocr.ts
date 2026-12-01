import "server-only";
import { existsSync } from "node:fs";
import path from "node:path";
import type { Worker } from "tesseract.js";
import { renderPageAsImage } from "unpdf";
import { compararCriticos, CONFIANCA_CRITICA_OCR, normalizarTexto, tokensCriticos } from "./classificacao";
import type { DocumentoPdf } from "./leitor";

/*
 * OCR seletivo (Causídico 2.0 · M01): só as páginas digitalizadas ou com texto
 * nativo duvidoso. A página é renderizada a partir do original (pdf.js no
 * @napi-rs/canvas) e lida pelo Tesseract (tesseract.js, que roda num worker
 * thread, fora do processo principal), com o modelo de português que vem como
 * dependência do projeto: nada é baixado nem enviado para fora do servidor.
 *
 * Campos críticos (valores, datas, números de processo e outros números longos)
 * com confiança baixa disparam uma segunda leitura por outro método (outra
 * resolução e outra segmentação). Se as duas discordarem, a página fica em
 * revisão com as duas versões à vista, em vez de escolher uma em silêncio.
 */

export const VERSAO_OCR = "ocr-1 (tesseract.js 7, português best_int)";
const DPI = 300;
const DPI_SEGUNDA = 400;
/** Lado maior da imagem renderizada, em pixels: páginas grandes (A3, plantas) não estouram a memória. */
const LADO_MAXIMO = 4600;
const OCIOSO_MS = 60_000;

export class OcrIndisponivelError extends Error {}

/** OCR ligado neste ambiente (OCR_HABILITADO=false desliga; as páginas ficam aguardando). */
export function ocrHabilitado() {
  return process.env.OCR_HABILITADO !== "false";
}

type Tesseract = typeof import("tesseract.js");
type Motor = { worker: Worker; tesseract: Tesseract };

/**
 * Um worker do Tesseract por vaga de OCR (AUTOS_OCR_PARALELO): cada página usa um
 * worker só dela do começo ao fim, porque a segmentação muda entre a primeira e a
 * segunda leitura.
 */
type Pool = { livres: Motor[]; criados: number; esperando: ((m: Motor) => void)[] };
const TAMANHO_POOL = Math.max(1, Number(process.env.AUTOS_OCR_PARALELO ?? 1) || 1);

const global = globalThis as unknown as { poolOcr?: Pool; ociosoOcr?: NodeJS.Timeout };

/** Pasta do modelo de português (por.traineddata.gz), que vem no pacote @tesseract.js-data/por. */
function pastaDoIdioma() {
  return process.env.OCR_IDIOMA_DIR ?? path.join(process.cwd(), "node_modules", "@tesseract.js-data", "por", "4.0.0_best_int");
}

async function criarMotor(): Promise<Motor> {
  const pasta = pastaDoIdioma();
  if (!existsSync(path.join(pasta, "por.traineddata.gz"))) {
    throw new OcrIndisponivelError(`Modelo de português do OCR não encontrado em ${pasta}. Rode npm install.`);
  }
  try {
    const tesseract = await import("tesseract.js");
    const worker = await tesseract.createWorker("por", tesseract.OEM.LSTM_ONLY, {
      langPath: pasta,
      gzip: true,
      // Lê o modelo da pasta a cada início, sem gravar cópia no diretório de trabalho.
      cacheMethod: "none",
      logger: () => {},
    });
    return { worker, tesseract };
  } catch (e) {
    throw new OcrIndisponivelError(`O motor de OCR não iniciou: ${e instanceof Error ? e.message : e}`);
  }
}

/** Empresta um worker livre, cria um novo se o pool ainda não está cheio, ou espera a vez. */
async function adquirirMotor(): Promise<Motor> {
  clearTimeout(global.ociosoOcr);
  const pool = (global.poolOcr ??= { livres: [], criados: 0, esperando: [] });
  const livre = pool.livres.pop();
  if (livre) return livre;
  if (pool.criados < TAMANHO_POOL) {
    pool.criados++;
    try {
      return await criarMotor();
    } catch (e) {
      pool.criados--;
      throw e;
    }
  }
  return new Promise<Motor>((ok) => pool.esperando.push(ok));
}

function devolverMotor(motor: Motor) {
  const pool = global.poolOcr!;
  const proximo = pool.esperando.shift();
  if (proximo) return proximo(motor);
  pool.livres.push(motor);
  if (pool.livres.length === pool.criados) agendarEncerramento();
}

/** Sem páginas por um minuto, os workers do Tesseract são encerrados e a memória volta. */
function agendarEncerramento() {
  clearTimeout(global.ociosoOcr);
  global.ociosoOcr = setTimeout(() => void encerrarOcr(), OCIOSO_MS);
  global.ociosoOcr.unref();
}

async function renderizar(documento: DocumentoPdf, numero: number, dpi: number) {
  const pagina = await documento.getPage(numero);
  const { width, height } = pagina.getViewport({ scale: 1 });
  pagina.cleanup();
  const escala = Math.min(dpi / 72, LADO_MAXIMO / Math.max(width, height));
  try {
    const png = await renderPageAsImage(documento, numero, { canvasImport: () => import("@napi-rs/canvas"), scale: escala });
    return { png: Buffer.from(png), dpi: Math.round(escala * 72) };
  } catch (e) {
    const mensagem = e instanceof Error ? e.message : String(e);
    if (/canvas/i.test(mensagem) && /(cannot find|not found|failed to load|module)/i.test(mensagem)) {
      throw new OcrIndisponivelError(`O renderizador de páginas (@napi-rs/canvas) não carregou: ${mensagem}`);
    }
    throw e;
  }
}

type Palavra = { texto: string; confianca: number };

async function reconhecer(motor: Motor, png: Buffer, psm: string) {
  await motor.worker.setParameters({ tessedit_pageseg_mode: psm as never, user_defined_dpi: String(DPI) });
  const { data } = await motor.worker.recognize(png, {}, { text: true, blocks: true });
  const palavras: Palavra[] = (data.blocks ?? []).flatMap((b) =>
    b.paragraphs.flatMap((p) => p.lines.flatMap((l) => l.words.map((w) => ({ texto: w.text, confianca: Math.round(w.confidence) })))),
  );
  return { texto: normalizarTexto(data.text ?? ""), confianca: Math.round(data.confidence ?? 0), palavras };
}

export type LeituraOcr = {
  texto: string;
  confianca: number;
  dpi: number;
  criticos: string[];
  /** Palavras com dígito abaixo da confiança crítica (as primeiras 30). */
  palavrasFracas: Palavra[];
  segunda: { dpi: number; segmentacao: string; confianca: number; criticos: string[] } | null;
  divergencias: { primeira: string[]; segunda: string[] } | null;
  duracaoMs: number;
};

/** Lê uma página do documento aberto por OCR, com segunda leitura dos campos críticos quando preciso. */
export async function lerPorOcr(documento: DocumentoPdf, numero: number): Promise<LeituraOcr> {
  const inicio = Date.now();
  const motor = await adquirirMotor();
  try {
    const imagem = await renderizar(documento, numero, DPI);
    const primeira = await reconhecer(motor, imagem.png, motor.tesseract.PSM.AUTO);
    const criticos = tokensCriticos(primeira.texto);
    const fracas = primeira.palavras.filter((p) => /\d/.test(p.texto) && p.confianca < CONFIANCA_CRITICA_OCR);

    let segunda: LeituraOcr["segunda"] = null;
    let divergencias: LeituraOcr["divergencias"] = null;
    if (fracas.length) {
      const outra = await renderizar(documento, numero, DPI_SEGUNDA);
      const leitura = await reconhecer(motor, outra.png, motor.tesseract.PSM.SINGLE_BLOCK);
      const criticosSegunda = tokensCriticos(leitura.texto);
      segunda = { dpi: outra.dpi, segmentacao: "bloco único", confianca: leitura.confianca, criticos: criticosSegunda };
      const comparacao = compararCriticos(criticos, criticosSegunda);
      if (comparacao.divergente) divergencias = { primeira: comparacao.soPrimeira, segunda: comparacao.soSegunda };
    }
    return {
      texto: primeira.texto,
      confianca: primeira.confianca,
      dpi: imagem.dpi,
      criticos,
      palavrasFracas: fracas.slice(0, 30),
      segunda,
      divergencias,
      duracaoMs: Date.now() - inicio,
    };
  } finally {
    devolverMotor(motor);
  }
}

/** Encerra os workers livres do OCR agora (ociosidade ou fim de scripts de linha de comando). */
export async function encerrarOcr() {
  clearTimeout(global.ociosoOcr);
  const pool = global.poolOcr;
  if (!pool) return;
  const livres = pool.livres.splice(0);
  pool.criados -= livres.length;
  await Promise.all(livres.map((m) => m.worker.terminate().catch(() => {})));
}
