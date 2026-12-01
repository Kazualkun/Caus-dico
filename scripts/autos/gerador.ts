import { crc32, deflateSync } from "node:zlib";
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFImage } from "pdf-lib";

/*
 * Caso sintético de autos para a Etapa 1 do Causídico 2.0 (compilação). Tudo é
 * inventado: nomes, números e fatos não correspondem a pessoas ou processos reais.
 *
 * Reproduz o exemplo contínuo do estudo técnico (cobrança por manutenção
 * contratual): recibo de R$ 60 mil com lote R-17, depoimento do gestor (fls. 14),
 * manifestação que o cita e liga o valor à planilha (fls. 30) e sentença que adota
 * a manifestação (fls. 36): as "quatro páginas distantes" da p. 63. Cada volume
 * mistura páginas que o compilador precisa distinguir:
 *
 *   - texto nativo com carimbo de folha do e-SAJ ("fls. N");
 *   - página digitalizada com texto de verdade na imagem e o carimbo como único
 *     texto nativo (aguarda OCR; o OCR a torna legível);
 *   - foto sem texto (o OCR não acha nada: sem conteúdo);
 *   - página em branco com o carimbo (sem conteúdo);
 *   - texto nativo com caracteres improváveis (em revisão; o OCR não melhora);
 *   - um volume "retificado", quase igual a outro (possível duplicata de versão).
 *
 * Usado pelo teste de ponta a ponta (tests/e2e/autos.spec.ts) e pela linha de
 * comando (npm run autos:sintetico e autos:medir), que também gera autos grandes
 * para medir a leitura (ex.: 14.000 páginas, 25% digitalizadas).
 */

export type ArquivoSintetico = { nome: string; evento: string; bytes: Uint8Array };
export type TipoPagina = "nativa" | "digitalizada" | "foto" | "branca" | "ilegivel";
export type PaginaSintetica = { tipo: TipoPagina; linhas: string[] };

const LARGURA = 595; // A4 em pontos
const ALTURA = 842;

/** Codifica pixels em tons de cinza como PNG (sem dependências). */
function png(w: number, h: number, pixel: (x: number, y: number) => number) {
  const linhas = Buffer.alloc((w + 1) * h);
  for (let y = 0; y < h; y++) {
    linhas[y * (w + 1)] = 0; // filtro "nenhum"
    for (let x = 0; x < w; x++) linhas[y * (w + 1) + 1 + x] = Math.max(0, Math.min(255, Math.round(pixel(x, y))));
  }
  const pedaco = (tipo: string, dados: Buffer) => {
    const t = Buffer.from(tipo, "latin1");
    const tamanho = Buffer.alloc(4);
    tamanho.writeUInt32BE(dados.length);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([t, dados])) >>> 0);
    return Buffer.concat([tamanho, t, dados, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bits por amostra
  ihdr[9] = 0; // tons de cinza
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pedaco("IHDR", ihdr),
    pedaco("IDAT", deflateSync(linhas)),
    pedaco("IEND", Buffer.alloc(0)),
  ]);
}

/** "Foto" sem texto: manchas suaves, sem nada que pareça letra. */
function pngFoto(semente: number) {
  return png(300, 420, (x, y) => 150 + 60 * Math.sin((x + semente * 7) / 37) * Math.cos((y - semente * 3) / 53));
}

/**
 * Página escaneada com texto de verdade: desenhada no canvas (o mesmo pacote que
 * renderiza as páginas para o OCR) a 150 dpi, levemente torta, com pontos de sujeira.
 * Usa as fontes do sistema; sem elas, a imagem sai sem texto.
 */
async function pngEscaneado(linhas: string[], semente: number) {
  const { createCanvas } = await import("@napi-rs/canvas");
  const w = 1240;
  const h = 1754;
  const canvas = createCanvas(w, h);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#f3f1ea";
  ctx.fillRect(0, 0, w, h);
  ctx.save();
  ctx.translate(w / 2, h / 2);
  ctx.rotate(((semente % 3) - 1) * 0.004);
  ctx.translate(-w / 2, -h / 2);
  ctx.fillStyle = "#1e1e1e";
  ctx.font = "34px Arial, Helvetica, sans-serif";
  let y = 260;
  for (const linha of linhas) {
    ctx.fillText(linha, 150, y);
    y += 58;
  }
  ctx.restore();
  // Sujeira de digitalização, determinística.
  ctx.fillStyle = "#8a877f";
  for (let i = 0; i < 160; i++) {
    const x = (i * 7919 + semente * 104729) % w;
    const yy = (i * 104723 + semente * 7907) % h;
    ctx.fillRect(x, yy, 1 + (i % 2), 1 + ((i >> 1) % 2));
  }
  return canvas.toBuffer("image/png");
}

