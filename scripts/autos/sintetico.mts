/**
 * Gera autos sintéticos em PDF (Causídico 2.0 · Etapa 1). Tudo é inventado.
 *
 *   npm run autos:sintetico                                  caso da cobrança (4 volumes, ~40 páginas)
 *   npm run autos:sintetico -- --escala 10                   o mesmo caso com 10× mais páginas comuns
 *   npm run autos:sintetico -- --paginas 14000               autos grandes (25% digitalizadas, volumes de 1.000)
 *   npm run autos:sintetico -- --saida C:\caminho\da\pasta    pasta de saída (padrão: autos-sinteticos/ no diretório temporário)
 *
 * Envie os PDFs em Painel → Autos do processo.
 */
import { mkdir, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { contagemEsperada, gerarAutosGrandes, gerarCasoSintetico } from "./gerador";

const args = process.argv.slice(2);
const opcao = (nome: string) => {
  const i = args.indexOf(`--${nome}`);
  return i >= 0 ? args[i + 1] : undefined;
};

const saida = path.resolve(opcao("saida") ?? path.join(os.tmpdir(), "autos-sinteticos"));
const paginas = Number(opcao("paginas") ?? 0);
const escala = Math.max(1, Number(opcao("escala") ?? 1) || 1);

await mkdir(saida, { recursive: true });
const inicio = Date.now();
const arquivos = paginas > 0 ? await gerarAutosGrandes(paginas) : await gerarCasoSintetico(escala);
for (const a of arquivos) await writeFile(path.join(saida, a.nome), a.bytes);

console.log(`${arquivos.length} PDF(s) em ${saida} (${((Date.now() - inicio) / 1000).toFixed(1)} s):`);
for (const a of arquivos) console.log(`  ${a.nome.padEnd(44)} ${(a.bytes.length / 1024).toFixed(0).padStart(7)} KB  ${a.evento}`);
if (!paginas) {
  const c = contagemEsperada(escala);
  console.log(`Páginas por tipo (com o volume retificado): ${c.nativa} nativas, ${c.digitalizada} escaneadas com texto, ${c.foto} foto(s) sem texto, ${c.branca} em branco, ${c.ilegivel} com texto ilegível.`);
}
