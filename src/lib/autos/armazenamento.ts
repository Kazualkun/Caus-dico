import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, readdir, readFile, rename, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";

/*
 * Armazenamento dos originais dos autos (Causídico 2.0 · M01). Cada arquivo é
 * guardado pelo SHA-256 do conteúdo, numa pasta por usuário e processo:
 *
 *   <raiz>/autos/<usuário>/<processo>/<sha256>.pdf
 *
 * O original nunca é alterado: leituras, OCR e índices são derivados com versão
 * própria no banco. A raiz é CAUSIDICO_OBJETOS ou, por padrão, a pasta de dados
 * local (%LOCALAPPDATA%/causidico/objetos), fora do OneDrive e do repositório.
 *
 * Esta implementação usa o disco local (servidor próprio). Num ambiente sem disco
 * persistente, troque estas funções por um armazenamento de objetos privado
 * (S3 compatível) mantendo as mesmas chaves.
 */

export const RAIZ_OBJETOS =
  process.env.CAUSIDICO_OBJETOS ??
  path.join(
    process.env.CAUSIDICO_DADOS ?? path.join(process.env.LOCALAPPDATA ?? path.join(os.homedir(), ".local", "share"), "causidico"),
    "objetos",
  );

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SHA256 = /^[0-9a-f]{64}$/;
const CHAVE = /^autos\/[0-9a-f-]{36}\/[0-9a-f-]{36}\/[0-9a-f]{64}\.pdf$/;

/** Arquivo maior que o limite do envio. */
export class ArquivoGrandeDemaisError extends Error {}

export function chaveDoOriginal(userId: string, processoId: string, sha256: string) {
  if (!UUID.test(userId) || !UUID.test(processoId) || !SHA256.test(sha256)) throw new Error("Chave de objeto inválida.");
  return `autos/${userId}/${processoId}/${sha256}.pdf`;
}

/** Só chaves no formato esperado viram caminho: nada de "..", barras invertidas ou caminhos absolutos. */
function caminhoDaChave(chave: string) {
  if (!CHAVE.test(chave)) throw new Error("Chave de objeto inválida.");
  return path.join(RAIZ_OBJETOS, ...chave.split("/"));
}

function pastaDe(...partes: string[]) {
  for (const p of partes) if (!UUID.test(p)) throw new Error("Identificador inválido.");
  return path.join(RAIZ_OBJETOS, "autos", ...partes);
}

export type Recebido = { temporario: string; sha256: string; tamanho: number; inicio: Buffer };

/**
 * Grava o corpo do envio num arquivo temporário calculando o SHA-256 ao mesmo
 * tempo, sem carregar o arquivo inteiro na memória. Passou do limite, para e apaga.
 */
export async function receberEmTemporario(corpo: ReadableStream<Uint8Array>, limiteBytes: number): Promise<Recebido> {
  const pasta = path.join(RAIZ_OBJETOS, "tmp");
  await mkdir(pasta, { recursive: true });
  const temporario = path.join(pasta, `${randomUUID()}.part`);
  const hash = createHash("sha256");
  const saida = createWriteStream(temporario, { flags: "wx" });
  let tamanho = 0;
  const partesIniciais: Buffer[] = [];
  let bytesIniciais = 0;

  try {
    for await (const parte of Readable.fromWeb(corpo as never) as AsyncIterable<Buffer>) {
      tamanho += parte.length;
      if (tamanho > limiteBytes) throw new ArquivoGrandeDemaisError();
      hash.update(parte);
      if (bytesIniciais < 1024) {
        partesIniciais.push(parte.subarray(0, 1024 - bytesIniciais));
        bytesIniciais += Math.min(parte.length, 1024 - bytesIniciais);
      }
      if (!saida.write(parte)) await new Promise<void>((ok) => saida.once("drain", ok));
    }
    await new Promise<void>((ok, falha) => saida.end((e?: Error | null) => (e ? falha(e) : ok())));
  } catch (e) {
    saida.destroy();
    await rm(temporario, { force: true });
    throw e;
  }
  return { temporario, sha256: hash.digest("hex"), tamanho, inicio: Buffer.concat(partesIniciais) };
}