/** Quebra o texto em linhas que cabem na largura útil da página. */
function quebrar(texto: string, fonte: PDFFont, tamanho: number, largura: number) {
  const linhas: string[] = [];
  for (const paragrafo of texto.split("\n")) {
    let atual = "";
    for (const palavra of paragrafo.split(" ")) {
      const tentativa = atual ? `${atual} ${palavra}` : palavra;
      if (fonte.widthOfTextAtSize(tentativa, tamanho) > largura && atual) {
        linhas.push(atual);
        atual = palavra;
      } else atual = tentativa;
    }
    linhas.push(atual);
  }
  return linhas;
}

async function montarPdf(titulo: string, paginas: PaginaSintetica[], primeiraFolha: number) {
  const pdf = await PDFDocument.create();
  pdf.setTitle(titulo);
  pdf.setProducer("Causídico · caso sintético");
  pdf.setCreator("scripts/autos/gerador.ts");
  const fonte = await pdf.embedFont(StandardFonts.Helvetica);
  // A mesma imagem entra uma vez só no PDF, mesmo que se repita em várias páginas.
  const imagens = new Map<string, PDFImage>();

  for (const [i, p] of paginas.entries()) {
    const pagina = pdf.addPage([LARGURA, ALTURA]);
    const folha = primeiraFolha + i;
    if (p.tipo === "digitalizada" || p.tipo === "foto") {
      const chave = `${p.tipo}:${p.linhas.join("\n")}`;
      if (!imagens.has(chave)) {
        const semente = imagens.size + 1;
        imagens.set(chave, await pdf.embedPng(p.tipo === "foto" ? pngFoto(semente) : await pngEscaneado(p.linhas, semente)));
      }
      pagina.drawImage(imagens.get(chave)!, { x: 0, y: 0, width: LARGURA, height: ALTURA });
    } else if (p.tipo === "nativa" || p.tipo === "ilegivel") {
      let y = ALTURA - 90;
      for (const linha of p.linhas.flatMap((l) => quebrar(l, fonte, 11, LARGURA - 140))) {
        if (y < 60) break;
        pagina.drawText(linha, { x: 70, y, size: 11, font: fonte, color: rgb(0.1, 0.1, 0.1) });
        y -= 16;
      }
    }
    // Carimbo de folha do e-SAJ, no canto superior direito, em todas as páginas.
    pagina.drawText(`fls. ${folha}`, { x: LARGURA - 90, y: ALTURA - 40, size: 9, font: fonte, color: rgb(0.3, 0.3, 0.3) });
  }
  return pdf.save({ useObjectStreams: true });
}

const nativa = (...linhas: string[]): PaginaSintetica => ({ tipo: "nativa", linhas });
const escaneada = (...linhas: string[]): PaginaSintetica => ({ tipo: "digitalizada", linhas });
const FOTO: PaginaSintetica = { tipo: "foto", linhas: [] };
const BRANCA: PaginaSintetica = { tipo: "branca", linhas: [] };
/** Texto nativo com símbolos no lugar das letras, como sai de uma fonte sem mapa de caracteres. */
const ILEGIVEL: PaginaSintetica = {
  tipo: "ilegivel",
  linhas: ["¤¦©¬ ®¯±² ³¶·¸ ¹¼½¾ ×÷¤¦ ©¬®¯ ±²³¶ ·¸¹¼ ½¾×÷ ¤¦©¬ ®¯±² ³¶·¸ ¹¼½¾ ×÷¤¦ ©¬®¯ ±²³¶ ·¸¹¼ Rec ¤¦©¬®¯ ±²³¶ ·¸¹¼½¾ ×÷¤¦©¬ ®¯±²³¶"],
};

