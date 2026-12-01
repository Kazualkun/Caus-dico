/**
 * Avaliação da validação jurídica (Causídico 2.0 · Etapa 3). Monta o caso
 * sintético num banco local, roda as questões do gabarito e compara o que o
 * sistema decidiu com o que deveria decidir.
 *
 *   npm run autos:avaliar                     modo ensaio: sem IA, com as respostas
 *                                             do gabarito (erros plantados). Mede a
 *                                             conferência com denominador conhecido.
 *   npm run autos:avaliar -- --modelo         roda o modelo de verdade (precisa do
 *                                             servidor de IA: npm run ia:iniciar)
 *   npm run autos:avaliar -- --item valor-com-digito-perdido
 *   npm run autos:avaliar -- --sem-ocr        não espera o OCR (páginas escaneadas
 *                                             ficam fora; só para testar rápido)
 *
 * Só roda contra banco local. O processo da avaliação é reaproveitado entre
 * execuções; --refazer apaga e monta de novo.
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
const comModelo = args.includes("--modelo");
const semOcr = args.includes("--sem-ocr");
const refazer = args.includes("--refazer");
const soItem = opcao("item");

const host = new URL(process.env.DATABASE_URL ?? "postgres://indefinido").hostname;
if (!["localhost", "127.0.0.1", "::1", "[::1]"].includes(host)) {
  console.error(`Recusado: DATABASE_URL aponta para ${host}. A avaliação grava autos sintéticos e só roda em banco local.`);
  process.exit(1);
}
process.env.AUTOS_HABILITADO = "true";
if (semOcr) process.env.OCR_HABILITADO = "false";

const { pool, db } = await import("@/db");
const { autosArquivos, autosImportacoes, autosRecebimentos, processos, users } = await import("@/db/schema");
const { and, eq } = await import("drizzle-orm");
const { chaveDoOriginal, consolidar, receberEmTemporario, removerOriginaisDoProcesso } = await import("@/lib/autos/armazenamento");
const { iniciarFilaAutos, TAMANHO_MAXIMO_AUTOS } = await import("@/lib/autos/fila");
const { encerrarOcr } = await import("@/lib/autos/ocr");
const { analisarQuestao } = await import("@/lib/autos/analise");
const { detectarAchados, varrerInvestigacao } = await import("@/lib/autos/investigacao");
const { contarPorConsequencia, NOMES_CONSEQUENCIA, NOMES_ERRO } = await import("@/lib/autos/juridico");
const { gerarCasoSintetico } = await import("./gerador");
const { GABARITO, montarEnsaio, paginasPorFolha } = await import("./gabarito");

const TITULO = "Avaliação da Etapa 3 — cobrança sintética";
const seg = (ms: number) => `${(ms / 1000).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} s`;
const ok = (v: boolean) => (v ? "ok" : "DIFERENTE");

// ---------------------------------------------------------------------------
// 1. Autos sintéticos no banco
// ---------------------------------------------------------------------------

async function usuario() {
  const [preferido] = await db.select({ id: users.id }).from(users).where(eq(users.email, "assinante@causidico.test")).limit(1);
  if (preferido) return preferido.id;
  const [qualquer] = await db.select({ id: users.id }).from(users).limit(1);
  if (!qualquer) {
    console.error("Nenhum usuário no banco. Rode npm run usuario:teste primeiro.");
    process.exit(1);
  }
  return qualquer.id;
}

async function montarAutos(userId: string) {
  const [existente] = await db
    .select({ id: processos.id })
    .from(processos)
    .where(and(eq(processos.userId, userId), eq(processos.titulo, TITULO)))
    .limit(1);
  if (existente && refazer) {
    await removerOriginaisDoProcesso(userId, existente.id);
    await db.delete(processos).where(eq(processos.id, existente.id));
  } else if (existente) {
    const [{ paginas }] = await pool
      .query<{ paginas: number }>("select count(*)::int as paginas from autos_paginas where processo_id = $1", [existente.id])
      .then((r) => r.rows);
    console.log(`Autos da avaliação já montados: ${paginas} páginas lidas (--refazer monta de novo).`);
    return existente.id;
  }

  const [processo] = await db
    .insert(processos)
    .values({ userId, titulo: TITULO, numero: "0001234-56.2026.8.26.0114", ramo: "civel" })
    .returning({ id: processos.id });
  const [importacao] = await db
    .insert(autosImportacoes)
    .values({ userId, processoId: processo.id, versao: 1, chave: `avaliacao-${Date.now()}`, paginasEsperadas: 53, status: "recebendo" })
    .returning({ id: autosImportacoes.id });

  const inicio = Date.now();
  const arquivos = await gerarCasoSintetico();
  console.log(`Caso sintético gerado: ${arquivos.length} volumes (${seg(Date.now() - inicio)}).`);

  for (const [i, a] of arquivos.entries()) {
    const corpo = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(a.bytes);
        c.close();
      },
    });
    const recebido = await receberEmTemporario(corpo, TAMANHO_MAXIMO_AUTOS);
    const chave = chaveDoOriginal(userId, processo.id, recebido.sha256);
    await consolidar(recebido.temporario, chave);
    const [arquivo] = await db
      .insert(autosArquivos)
      .values({
        userId,
        processoId: processo.id,
        importacaoId: importacao.id,
        sha256: recebido.sha256,
        nome: a.nome,
        evento: a.evento,
        ordem: i + 1,
        tamanho: recebido.tamanho,
        chaveObjeto: chave,
      })
      .returning({ id: autosArquivos.id });
    await db.insert(autosRecebimentos).values({ importacaoId: importacao.id, arquivoId: arquivo.id, nomeEnviado: a.nome, evento: a.evento, resultado: "novo" });
  }
  await db
    .update(autosImportacoes)
    .set({ status: "processando", fechadaEm: new Date() })
    .where(eq(autosImportacoes.id, importacao.id));
  return processo.id;
}

/** Espera a leitura e o OCR terminarem, mostrando o andamento. */
async function esperarLeitura(processoId: string) {
  const inicio = Date.now();
  let ultimo = "";
  for (;;) {
    const { rows } = await pool.query<{ pendentes: number; lidas: number; aguardando: number; emOcr: number }>(
      `select (select count(*)::int from autos_arquivos where processo_id = $1 and (status in ('na_fila','processando') or ocr_status in ('na_fila','processando'))) as pendentes,
              (select count(*)::int from autos_paginas where processo_id = $1) as lidas,
              (select count(*)::int from autos_paginas where processo_id = $1 and estado = 'aguarda_ocr') as aguardando,
              (select count(*)::int from autos_paginas where processo_id = $1 and ocr = 'na_fila') as "emOcr"`,
      [processoId],
    );
    const r = rows[0];
    const linha = `  ${r.lidas} páginas lidas, ${r.aguardando} aguardando OCR, ${r.emOcr} na fila do OCR`;
    if (linha !== ultimo) console.log(linha);
    ultimo = linha;
    if (!r.pendentes && !r.emOcr) break;
    if (Date.now() - inicio > 15 * 60 * 1000) throw new Error("a leitura não terminou em 15 minutos");
    await new Promise((r) => setTimeout(r, 3000));
  }
  console.log(`Leitura e OCR concluídos em ${seg(Date.now() - inicio)}.`);
}