/** Move o temporário para a chave definitiva. Se o conteúdo já está lá (mesmo hash), só apaga o temporário. */
export async function consolidar(temporario: string, chave: string) {
  const destino = caminhoDaChave(chave);
  await mkdir(path.dirname(destino), { recursive: true });
  if (await existe(destino)) {
    await rm(temporario, { force: true });
    return;
  }
  await rename(temporario, destino);
}

export async function descartarTemporario(temporario: string) {
  await rm(temporario, { force: true });
}

async function existe(caminho: string) {
  try {
    await stat(caminho);
    return true;
  } catch {
    return false;
  }
}

/**
 * Lê o original inteiro e confere o SHA-256: um arquivo trocado ou corrompido no
 * disco não chega ao leitor.
 */
export async function lerOriginal(chave: string, sha256Esperado: string): Promise<Uint8Array> {
  const bytes = await readFile(caminhoDaChave(chave));
  const sha = createHash("sha256").update(bytes).digest("hex");
  if (sha !== sha256Esperado) throw new Error("O original no armazenamento não confere com o hash registrado.");
  return new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

/** Stream do original para download, sem carregar na memória. */
export async function abrirOriginal(chave: string): Promise<{ corpo: ReadableStream<Uint8Array>; tamanho: number } | null> {
  const caminho = caminhoDaChave(chave);
  try {
    const { size } = await stat(caminho);
    return { corpo: Readable.toWeb(createReadStream(caminho)) as ReadableStream<Uint8Array>, tamanho: size };
  } catch {
    return null;
  }
}

/** Apaga os originais de um processo (exclusão do dossiê ou do processo). */
export async function removerOriginaisDoProcesso(userId: string, processoId: string) {
  await rm(pastaDe(userId, processoId), { recursive: true, force: true });
}

/** Apaga os originais de uma conta (exclusão da conta). */
export async function removerOriginaisDoUsuario(userId: string) {
  await rm(pastaDe(userId), { recursive: true, force: true });
}

/**
 * Lista as pastas de processo no armazenamento, para a rotina diária conferir se
 * cada uma ainda tem dono no banco (contas e processos apagados por cascata).
 */
export async function pastasDeProcesso(): Promise<{ userId: string; processoId: string }[]> {
  const raiz = path.join(RAIZ_OBJETOS, "autos");
  const usuarios = await readdir(raiz).catch(() => [] as string[]);
  const pastas: { userId: string; processoId: string }[] = [];
  for (const userId of usuarios.filter((u) => UUID.test(u))) {
    const processos = await readdir(path.join(raiz, userId)).catch(() => [] as string[]);
    for (const processoId of processos.filter((p) => UUID.test(p))) pastas.push({ userId, processoId });
  }
  return pastas;
}

/** Originais de uma pasta de processo: sha256 e última modificação de cada um. */
export async function originaisDaPasta(userId: string, processoId: string): Promise<{ sha256: string; modificadoEm: number }[]> {
  const pasta = pastaDe(userId, processoId);
  const nomes = await readdir(pasta).catch(() => [] as string[]);
  const originais = [];
  for (const nome of nomes.filter((n) => /^[0-9a-f]{64}\.pdf$/.test(n))) {
    const info = await stat(path.join(pasta, nome)).catch(() => null);
    if (info) originais.push({ sha256: nome.slice(0, 64), modificadoEm: info.mtimeMs });
  }
  return originais;
}

export async function removerOriginal(chave: string) {
  await rm(caminhoDaChave(chave), { force: true });
}

/** Temporários esquecidos por envios interrompidos (mais de um dia). */
export async function limparTemporarios() {
  const pasta = path.join(RAIZ_OBJETOS, "tmp");
  const nomes = await readdir(pasta).catch(() => [] as string[]);
  let removidos = 0;
  for (const nome of nomes.filter((n) => n.endsWith(".part"))) {
    const caminho = path.join(pasta, nome);
    const { mtimeMs } = await stat(caminho).catch(() => ({ mtimeMs: Date.now() }));
    if (Date.now() - mtimeMs > 24 * 60 * 60 * 1000) {
      await rm(caminho, { force: true });
      removidos++;
    }
  }
  return removidos;
}