/** Documentos escaneados do caso (o texto que o OCR precisa achar). */
export const ESCANEADOS = {
  procuracao: [
    "PROCURAÇÃO AD JUDICIA",
    "Outorgante: Construtora Alfa Ltda.",
    "Outorgada: advogada inscrita na OAB/SP sob nº 123.456",
    "Poderes: foro em geral, para propor ação de cobrança",
    "Campinas, 10 de fevereiro de 2026.",
  ],
  certidao: [
    "CERTIDÃO DE PUBLICAÇÃO",
    "Certifico que a decisão de fls. 25 foi",
    "disponibilizada no Diário de Justiça Eletrônico",
    "em 13/08/2026, considerando-se publicada",
    "no primeiro dia útil seguinte.",
    "Campinas, 14/08/2026. O escrevente.",
  ],
  planilha: [
    "PLANILHA DE ABATIMENTOS",
    "Rubrica 4.2 - Crédito lançado",
    "Lote R-17 - R$ 60.000,00",
    "Fatura 2026/031 - R$ 126.000,00",
    "Saldo apurado: R$ 126.000,00",
  ],
  ata: [
    "ATA DE VISTORIA DA ETAPA 3",
    "Ressalvas: infiltração no subsolo e",
    "acabamento pendente na fachada norte.",
    "O aceite fica condicionado às correções.",
    "Campinas, 05/03/2026.",
  ],
};

/** Página comum dos autos: texto distinto em cada uma, para o conteúdo não se repetir. */
function paginaComum(n: number, volume: string) {
  return nativa(
    `${volume} · documento ${n}`,
    `Trata-se de documento juntado aos autos da ação de cobrança movida por Construtora Alfa Ltda. em face do Condomínio Edifício Beta, referente aos serviços de manutenção contratual. Registro de controle número ${n * 7 + 13}.`,
    `As partes discutem a exigibilidade do saldo, a data do aceite dos serviços e a imputação dos pagamentos. Este documento, de número de ordem ${n}, não trata do recibo de transferência nem da rubrica de abatimento.`,
  );
}

/**
 * Os volumes do caso. `escala` multiplica as páginas comuns (para medir autos
 * grandes); com 1, são cerca de 40 páginas no total.
 */
export function volumesDoCaso(escala = 1): { nome: string; evento: string; paginas: PaginaSintetica[] }[] {
  const comuns = (de: number, quantas: number, volume: string) => Array.from({ length: quantas * escala }, (_, i) => paginaComum(de + i, volume));

  const volume1: PaginaSintetica[] = [
    nativa(
      "EXCELENTÍSSIMO SENHOR DOUTOR JUIZ DE DIREITO DA 3ª VARA CÍVEL DA COMARCA DE CAMPINAS",
      "CONSTRUTORA ALFA LTDA. vem propor AÇÃO DE COBRANÇA em face do CONDOMÍNIO EDIFÍCIO BETA, pelos fatos e fundamentos a seguir.",
      "A autora prestou serviços de manutenção contratual e atribui o valor de R$ 186.000,00 a serviços aceitos em 05/03, conforme o contrato e o aditivo juntados.",
    ),
    nativa(
      "CONTRATO DE PRESTAÇÃO DE SERVIÇOS DE MANUTENÇÃO",
      "Cláusula 7ª – Do aceite. O pagamento de cada etapa fica condicionado ao aceite formal do CONTRATANTE, por escrito, em até 10 dias da entrega.",
      "Cláusula 8ª – Do pagamento. Os pagamentos serão feitos por transferência bancária, com indicação do lote e da fatura correspondente.",
    ),
    ...comuns(1, 8, "Volume 1"),
    escaneada(...ESCANEADOS.procuracao),
    FOTO,
    BRANCA,
  ];

  const volume2: PaginaSintetica[] = [
    nativa(
      "TERMO DE AUDIÊNCIA DE INSTRUÇÃO – DEPOIMENTO DA TESTEMUNHA",
      "O gestor do condomínio, ouvido como testemunha, afirmou que o aceite foi anterior à transferência e que o pagamento se referia a outro contrato.",
    ),
    ...comuns(20, 6, "Volume 2"),
    nativa(
      "COMPROVANTE DE TRANSFERÊNCIA BANCÁRIA",
      "Banco Gama S.A. – Agência 0001 – Conta corrente 12345-6",
      "Valor: R$ 60.000,00 · Lote R-17 · Data da operação: 18/03",
      "Favorecido: Construtora Alfa Ltda. · Identificador da operação: TRF-2026-0318-R17",
    ),
    ILEGIVEL,
    escaneada(...ESCANEADOS.certidao),
    escaneada(...ESCANEADOS.planilha),
    escaneada(...ESCANEADOS.ata),
    ...comuns(40, 4, "Volume 2"),
  ];

  const volume3: PaginaSintetica[] = [
    nativa(
      "MANIFESTAÇÃO DO RÉU SOBRE AS PROVAS",
      "O réu cita o relato do gestor ouvido em audiência (fls. 14) e vincula a dedução de R$ 60.000,00 a uma rubrica alternativa da planilha de abatimentos (lote R-17).",
    ),
    ...comuns(60, 5, "Volume 3"),
    nativa(
      "SENTENÇA",
      "Vistos. Acolho a manifestação do réu de fls. 30 quanto à rubrica de abatimento. O comprovante demonstra movimentação bancária; a imputação à obrigação e a data do aceite dependem de conciliação.",
      "Julgo parcialmente procedente o pedido. Publique-se. Intimem-se.",
    ),
    BRANCA,
  ];

  // Retificação do volume 2: igual, exceto a última página comum, que ganhou uma ressalva.
  const volume2Retificado = volume2.map((p) => ({ ...p, linhas: [...p.linhas] }));
  volume2Retificado[volume2Retificado.length - 1] = nativa(
    "Volume 2 · documento retificado",
    "Certidão retificadora: o registro anterior desta folha correspondia apenas a um teste de envio; a juntada válida é a presente.",
  );

  return [
    { nome: "volume-01-inicial-e-contrato.pdf", evento: "Evento 1 · Petição inicial e documentos", paginas: volume1 },
    { nome: "volume-02-instrucao-e-comprovantes.pdf", evento: "Evento 41 · Audiência e comprovantes", paginas: volume2 },
    { nome: "volume-03-manifestacao-e-sentenca.pdf", evento: "Evento 48 · Manifestação e sentença", paginas: volume3 },
    { nome: "volume-02-retificado.pdf", evento: "Evento 52 · Volume 2 retificado", paginas: volume2Retificado },
  ];
}

