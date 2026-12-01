/**
 * Relatório de capacidade (Causídico 2.0 · Etapa 5). Extrai do banco os números
 * que a etapa pede — p95, taxa de falhas, custo de reprocessamento, duração da
 * fila e custo por dossiê revisado — e modela o custo com os preços que você
 * informar. Só lê; não grava nada.
 *
 *   npm run autos:capacidade
 *   npm run autos:capacidade -- --dias 7
 *   npm run autos:capacidade -- --usuario assinante@causidico.test
 *   npm run autos:capacidade -- --gpu-hora 4,50 --cpu-hora 0,60 --por-milhao 0
 *
 * O tempo por página não é gravado (só por arquivo): o p95 por página vem de
 * `npm run autos:medir`, que mede fora do banco. O relatório diz isso onde
 * importa, em vez de estimar.
 */
try {
  process.loadEnvFile(".env.local");
} catch {
  // usa as variáveis do ambiente
}

const args = process.argv.slice(2);
const opcao = (nome: string) => {
  const i = args.indexOf(`--${nome}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const numero = (nome: string, padrao: number) => {
  const bruto = opcao(nome);
  if (bruto === undefined) return padrao;
  const v = Number(bruto.replace(",", "."));
  if (!Number.isFinite(v) || v < 0) {
    console.error(`--${nome} precisa ser um número (use ponto ou vírgula decimal).`);
    process.exit(1);
  }
  return v;
};

const dias = Math.max(1, Math.trunc(numero("dias", 30)));
const email = opcao("usuario");
const precos = {
  cpuHora: numero("cpu-hora", 0),
  gpuHora: numero("gpu-hora", 0),
  porMilhaoTokens: numero("por-milhao", 0),
  moeda: opcao("moeda") ?? "R$",
};

process.env.AUTOS_HABILITADO ??= "true";
const { pool } = await import("@/db");
const { capacidadeDoPeriodo } = await import("@/lib/autos/capacidade");
const { duracaoCurta } = await import("@/lib/autos/medidas");

let userId: string | null = null;
if (email) {
  const { rows } = await pool.query<{ id: string }>("select id from users where email = $1", [email]);
  if (!rows.length) {
    console.error(`Nenhuma conta com o e-mail informado.`);
    await pool.end();
    process.exit(1);
  }
  userId = rows[0].id;
}

const c = await capacidadeDoPeriodo({ dias, userId, precos });

const n = (v: number | null, casas = 0) => (v === null ? "—" : v.toLocaleString("pt-BR", { maximumFractionDigits: casas }));
const seg = (v: number | null) => (v === null ? "—" : duracaoCurta(v * 1000));
const pct = (v: number | null) => (v === null ? "—" : `${(v * 100).toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%`);
const dinheiro = (v: number) => `${precos.moeda} ${v.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const linha = (rotulo: string, valor: string) => console.log(`  ${rotulo.padEnd(42)} ${valor}`);

console.log(`\nCapacidade dos últimos ${dias} dia(s)${email ? ` · conta ${email}` : " · servidor inteiro"}\n`);

console.log("Leitura dos autos");
linha("Arquivos lidos", n(c.leitura.arquivos));
linha("Páginas lidas", n(c.leitura.paginas));
linha("Páginas por segundo", n(c.leitura.paginasPorSegundo, 1));
linha("Segundos por página, p50 / p95 (por arquivo)", `${n(c.leitura.segundosPorPaginaP50, 3)} / ${n(c.leitura.segundosPorPaginaP95, 3)}`);
linha("Arquivos com falha / protegidos por senha", `${n(c.leitura.falhas)} / ${n(c.leitura.protegidos)}`);

console.log("\nOCR seletivo");
linha("Arquivos com OCR concluído", n(c.ocr.arquivos));
linha("Páginas passadas pelo OCR", n(c.ocr.paginas));
linha("Segundos/página, p50 / p95 (por arquivo)", `${n(c.ocr.segundosP50, 1)} / ${n(c.ocr.segundosP95, 1)}`);
linha("OCR com falha / indisponível", `${n(c.ocr.falhas)} / ${n(c.ocr.indisponivel)}`);
linha("Páginas em revisão sem conferência", n(c.ocr.emRevisao));

console.log("\nFila de IA");
linha("Tarefas", n(c.filaIa.tarefas));
linha("Espera na fila, p50 / p95", `${seg(c.filaIa.esperaP50)} / ${seg(c.filaIa.esperaP95)}`);
linha("Duração, p50 / p95", `${seg(c.filaIa.duracaoP50)} / ${seg(c.filaIa.duracaoP95)}`);
linha("Taxa de erro", pct(c.filaIa.taxaDeErro));
linha("Tarefas retomadas depois de abandono", n(c.filaIa.retomadas));

console.log("\nValidação jurídica");
linha("Análises", n(c.validacao.analises));
linha("Respondidas / bloqueadas / sem base", `${n(c.validacao.respondidas)} / ${n(c.validacao.bloqueadas)} / ${n(c.validacao.abstidas)}`);
linha("Com erro", n(c.validacao.erros));
linha("Duração, p50 / p95", `${seg(c.validacao.duracaoP50)} / ${seg(c.validacao.duracaoP95)}`);

console.log("\nReprocessamento");
linha("Versões dos autos concluídas", n(c.reprocessamento.versoes));
linha("Páginas lidas de novo / no manifesto", `${n(c.reprocessamento.paginasNovas)} / ${n(c.reprocessamento.paginasNoManifesto)}`);
linha("Fração relida por versão, p50", pct(c.reprocessamento.fracaoRelidaP50));

console.log("\nUso do modelo");
linha("Chamadas (com falha)", `${n(c.ia.chamadas)} (${n(c.ia.falhas)})`);
linha("Tokens de entrada / saída", `${n(c.ia.tokensEntrada)} / ${n(c.ia.tokensSaida)}`);
linha("Tempo de modelo", seg(c.ia.segundos));

console.log("\nDossiês");
linha("Com autos recebidos", n(c.dossies.comAutos));
linha("Com análise concluída", n(c.dossies.comAnalise));
linha("Revisados (análise + decisão humana)", n(c.dossies.revisados));

console.log("\nCusto modelado");
linha("Preços informados (CPU/h · GPU/h · M tokens)", `${dinheiro(precos.cpuHora)} · ${dinheiro(precos.gpuHora)} · ${dinheiro(precos.porMilhaoTokens)}`);
linha("Leitura e OCR (CPU)", dinheiro(c.custo.cpu));
linha("Modelo, por hora de placa", dinheiro(c.custo.gpu));
linha("Modelo, por token", dinheiro(c.custo.tokens));
linha("Total (CPU + o maior dos dois)", dinheiro(c.custo.total));
linha("Por dossiê revisado", c.custo.porDossieRevisado === null ? "—" : dinheiro(c.custo.porDossieRevisado));

if (!precos.cpuHora && !precos.gpuHora && !precos.porMilhaoTokens) {
  console.log("\n  Sem preços informados, o custo sai zero: passe --cpu-hora, --gpu-hora e/ou --por-milhao.");
}
console.log("\n  O p95 por página da leitura e do OCR medido fora do banco: npm run autos:medir -- --ocr\n");

await pool.end().catch(() => {});
