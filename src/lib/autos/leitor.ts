import "server-only";
import { getDocumentProxy, getMeta, getResolvedPDFJS } from "unpdf";
import { classificarPagina, detectarCarimbos, hashDoTexto, normalizarTexto, type EstadoPagina } from "./classificacao";

/*
 * Leitura página a página (rota nativa). Cada página sai com o texto da camada
 * nativa do PDF, a presença de imagem, as dimensões e o estado de leitura. As
 * páginas digitalizadas ficam marcadas "aguarda OCR": o OCR seletivo entra como
 * outra rota, com versão própria, sem tocar no original nem nesta leitura.
 */

/** Versão do leitor: muda quando a regra de leitura ou classificação muda, para reler só o necessário. */
export const VERSAO_LEITOR = "nativa-1";

export class PdfProtegidoError extends Error {
  constructor() {
    super("O PDF está protegido por senha. Envie uma cópia sem senha, exportada do sistema do tribunal.");
  }
}
export class PdfInvalidoError extends Error {
  constructor() {
    super("O arquivo não é um PDF válido ou está corrompido.");
  }
}

export type DocumentoPdf = Awaited<ReturnType<typeof getDocumentProxy>>;

export type LeituraPagina = {
  numero: number;
  estado: EstadoPagina;
  rota: "nativa" | null;
  caracteres: number;
  qualidade: number | null;
  temImagem: boolean;
  largura: number | null;
  altura: number | null;
  rotacao: number | null;
  folha: string | null;
  documentoTribunal: string | null;
  texto: string;
  hashTexto: string | null;
  erro: string | null;
};

let operacoesDeImagem: Set<number> | null = null;

async function codigosDeImagem() {
  if (operacoesDeImagem) return operacoesDeImagem;
  const { OPS } = await getResolvedPDFJS();
  operacoesDeImagem = new Set(
    [
      OPS.paintImageXObject,
      OPS.paintInlineImageXObject,
      OPS.paintInlineImageXObjectGroup,
      OPS.paintImageXObjectRepeat,
      OPS.paintImageMaskXObject,
      OPS.paintImageMaskXObjectGroup,
      OPS.paintImageMaskXObjectRepeat,
    ].filter((n): n is number => typeof n === "number"),
  );
  return operacoesDeImagem;
}

const nomeDoErro = (e: unknown) => (e && typeof e === "object" && "name" in e ? String((e as { name: unknown }).name) : "");

/** Abre o PDF. Senha e arquivo inválido viram erros com mensagem para o usuário. */
export async function abrirPdf(bytes: Uint8Array) {
  let documento: DocumentoPdf;
  try {
    // Cópia: o pdf.js pode transferir (e esvaziar) o buffer recebido.
    documento = await getDocumentProxy(bytes.slice());
  } catch (e) {
    const nome = nomeDoErro(e);
    if (nome === "PasswordException") throw new PdfProtegidoError();
    if (nome === "InvalidPDFException" || nome === "FormatError") throw new PdfInvalidoError();
    throw e;
  }

  let metadados: { titulo?: string; autor?: string; produtor?: string; criadoEm?: string } = {};
  try {
    const { info } = await getMeta(documento, { parseDates: false });
    const texto = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim().slice(0, 300) : undefined);
    metadados = { titulo: texto(info.Title), autor: texto(info.Author), produtor: texto(info.Producer), criadoEm: texto(info.CreationDate) };
  } catch {
    // metadados são acessórios
  }
  return { documento, paginas: documento.numPages, metadados };
}

/** Libera a memória do documento aberto. */
export async function fecharPdf(documento: DocumentoPdf) {
  await documento.loadingTask.destroy();
}

/** Lê uma página. Falha numa página não derruba o arquivo: ela fica com estado "falha". */
export async function lerPagina(documento: DocumentoPdf, numero: number): Promise<LeituraPagina> {
  const base = { numero, rota: null, caracteres: 0, qualidade: null, temImagem: false, largura: null, altura: null, rotacao: null };
  let pagina: Awaited<ReturnType<DocumentoPdf["getPage"]>> | null = null;
  try {
    pagina = await documento.getPage(numero);
    const { width, height } = pagina.getViewport({ scale: 1 });

    const conteudo = await pagina.getTextContent();
    let bruto = "";
    for (const item of conteudo.items) {
      if ("str" in item) bruto += item.str + (item.hasEOL ? "\n" : "");
    }
    const texto = normalizarTexto(bruto);

    const imagens = await codigosDeImagem();
    const { fnArray } = await pagina.getOperatorList();
    const temImagem = fnArray.some((op) => imagens.has(op));

    const { estado, qualidade } = classificarPagina({ texto, temImagem });
    const { folha, documentoTribunal } = detectarCarimbos(texto);
    return {
      numero,
      estado,
      rota: estado === "legivel" || estado === "suspeita" ? "nativa" : null,
      caracteres: texto.length,
      qualidade,
      temImagem,
      largura: Math.round(width),
      altura: Math.round(height),
      rotacao: pagina.rotate ?? 0,
      folha,
      documentoTribunal,
      texto,
      hashTexto: estado === "legivel" ? hashDoTexto(texto) : null,
      erro: null,
    };
  } catch (e) {
    return {
      ...base,
      estado: "falha",
      folha: null,
      documentoTribunal: null,
      texto: "",
      hashTexto: null,
      erro: (e instanceof Error ? e.message : String(e)).slice(0, 300),
    };
  } finally {
    pagina?.cleanup();
  }
}
