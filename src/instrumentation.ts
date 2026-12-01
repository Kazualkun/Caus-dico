/**
 * Roda uma vez quando o servidor sobe: liga, neste processo, a fila de IA
 * (src/lib/ai/fila.ts) e a fila de leitura dos autos (src/lib/autos/fila.ts).
 * Só no runtime Node; IA_FILA=false e AUTOS_FILA=false desligam cada uma.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { iniciarFila } = await import("@/lib/ai/fila");
  iniciarFila();
  const { iniciarFilaAutos } = await import("@/lib/autos/fila");
  iniciarFilaAutos();
}
