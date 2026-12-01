import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { autosArquivos } from "@/db/schema";
import { assinanteDaApi, respostaDeErro } from "@/lib/autos/acesso";
import { abrirOriginal } from "@/lib/autos/armazenamento";

/*
 * O original exatamente como foi recebido, para abrir na página da âncora
 * (o link leva "#page=N", que o visualizador de PDF do navegador entende).
 * Só o dono encontra o arquivo.
 */
export async function GET(request: Request, ctx: RouteContext<"/api/autos/arquivos/[id]/original">) {
  const viewer = await assinanteDaApi(request, { escrita: false });
  if (viewer instanceof Response) return viewer;

  const { id } = await ctx.params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return respostaDeErro(404, "arquivo não encontrado");
  const [arquivo] = await db
    .select({ chaveObjeto: autosArquivos.chaveObjeto, nome: autosArquivos.nome, sha256: autosArquivos.sha256 })
    .from(autosArquivos)
    .where(and(eq(autosArquivos.id, id), eq(autosArquivos.userId, viewer.id)))
    .limit(1);
  if (!arquivo) return respostaDeErro(404, "arquivo não encontrado");

  const original = await abrirOriginal(arquivo.chaveObjeto);
  if (!original) return respostaDeErro(410, "O original não está mais no armazenamento.");

  const nomeAscii = arquivo.nome.replace(/[^A-Za-z0-9 ._()-]/g, "_");
  return new Response(original.corpo, {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Length": String(original.tamanho),
      "Content-Disposition": `inline; filename="${nomeAscii}"; filename*=UTF-8''${encodeURIComponent(arquivo.nome)}`,
      "Cache-Control": "private, no-store",
      "X-Content-SHA256": arquivo.sha256,
    },
  });
}
