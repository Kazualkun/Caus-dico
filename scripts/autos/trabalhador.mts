/**
 * Processo trabalhador dos autos: executa a fila de leitura e o OCR seletivo fora
 * do servidor web. Renderizar páginas e rodar o OCR ocupa a CPU por segundos a cada
 * página; num processo separado, o site continua respondendo enquanto os autos são
 * lidos.
 *
 *   npm run autos:trabalhar
 *
 * No servidor web, defina AUTOS_FILA=false para ele só receber os envios. Os dois
 * processos usam o mesmo banco (DATABASE_URL) e a mesma pasta dos originais
 * (CAUSIDICO_OBJETOS). Dá para rodar mais de um trabalhador: as concessões no banco
 * impedem que dois leiam o mesmo arquivo. AUTOS_PARALELO e AUTOS_OCR_PARALELO
 * valem por processo.
 */
try {
  process.loadEnvFile(".env.local");
} catch {
  // usa as variáveis do ambiente
}

const { autosHabilitado } = await import("@/lib/autos/habilitado");
const { iniciarFilaAutos } = await import("@/lib/autos/fila");
const { encerrarOcr } = await import("@/lib/autos/ocr");
const { pool } = await import("@/db");

if (!autosHabilitado()) {
  console.error("O módulo de autos está desligado (AUTOS_HABILITADO=false, ou produção sem AUTOS_HABILITADO=true).");
  process.exit(1);
}

iniciarFilaAutos({ separado: true });
console.log(
  `[${new Date().toLocaleTimeString("pt-BR")}] Trabalhador dos autos no ar: leitura ${process.env.AUTOS_PARALELO ?? 1}, OCR ${process.env.AUTOS_OCR_PARALELO ?? 1}. Ctrl+C para parar.`,
);

// A varredura da fila não segura o processo aberto (unref); isto segura.
const vivo = setInterval(() => {}, 1 << 30);

async function encerrar(sinal: string) {
  console.log(`\n${sinal}: encerrando. Arquivos em andamento voltam para a fila e continuam de onde pararam.`);
  clearInterval(vivo);
  await encerrarOcr();
  await pool.end().catch(() => {});
  process.exit(0);
}
process.on("SIGINT", () => void encerrar("SIGINT"));
process.on("SIGTERM", () => void encerrar("SIGTERM"));