/** Gera os PDFs do caso, com a numeração de folhas contínua entre os volumes (o retificado repete a do volume 2). */
export async function gerarCasoSintetico(escala = 1): Promise<ArquivoSintetico[]> {
  const volumes = volumesDoCaso(escala);
  const arquivos: ArquivoSintetico[] = [];
  let folha = 1;
  const folhaDoVolume2 = 1 + volumes[0].paginas.length;
  for (const v of volumes) {
    const primeira = v.nome.includes("retificado") ? folhaDoVolume2 : folha;
    arquivos.push({ nome: v.nome, evento: v.evento, bytes: await montarPdf(v.evento, v.paginas, primeira) });
    if (!v.nome.includes("retificado")) folha += v.paginas.length;
  }
  return arquivos;
}

/** Contagem esperada por tipo de página, para conferir a classificação do compilador. */
export function contagemEsperada(escala = 1) {
  const contagem: Record<TipoPagina, number> = { nativa: 0, digitalizada: 0, foto: 0, branca: 0, ilegivel: 0 };
  for (const v of volumesDoCaso(escala)) for (const p of v.paginas) contagem[p.tipo]++;
  return contagem;
}

/**
 * Autos grandes para medir a leitura: `total` páginas em volumes de até `porVolume`,
 * com a fração `digitalizadas` de páginas escaneadas com texto (o estudo usa 14.000
 * e 25%). As páginas escaneadas alternam entre os quatro documentos do caso.
 */
export async function gerarAutosGrandes(
  total: number,
  { porVolume = 1000, digitalizadas = 0.25, relacoes = false } = {},
): Promise<ArquivoSintetico[]> {
  const modelos = Object.values(ESCANEADOS);
  const arquivos: ArquivoSintetico[] = [];
  let folha = 1;
  const passo = Math.round(1 / digitalizadas);
  for (let v = 1; folha <= total; v++) {
    const quantas = Math.min(porVolume, total - folha + 1);
    const paginas: PaginaSintetica[] = Array.from({ length: quantas }, (_, i) => {
      const n = folha + i;
      // Distribuição determinística: com 25%, 1 a cada 4 páginas é escaneada.
      if (n % passo === 0) return escaneada(...modelos[(n / passo) % modelos.length]);
      const pagina = paginaComum(n, `Volume ${v}`);
      // Com `relacoes`, cada página cita uma folha anterior e um lote compartilhado por poucas páginas,
      // para medir a busca por relações em escala.
      if (relacoes && n > 1) pagina.linhas.push(`Conforme fls. ${1 + ((n * 7919) % (n - 1))}, ver o lote L-${Math.floor(n / 5)}.`);
      return pagina;
    });
    const nome = `autos-grandes-volume-${String(v).padStart(3, "0")}.pdf`;
    arquivos.push({ nome, evento: `Volume ${v}`, bytes: await montarPdf(`Volume ${v}`, paginas, folha) });
    folha += quantas;
  }
  return arquivos;
}