// ---------------------------------------------------------------------------
// 2. Avaliação dos itens do gabarito
// ---------------------------------------------------------------------------

type Resultado = {
  id: string;
  ancorasFaltando: string[];
  decisao: string;
  decisaoEsperada: string;
  criterios: string[];
  criteriosEsperados: string[];
  errosObtidos: { tipo: string; consequencia: string }[];
  errosEsperados: { tipo: string; consequencia: string }[];
  conforme: boolean;
  conclusao: string;
  ms: number;
};

async function avaliarItem(userId: string, processoId: string, item: (typeof GABARITO)[number]): Promise<Resultado> {
  const inicio = Date.now();
  let faltando: string[] = [];
  let citadasDoGabarito: string[] = [];

  const resultado = await analisarQuestao({
    userId,
    processoId,
    questao: item.questao,
    corte: null,
    rastreio: { userId, recurso: "validacao_autos", referenciaId: item.id },
    ...(comModelo
      ? {}
      : {
          afirmacoesDeEnsaio: (escopo) => {
            const montado = montarEnsaio(item, escopo);
            faltando = montado.faltando;
            return { resposta: montado.resposta, cenarios: montado.cenarios, auditoria: montado.auditoria };
          },
        }),
  });

  if (comModelo) {
    // No modo com modelo, mede-se o recall das âncoras no escopo recuperado e
    // quais delas a resposta citou.
    const escopo = await analisarEscopo(userId, processoId, item);
    faltando = item.ancoras.filter((f) => !escopo.has(f));
    const citadas = new Set(resultado.conferencias.flatMap((c) => c.ancoras.map((a) => a.folha)));
    citadasDoGabarito = item.ancoras.filter((f) => citadas.has(f));
  }

  const criterios = resultado.criterios.map((c) => c.id).sort();
  const errosObtidos = resultado.erros.map((e) => ({ tipo: e.tipo, consequencia: e.consequencia }));
  const chave = (e: { tipo: string; consequencia: string }) => `${e.tipo}:${e.consequencia}`;
  const esperados = item.esperado.erros.map(chave).sort();
  const obtidos = errosObtidos.map(chave).sort();
  const conforme =
    !comModelo &&
    !faltando.length &&
    resultado.decisao === item.esperado.decisao &&
    criterios.join() === [...item.esperado.criterios].sort().join() &&
    esperados.join() === obtidos.join();

  if (comModelo) {
    console.log(`  âncoras do gabarito citadas pela resposta: ${citadasDoGabarito.join(", ") || "nenhuma"}`);
  }

  return {
    id: item.id,
    ancorasFaltando: faltando,
    decisao: resultado.decisao,
    decisaoEsperada: item.esperado.decisao,
    criterios,
    criteriosEsperados: [...item.esperado.criterios].sort(),
    errosObtidos,
    errosEsperados: item.esperado.erros,
    conforme,
    conclusao: resultado.resposta.conclusao,
    ms: Date.now() - inicio,
  };
}

