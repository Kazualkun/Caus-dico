import "server-only";
import { getViewer, hasActiveAccess, temPapel, type Viewer } from "@/lib/auth";
import { autosHabilitado } from "./habilitado";

/*
 * Acesso às rotas de /api/autos. Elas ficam fora do proxy (o proxy cortaria o
 * corpo dos envios em 10 MB), então conferem tudo aqui: módulo ligado, sessão,
 * assinatura e, nos envios, a origem da requisição. As Server Actions têm essa
 * proteção contra CSRF do próprio Next; uma rota comum não tem.
 */

const resposta = (status: number, error: string) => Response.json({ error }, { status, headers: { "Cache-Control": "no-store" } });

function mesmaOrigem(request: Request) {
  const site = request.headers.get("sec-fetch-site");
  if (site) return site === "same-origin";
  // Navegador sem Sec-Fetch-Site: compara o Origin com o próprio endereço.
  const origem = request.headers.get("origin");
  if (!origem) return false;
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  try {
    return new URL(origem).host === host;
  } catch {
    return false;
  }
}

/** Devolve o assinante ou a resposta de erro pronta. */
export async function assinanteDaApi(request: Request, { escrita }: { escrita: boolean }): Promise<Viewer | Response> {
  if (!autosHabilitado()) return resposta(404, "não encontrado");
  if (escrita && !mesmaOrigem(request)) return resposta(403, "origem não permitida");
  const viewer = await getViewer();
  if (!viewer) return resposta(401, "não autenticado");
  if (!hasActiveAccess(viewer.subscription) && !temPapel(viewer, "suporte")) return resposta(403, "assinatura inativa");
  return viewer;
}

export { resposta as respostaDeErro };
