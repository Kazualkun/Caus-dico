/**
 * Mede a leitura dos autos sem banco: abre cada PDF com o mesmo leitor do servidor,
 * classifica as páginas e mostra contagens e tempos. Com --ocr, passa também as
 * páginas digitalizadas e duvidosas pelo OCR seletivo. Serve para dimensionar a
 * máquina antes de receber autos reais (CAPACIDADE.md).
 *
 *   npm run autos:medir                                caso sintético da cobrança, gerado na hora
 *   npm run autos:medir -- --ocr                       o mesmo, com OCR
 *   npm run autos:medir -- --paginas 14000             autos grandes sintéticos (25% digitalizadas)
 *   npm run autos:medir -- --paginas 14000 --ocr --amostra 100
 *                                                      OCR só em 100 páginas, para estimar o tempo do todo
 *   npm run autos:medir -- --pasta C:\caminho\pdfs      PDFs de uma pasta (só leitura, nada é gravado)
 */
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { abrirPdf, fecharPdf, lerPagina, VERSAO_LEITOR } from "@/lib/autos/leitor";
import { encerrarOcr, lerPorOcr, VERSAO_OCR } from "@/lib/autos/ocr";
import { classificarOcr, type EstadoPagina } from "@/lib/autos/classificacao";
import { gerarAutosGrandes, gerarCasoSintetico, type ArquivoSintetico } from "./gerador";

const args = process.argv.slice(2);
const opcao = (nome: string) => {
  const i = args.indexOf(`--${nome}`);
  return i >= 0 ? args[i + 1] : undefined;
};

async function arquivosDaPasta(pasta: string): Promise<ArquivoSintetico[]> {
  const nomes = (await readdir(pasta)).filter((n) => n.toLowerCase().endsWith(".pdf")).sort((a, b) => a.localeCompare(b, "pt-BR", { numeric: true }));
  return Promise.all(nomes.map(async (nome) => ({ nome, evento: nome, bytes: new Uint8Array(await readFile(path.join(pasta, nome))) })));
}

const pasta = opcao("pasta");
const paginas = Number(opcao("paginas") ?? 0);
const comOcr = args.includes("--ocr");
const amostra = Number(opcao("amostra") ?? Infinity);
const geracao = Date.now();
const arquivos = pasta ? await arquivosDaPasta(path.resolve(pasta)) : paginas > 0 ? await gerarAutosGrandes(paginas) : await gerarCasoSintetico();
if (!pasta) console.log(`Gerados ${arquivos.length} PDF(s) sintéticos em ${((Date.now() - geracao) / 1000).toFixed(1)} s.`);

const percentil = (lista: number[], p: number) => {
  if (!lista.length) return 0;
  const ordenada = [...lista].sort((a, b) => a - b);
  return ordenada[Math.min(ordenada.length - 1, Math.floor((p / 100) * ordenada.length))];
};
const vazio = (): Record<EstadoPagina, number> => ({ legivel: 0, suspeita: 0, aguarda_ocr: 0, vazia: 0, falha: 0 });
const resumo = (r: Record<EstadoPagina, number>) =>
  Object.entries(r)
    .filter(([, v]) => v)
    .map(([k, v]) => `${k} ${v}`)
    .join(" · ");

const nativo = vazio();
const final = vazio();
const tempos: number[] = [];
const temposOcr: number[] = [];
let segundas = 0;
let divergentes = 0;
let ocrRestante = amostra;
let folhas = 0;
const inicio = Date.now();
const memoriaInicial = process.memoryUsage().rss;
let picoMemoria = memoriaInicial;

for (const a of arquivos) {
  const t0 = Date.now();
  const { documento, paginas: n } = await abrirPdf(a.bytes);
  const porArquivo = vazio();
  try {
    for (let i = 1; i <= n; i++) {
      const t = performance.now();
      const p = await lerPagina(documento, i);
      tempos.push(performance.now() - t);
      nativo[p.estado]++;
      if (p.folha) folhas++;
      let estado = p.estado;
      if (comOcr && ocrRestante > 0 && (p.estado === "aguarda_ocr" || p.estado === "suspeita")) {
        ocrRestante--;
        const o = await lerPorOcr(documento, i);
        temposOcr.push(o.duracaoMs);
        if (o.segunda) segundas++;
        if (o.divergencias) divergentes++;
        const classe = classificarOcr({ texto: o.texto, confianca: o.confianca, divergente: Boolean(o.divergencias) });
        // A mesma regra do servidor: na digitalizada vale o OCR; na duvidosa, só se sair legível.
        if (p.estado === "aguarda_ocr" || classe.estado === "legivel") estado = classe.estado;
      }
      porArquivo[estado]++;
      final[estado]++;
      if (i % 100 === 0) picoMemoria = Math.max(picoMemoria, process.memoryUsage().rss);
    }
  } finally {
    await fecharPdf(documento);
  }
  picoMemoria = Math.max(picoMemoria, process.memoryUsage().rss);
  console.log(`${a.nome.padEnd(44)} ${String(n).padStart(6)} pág. ${((Date.now() - t0) / 1000).toFixed(1).padStart(7)} s  ${resumo(porArquivo)}`);
}
await encerrarOcr();

const segundos = (Date.now() - inicio) / 1000;
const lidas = tempos.length;
console.log(`\nLeitor ${VERSAO_LEITOR}: ${lidas} páginas; mediana ${percentil(tempos, 50).toFixed(1)} ms e p95 ${percentil(tempos, 95).toFixed(1)} ms por página.`);
console.log(`Estados na leitura nativa: ${resumo(nativo)}. Carimbo de folha reconhecido em ${folhas} página(s).`);
if (comOcr) {
  const ms = (v: number) => `${(v / 1000).toFixed(1)} s`;
  console.log(
    `OCR ${VERSAO_OCR}: ${temposOcr.length} página(s); mediana ${ms(percentil(temposOcr, 50))}, p95 ${ms(percentil(temposOcr, 95))} e máxima ${ms(percentil(temposOcr, 100))} por página; ` +
      `segunda leitura em ${segundas}, campos críticos divergentes em ${divergentes}.`,
  );
  if (Number.isFinite(amostra)) console.log("Amostra: os estados finais abaixo misturam páginas com e sem OCR.");
  console.log(`Estados depois do OCR: ${resumo(final)}.`);
}
console.log(`Total: ${segundos.toFixed(1)} s num processo. Memória: ${(memoriaInicial / 1024 / 1024).toFixed(0)} MB no início, pico de ${(picoMemoria / 1024 / 1024).toFixed(0)} MB.`);