/** Folhas presentes no escopo que a busca recupera para a questão (recall de âncoras). */
async function analisarEscopo(userId: string, processoId: string, item: (typeof GABARITO)[number]) {
  const { recuperarEscopo } = await import("@/lib/autos/analise");
  const escopo = await recuperarEscopo(userId, processoId, item.questao.pergunta, null);
  return paginasPorFolha(escopo);
}

// ---------------------------------------------------------------------------
// Execução
// ---------------------------------------------------------------------------

console.log(`Avaliação da Etapa 3 · modo ${comModelo ? "com modelo de IA" : "ensaio (sem IA)"}\n`);
const userId = await usuario();
iniciarFilaAutos({ separado: true });
const processoId = await montarAutos(userId);
await esperarLeitura(processoId);

const achados = await detectarAchados(userId, processoId);
await varrerInvestigacao(userId, processoId);
console.log(`\nInvestigação (M05): ${achados.length} sinal(is).`);
for (const a of achados) console.log(`  [${a.detector}] ${a.titulo}`);

const itens = soItem ? GABARITO.filter((i) => i.id === soItem) : GABARITO;
if (!itens.length) {
  console.error(`Nenhum item do gabarito com id "${soItem}". Ids: ${GABARITO.map((i) => i.id).join(", ")}`);
  process.exit(1);
}

