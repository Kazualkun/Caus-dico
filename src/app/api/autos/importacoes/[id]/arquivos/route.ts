import { and, eq, max, sql } from "drizzle-orm";
import { db } from "@/db";
import { autosArquivos, autosImportacoes, autosRecebimentos } from "@/db/schema";
import { assinanteDaApi, respostaDeErro } from "@/lib/autos/acesso";
import {
  ArquivoGrandeDemaisError,
  chaveDoOriginal,
  consolidar,
  descartarTemporario,
  receberEmTemporario,
} from "@/lib/autos/armazenamento";
import { pareceSerPdf } from "@/lib/autos/classificacao";
import { acordarFilaAutos, TAMANHO_MAXIMO_AUTOS } from "@/lib/autos/fila";

/*
 * Envio de um arquivo dos autos para uma importação em recebimento. O corpo é o
 * próprio PDF (não multipart), gravado em disco enquanto o SHA-256 é calculado.
 * O nome e o evento vão em cabeçalhos (codificados com encodeURIComponent).
 *
 * Reenviar o mesmo arquivo é seguro: o conteúdo é a identidade. O mesmo PDF na
 * mesma importação devolve o mesmo recibo; noutra importação do processo vira
 * "duplicata exata", sem nova leitura.
 */

export const maxDuration = 300;

const MEGA = 1024 * 1024;
const grandeDemais = () => respostaDeErro(413, `O arquivo passa de ${TAMANHO_MAXIMO_AUTOS / MEGA} MB. Divida o volume em partes menores.`);

function cabecalho(request: Request, nome: string, limite: number) {
  const bruto = request.headers.get(nome);
  if (!bruto) return null;
  try {
    const valor = decodeURIComponent(bruto).replace(/[\u0000-\u001f\u007f]/g, " ").trim();
    return valor ? valor.slice(0, limite) : null;
  } catch {
    return null;
  }
}

export async function POST(request: Request, ctx: RouteContext<"/api/autos/importacoes/[id]/arquivos">) {
  const viewer = await assinanteDaApi(request, { escrita: true });
  if (viewer instanceof Response) return viewer;

  const { id } = await ctx.params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return respostaDeErro(404, "importação não encontrada");
  const [importacao] = await db
    .select()
    .from(autosImportacoes)
    .where(and(eq(autosImportacoes.id, id), eq(autosImportacoes.userId, viewer.id)))
    .limit(1);
  if (!importacao) return respostaDeErro(404, "importação não encontrada");
  if (importacao.status !== "recebendo") {
    return respostaDeErro(409, "Esta importação já foi concluída. Abra uma nova para enviar mais arquivos.");
  }

  if (Number(request.headers.get("content-length") ?? 0) > TAMANHO_MAXIMO_AUTOS) return grandeDemais();
  if (!request.body) return respostaDeErro(400, "Envie o arquivo no corpo da requisição.");

  const nome = cabecalho(request, "x-nome-arquivo", 200) ?? "arquivo.pdf";
  const evento = cabecalho(request, "x-evento", 200);

  let recebido;
  try {
    recebido = await receberEmTemporario(request.body, TAMANHO_MAXIMO_AUTOS);
  } catch (e) {
    if (e instanceof ArquivoGrandeDemaisError) return grandeDemais();
    console.error("[autos] falha ao receber o arquivo", e);
    return respostaDeErro(500, "O envio foi interrompido. Tente de novo: o que já chegou não se perde.");
  }

  if (recebido.tamanho === 0 || !pareceSerPdf(recebido.inicio)) {
    await descartarTemporario(recebido.temporario);
    return respostaDeErro(415, `"${nome}" não é um PDF. Envie os autos em PDF, como exportados do sistema do tribunal.`);
  }

  const chave = chaveDoOriginal(viewer.id, importacao.processoId, recebido.sha256);
  try {
    // O original vai para o lugar definitivo antes do registro: quem lê o registro sempre acha o arquivo.
    await consolidar(recebido.temporario, chave);
    const resultado = await db.transaction(async (tx) => {
      // Uma trava por processo: dois envios simultâneos do mesmo PDF não criam dois arquivos.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`autos:${importacao.processoId}`}))`);
      const [existente] = await tx
        .select({ id: autosArquivos.id })
        .from(autosArquivos)
        .where(and(eq(autosArquivos.processoId, importacao.processoId), eq(autosArquivos.sha256, recebido.sha256)))
        .limit(1);

      let arquivoId: string;
      let tipo: "novo" | "duplicata_exata";
      if (existente) {
        arquivoId = existente.id;
        const [jaNestaImportacao] = await tx
          .select({ resultado: autosRecebimentos.resultado })
          .from(autosRecebimentos)
          .where(and(eq(autosRecebimentos.importacaoId, id), eq(autosRecebimentos.arquivoId, arquivoId)))
          .limit(1);
        // Mesmo arquivo de novo na mesma importação (reenvio após falha de rede): mesmo recibo.
        if (jaNestaImportacao) return { arquivoId, resultado: jaNestaImportacao.resultado, repetido: true };
        tipo = "duplicata_exata";
      } else {
        const [{ ultima }] = await tx
          .select({ ultima: max(autosArquivos.ordem) })
          .from(autosArquivos)
          .where(eq(autosArquivos.processoId, importacao.processoId));
        const [novo] = await tx
          .insert(autosArquivos)
          .values({
            userId: viewer.id,
            processoId: importacao.processoId,
            importacaoId: id,
            sha256: recebido.sha256,
            nome,
            evento,
            ordem: (ultima ?? 0) + 1,
            tamanho: recebido.tamanho,
            chaveObjeto: chave,
          })
          .returning({ id: autosArquivos.id });
        arquivoId = novo.id;
        tipo = "novo";
      }
      await tx.insert(autosRecebimentos).values({ importacaoId: id, arquivoId, nomeEnviado: nome, evento, resultado: tipo });
      return { arquivoId, resultado: tipo, repetido: false };
    });

    if (resultado.resultado === "novo") acordarFilaAutos();
    return Response.json(
      { ...resultado, sha256: recebido.sha256, tamanho: recebido.tamanho },
      { status: resultado.repetido ? 200 : 201, headers: { "Cache-Control": "no-store" } },
    );
  } catch (e) {
    await descartarTemporario(recebido.temporario);
    console.error("[autos] falha ao registrar o arquivo", e);
    return respostaDeErro(500, "Não foi possível registrar o arquivo. Tente de novo.");
  }
}