const resultados: Resultado[] = [];
for (const item of itens) {
  console.log(`\n── ${item.id}`);
  console.log(`  pergunta: ${item.questao.pergunta}`);
  if (item.erroPlantado) console.log(`  erro plantado: ${item.erroPlantado}`);
  const r = await avaliarItem(userId, processoId, item);
  resultados.push(r);
  if (r.ancorasFaltando.length) console.log(`  ÂNCORAS NÃO RECUPERADAS: fls. ${r.ancorasFaltando.join(", ")}`);
  console.log(`  decisão: ${r.decisao}${comModelo ? "" : ` (esperada ${r.decisaoEsperada}) ${ok(r.decisao === r.decisaoEsperada)}`}`);
  console.log(
    `  critérios: ${r.criterios.join(", ") || "nenhum"}${
      comModelo ? "" : ` (esperados ${r.criteriosEsperados.join(", ") || "nenhum"}) ${ok(r.criterios.join() === r.criteriosEsperados.join())}`
    }`,
  );
  const descrever = (e: { tipo: string; consequencia: string }) =>
    `${NOMES_ERRO[e.tipo as keyof typeof NOMES_ERRO]} (${NOMES_CONSEQUENCIA[e.consequencia as keyof typeof NOMES_CONSEQUENCIA]})`;
  console.log(`  erros materiais: ${r.errosObtidos.map(descrever).join("; ") || "nenhum"}`);
  if (!comModelo && r.errosEsperados.length) console.log(`  erros esperados: ${r.errosEsperados.map(descrever).join("; ")}`);
  if (comModelo) {
    console.log(`  conclusão do modelo: ${r.conclusao}`);
    console.log(`  gabarito: ${item.gabarito}`);
  }
  console.log(`  ${seg(r.ms)}`);
}

// Resumo
const todosErros = resultados.flatMap((r) => r.errosObtidos.map((e) => ({ consequencia: e.consequencia as never })));
const porConsequencia = contarPorConsequencia(todosErros);
console.log("\n──────── resumo");
console.log(`Itens: ${resultados.length}`);
if (!comModelo) {
  const conformes = resultados.filter((r) => r.conforme).length;
  console.log(`Conformes ao gabarito: ${conformes} de ${resultados.length}`);
  for (const r of resultados.filter((x) => !x.conforme)) {
    console.log(`  ${r.id}: decisão ${r.decisao} (esperada ${r.decisaoEsperada}), critérios ${r.criterios.join(",") || "—"} (esperados ${r.criteriosEsperados.join(",") || "—"})`);
  }
}
console.log(
  `Erros materiais por consequência: ${Object.entries(porConsequencia)
    .map(([k, v]) => `${NOMES_CONSEQUENCIA[k as keyof typeof NOMES_CONSEQUENCIA]} ${v}`)
    .join(" · ")}`,
);
const decisoes = resultados.reduce<Record<string, number>>((a, r) => ({ ...a, [r.decisao]: (a[r.decisao] ?? 0) + 1 }), {});
console.log(`Decisões: ${Object.entries(decisoes).map(([k, v]) => `${k} ${v}`).join(" · ")}`);
const tempos = resultados.map((r) => r.ms).sort((a, b) => a - b);
console.log(`Tempo por questão: mediana ${seg(tempos[Math.floor(tempos.length / 2)])}, máximo ${seg(tempos.at(-1) ?? 0)}`);
const semRecall = resultados.filter((r) => r.ancorasFaltando.length);
if (semRecall.length) console.log(`Âncoras não recuperadas em ${semRecall.length} item(ns): ${semRecall.map((r) => `${r.id} (fls. ${r.ancorasFaltando.join(", ")})`).join("; ")}`);

await encerrarOcr();
await pool.end().catch(() => {});
const falhou = !comModelo && resultados.some((r) => !r.conforme);
process.exit(falhou ? 1 : 0);
