import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { banco, contas, sessao } from "./apoio";
import { gerarCasoSintetico, type ArquivoSintetico } from "../../scripts/autos/gerador";

/*
 * Autos do processo (Causídico 2.0 · Etapa 1, compilação) com o caso sintético da
 * cobrança: envio em volumes, leitura página a página em segundo plano, OCR
 * seletivo das páginas escaneadas, cobertura com denominadores separados, busca
 * com âncora, abertura do original na página, revisão humana, duplicata exata,
 * possível duplicata de versão, isolamento entre contas e exclusão dos originais.
 * Etapa 2: busca híbrida com evidência distante (relações entre páginas), corte
 * histórico, busca salva reproduzida no mesmo corte, reprocessamento seletivo e
 * relações que não atravessam processos. Etapa 3: os sinais da investigação com a
 * decisão do advogado e a questão jurídica entrando na fila com polo, rito, ato e
 * corte (a análise em si roda no modelo, e é medida por npm run autos:avaliar).
 * Não depende da IA; o OCR roda de verdade (alguns segundos por página).
 */
test.use({ storageState: sessao("assinante") });
test.describe.configure({ mode: "serial", timeout: 600_000 });

const TITULO = "Teste automatizado dos autos — Construtora Alfa x Condomínio Beta";
const RAIZ_OBJETOS =
  process.env.CAUSIDICO_OBJETOS ??
  path.join(process.env.CAUSIDICO_DADOS ?? path.join(process.env.LOCALAPPDATA ?? path.join(os.homedir(), ".local", "share"), "causidico"), "objetos");

let caso: ArquivoSintetico[];
const sha = (a: ArquivoSintetico) => createHash("sha256").update(a.bytes).digest("hex");
const arquivo = (a: ArquivoSintetico) => ({ name: a.nome, mimeType: "application/pdf", buffer: Buffer.from(a.bytes) });

async function idDaConta() {
  const { rows } = await banco().query<{ id: string }>("select id from users where email = $1", [contas().assinante.email]);
  return rows[0].id;
}

async function limpar() {
  const userId = await idDaConta();
  const { rows } = await banco().query<{ id: string }>("delete from processos where user_id = $1 and titulo = $2 returning id", [userId, TITULO]);
  for (const { id } of rows) await rm(path.join(RAIZ_OBJETOS, "autos", userId, id), { recursive: true, force: true });
}

/** Espera a leitura e o OCR de todos os arquivos do processo terminarem. */
async function esperarLeitura(processoId: string) {
  await expect
    .poll(
      async () => {
        const { rows } = await banco().query<{ pendentes: number }>(
          `select count(*)::int as pendentes from autos_arquivos
            where processo_id = $1 and (status in ('na_fila', 'processando') or ocr_status in ('na_fila', 'processando'))`,
          [processoId],
        );
        return rows[0].pendentes;
      },
      { timeout: 480_000, intervals: [1000, 2000, 5000] },
    )
    .toBe(0);
}

/** Espera as menções (relações) de todas as páginas do processo estarem extraídas. */
async function esperarMencoes(processoId: string) {
  await expect
    .poll(
      async () => {
        const { rows } = await banco().query<{ pendentes: number }>(
          "select count(*)::int as pendentes from autos_paginas where processo_id = $1 and mencoes_versao is null",
          [processoId],
        );
        return rows[0].pendentes;
      },
      { timeout: 60_000, intervals: [500, 1000, 2000] },
    )
    .toBe(0);
}

async function idDaPagina(processoId: string, nomeArquivo: string, numero: number) {
  const { rows } = await banco().query<{ id: number }>(
    "select p.id from autos_paginas p join autos_arquivos a on a.id = p.arquivo_id where a.processo_id = $1 and a.nome = $2 and p.numero = $3",
    [processoId, nomeArquivo, numero],
  );
  return rows[0].id;
}

async function enviar(page: Page, arquivos: ArquivoSintetico[], paginasEsperadas?: number) {
  if (paginasEsperadas) await page.getByLabel("Páginas no índice do tribunal").fill(String(paginasEsperadas));
  await page.locator('input[type="file"]').setInputFiles(arquivos.map(arquivo));
  await page.getByRole("button", { name: `Enviar ${arquivos.length} arquivo(s)` }).click();
}

test.beforeAll(async () => {
  caso = await gerarCasoSintetico();
  await limpar();
});
test.afterAll(limpar);

let processoId = "";
/** Fim da leitura da versão 1: o corte usado nos testes de tempo de registro. */
let corteV1 = "";

test("envia os volumes, lê página a página, faz o OCR das escaneadas e mostra a cobertura", async ({ page }) => {
  await page.goto("/painel/autos");
  await page.getByLabel("Processo", { exact: true }).selectOption("novo");
  await page.getByLabel("Nome do processo").fill(TITULO);
  await page.getByRole("button", { name: "Abrir os autos" }).click();
  await expect(page).toHaveURL(/\/painel\/autos\/[0-9a-f-]{36}$/);
  processoId = page.url().split("/").pop()!;

  // Os três volumes (37 páginas); o índice do tribunal diz 40.
  await enviar(page, caso.slice(0, 3), 40);
  await expect(page.getByRole("heading", { name: "Cobertura dos autos" })).toBeVisible({ timeout: 180_000 });
  await esperarLeitura(processoId);

  // Leitura nativa: 29 legíveis, 1 com texto ilegível, 5 escaneadas e 2 em branco. O OCR torna legíveis as 4
  // escaneadas com texto; a foto não tem texto (sem conteúdo) e o texto ilegível continua em revisão.
  const { rows } = await banco().query<{ estado: string; n: number }>(
    "select estado, count(*)::int as n from autos_paginas where processo_id = $1 group by estado",
    [processoId],
  );
  expect(Object.fromEntries(rows.map((r) => [r.estado, r.n]))).toEqual({ legivel: 33, suspeita: 1, vazia: 3 });

  const { rows: ocr } = await banco().query<{ feitas: number; porOcr: number; leituras: number }>(
    `select count(*) filter (where ocr = 'concluido')::int as feitas, count(*) filter (where rota = 'ocr')::int as "porOcr",
            (select count(*)::int from autos_leituras l join autos_paginas q on q.id = l.pagina_id where q.processo_id = $1) as leituras
       from autos_paginas where processo_id = $1`,
    [processoId],
  );
  // 6 páginas passaram pelo OCR (5 escaneadas e a ilegível); 5 ficaram com a leitura do OCR. No histórico, cada
  // uma tem a leitura nativa (registrada antes da primeira leitura nova) e a do OCR.
  expect(ocr[0]).toEqual({ feitas: 6, porOcr: 5, leituras: 12 });

  const { rows: folhas } = await banco().query<{ semFolha: number }>(
    "select count(*) filter (where folha is null)::int as \"semFolha\" from autos_paginas where processo_id = $1",
    [processoId],
  );
  expect(folhas[0].semFolha).toBe(0);

  await page.reload();
  await expect(page.getByText("Faltam 3 páginas do índice.")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Leitura das 37 páginas recebidas" })).toBeVisible();
  await expect(page.getByText("Versão 1 · lida")).toBeVisible();

  const { rows: versao } = await banco().query<{ concluida: Date }>(
    "select concluida_em as concluida from autos_importacoes where processo_id = $1 and versao = 1",
    [processoId],
  );
  corteV1 = versao[0].concluida.toISOString();
});

test("a busca leva à página com a âncora, e a âncora abre o original exato", async ({ page }) => {
  await page.goto(`/painel/autos/${processoId}?q=${encodeURIComponent("R$ 60.000,00")}`);
  // O comprovante está na 8ª página do volume 2, folha 21 dos autos.
  const achado = page.getByRole("link", { name: /p\. 8 do PDF · fls\. 21/ });
  await expect(achado).toBeVisible();
  await achado.click();

  await expect(page.getByRole("heading", { name: "Página 8 de 16 · fls. 21" })).toBeVisible();
  await expect(page.getByText(sha(caso[1]))).toBeVisible();
  const abrir = page.getByRole("link", { name: /Abrir o original nesta página/ });
  const href = await abrir.getAttribute("href");
  expect(href).toMatch(/^\/api\/autos\/arquivos\/[0-9a-f-]{36}\/original#page=8$/);

  const resposta = await page.request.get(href!.split("#")[0]);
  expect(resposta.status()).toBe(200);
  expect(resposta.headers()["content-type"]).toBe("application/pdf");
  const corpo = await resposta.body();
  expect(createHash("sha256").update(corpo).digest("hex")).toBe(sha(caso[1]));
});

test("o que não foi achado é dito em relação às páginas legíveis deste corte", async ({ page }) => {
  await page.goto(`/painel/autos/${processoId}?q=${encodeURIComponent("quitação integral do saldo")}`);
  await expect(page.getByText("“quitação integral do saldo” não foi localizado nas páginas legíveis deste corte.")).toBeVisible();
  await expect(page.getByText(/Busca em 34 página\(s\) com texto, de 37 recebida\(s\); 3 página\(s\) do índice não foram recebidas/)).toBeVisible();
  await expect(page.getByText("Isto não significa que o termo não conste dos autos.")).toBeVisible();
});

test("a página escaneada vira texto pelo OCR, entra na busca e mostra a leitura e o histórico", async ({ page }) => {
  // A certidão é a 10ª página do volume 2 (folha 23): uma imagem, com o carimbo como único texto nativo.
  await page.goto(`/painel/autos/${processoId}?q=${encodeURIComponent("13/08/2026")}`);
  const achado = page.getByRole("link", { name: /p\. 10 do PDF · fls\. 23/ });
  await expect(achado).toBeVisible();
  await expect(achado).toContainText(/CERTID[ÃA]O DE PUBLICA[ÇC][ÃA]O/i);
  await achado.click();

  await expect(page.getByRole("heading", { name: "Página 10 de 16 · fls. 23" })).toBeVisible();
  await expect(page.getByText(/OCR da imagem da página · leitor ocr-1/)).toBeVisible();
  await expect(page.getByText(/confiança \d+%/).first()).toBeVisible();
  await expect(page.getByRole("heading", { name: "Histórico das leituras" })).toBeVisible();
  await expect(page.getByText("vale na página")).toBeVisible();
  // O texto que o PDF trazia (só o carimbo) fica guardado para comparação.
  await expect(page.getByText("Texto da camada do PDF")).toBeVisible();
});

test("busca híbrida: do depoimento, as relações levam à manifestação, à sentença e ao comprovante", async ({ page }) => {
  // Só o depoimento (volume 2, p. 1, fls. 14) tem as duas palavras. A manifestação (fls. 30) cita "fls. 14"; a
  // sentença (fls. 36) cita "fls. 30"; o comprovante (fls. 21) e a planilha (fls. 24) têm o mesmo valor e o mesmo
  // lote da manifestação. São as "quatro páginas distantes, uma tese" da p. 63 do estudo.
  await esperarMencoes(processoId);
  await page.goto(`/painel/autos/${processoId}?q=${encodeURIComponent("depoimento do gestor")}`);
  const resultados = page.getByRole("listitem").filter({ has: page.getByRole("link", { name: /do PDF/ }) });

  const depoimento = resultados.filter({ has: page.getByRole("link", { name: /p\. 1 do PDF · fls\. 14/ }) });
  await expect(depoimento.getByText("No texto", { exact: true })).toBeVisible();

  const manifestacao = resultados.filter({ has: page.getByRole("link", { name: /p\. 1 do PDF · fls\. 30/ }) });
  await expect(manifestacao.getByText("Por relação", { exact: true })).toBeVisible();
  await expect(manifestacao.getByText(/é citada por/)).toBeVisible();

  const sentenca = resultados.filter({ has: page.getByRole("link", { name: /p\. 7 do PDF · fls\. 36/ }) });
  await expect(sentenca.getByText("Por relação", { exact: true })).toBeVisible();
  // O caminho tem dois saltos: depoimento → manifestação → sentença.
  // (O trecho da própria sentença também cita "fls. 30": por isso o nome do link do caminho é conferido inteiro.)
  await expect(sentenca.getByRole("link", { name: /· p\. 1 · fls\. 14$/ })).toBeVisible();
  await expect(sentenca.getByRole("link", { name: /· p\. 1 · fls\. 30$/ })).toBeVisible();

  const comprovante = resultados.filter({ has: page.getByRole("link", { name: /p\. 8 do PDF · fls\. 21/ }) });
  await expect(comprovante.getByText(/mesmo (valor|identificador)/)).toBeVisible();
  await expect(page.getByText(/Relações são ligações candidatas/)).toBeVisible();
});

test("revisão humana: corrigir uma página ilegível e confirmar uma página com leituras divergentes", async ({ page }) => {
  const userId = await idDaConta();

  // Página com texto nativo ilegível (volume 2, p. 9): o OCR não melhorou, então continua em revisão.
  const ilegivel = await idDaPagina(processoId, caso[1].nome, 9);
  await page.goto(`/painel/autos/${processoId}/paginas/${ilegivel}`);
  await expect(page.getByText(/Texto nativo com caracteres improváveis/)).toBeVisible();
  await page.getByLabel("Conferiu no original?").fill("fls. 22\nRecibo de quitação parcial, conferido no original pela equipe.");
  await page.getByRole("button", { name: "Gravar a correção" }).click();
  await expect(page.getByText(/Conferida no original por assinante@/)).toBeVisible();
  await expect(page.getByText("Revisão humana", { exact: true }).first()).toBeVisible();

  const { rows: revisada } = await banco().query<{ estado: string; revisadaPor: string; humanas: number }>(
    `select estado, revisada_por as "revisadaPor",
            (select count(*)::int from autos_leituras where pagina_id = $1 and rota = 'humana' and autor_id = $2) as humanas
       from autos_paginas where id = $1`,
    [ilegivel, userId],
  );
  expect(revisada[0]).toEqual({ estado: "legivel", revisadaPor: userId, humanas: 1 });

  // A correção entra na busca.
  await page.goto(`/painel/autos/${processoId}?q=${encodeURIComponent("quitação parcial conferido")}`);
  await expect(page.getByRole("link", { name: /p\. 9 do PDF · fls\. 22/ })).toBeVisible();

  // Duas leituras que discordam na data (o exemplo do estudo: 13/08 numa, 18/08 na outra) aparecem lado a lado.
  const certidao = await idDaPagina(processoId, caso[1].nome, 10);
  await banco().query(
    `update autos_paginas set estado = 'suspeita', divergencias = '{"primeira":["13/08/2026"],"segunda":["18/08/2026"]}' where id = $1`,
    [certidao],
  );
  await page.goto(`/painel/autos/${processoId}/paginas/${certidao}`);
  await expect(page.getByText("Duas leituras do OCR discordaram nestes campos. Confira na imagem do original antes de usar.")).toBeVisible();
  await expect(page.getByText("13/08/2026", { exact: true })).toBeVisible();
  await expect(page.getByText("18/08/2026", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Confirmar o texto como está" }).click();
  await expect(page.getByText(/Conferida no original por assinante@/)).toBeVisible();

  const { rows: confirmada } = await banco().query<{ estado: string; divergencias: unknown }>(
    "select estado, divergencias from autos_paginas where id = $1",
    [certidao],
  );
  expect(confirmada[0]).toEqual({ estado: "legivel", divergencias: null });
});

test("reenvio idêntico vira recibo sem nova leitura; o volume retificado é marcado como possível versão", async ({ page }) => {
  await page.goto(`/painel/autos/${processoId}`);
  await enviar(page, [caso[0], caso[3]]);
  await expect(page.getByText("Versão 2")).toBeVisible({ timeout: 60_000 });
  await esperarLeitura(processoId);

  const { rows } = await banco().query<{ nome: string; versaoDe: string | null; sobreposicao: number | null }>(
    `select a.nome, v.nome as "versaoDe", a.sobreposicao from autos_arquivos a
       left join autos_arquivos v on v.id = a.possivel_versao_de where a.processo_id = $1 order by a.ordem`,
    [processoId],
  );
  // Quatro arquivos (o volume 1 não foi duplicado), e o retificado aponta para o volume 2.
  expect(rows.map((r) => r.nome)).toEqual(caso.map((c) => c.nome));
  expect(rows[3].versaoDe).toBe(caso[1].nome);
  expect(rows[3].sobreposicao).toBeGreaterThanOrEqual(90);

  const { rows: recibos } = await banco().query<{ resultado: string }>(
    `select r.resultado from autos_recebimentos r join autos_importacoes i on i.id = r.importacao_id
      where i.processo_id = $1 and i.versao = 2 order by r.id`,
    [processoId],
  );
  expect(recibos.map((r) => r.resultado)).toEqual(["duplicata_exata", "novo"]);

  await page.reload();
  await expect(page.getByText(/Possível versão de “volume-02-instrucao-e-comprovantes\.pdf”: 9\d% das páginas/)).toBeVisible();
  await expect(page.getByText(/idêntico a arquivo já recebido/)).toBeVisible();
});

test("corte histórico: a versão 1 não vê o que veio depois, e a busca salva nela se reproduz igual", async ({ page }) => {
  expect(corteV1).not.toBe("");
  const noCorte = (q: string) => `/painel/autos/${processoId}?q=${encodeURIComponent(q)}&corte=${encodeURIComponent(corteV1)}`;

  // Reprocessamento seletivo: a versão 2 leu só o volume retificado (16 de 53 páginas); o volume 1 repetido foi reaproveitado.
  await page.goto(`/painel/autos/${processoId}`);
  await expect(page.getByText("Leu 16 página(s) nova(s) de 53 no manifesto (30%); as outras 37 foram reaproveitadas.")).toBeVisible();

  // A correção humana (feita depois da versão 1) não existe no corte; hoje, sim.
  await page.goto(noCorte("quitação parcial conferido"));
  await expect(page.getByText(/Os autos como estavam em/)).toBeVisible();
  await expect(page.getByText("“quitação parcial conferido” não foi localizado nas páginas legíveis deste corte.")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Leitura das 37 páginas recebidas" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Enviar mais arquivos" })).toHaveCount(0);
  await page.goto(`/painel/autos/${processoId}?q=${encodeURIComponent("quitação parcial conferido")}`);
  await expect(page.getByRole("link", { name: /p\. 9 do PDF · fls\. 22/ })).toBeVisible();

  // O volume retificado (versão 2) não existe no corte.
  await page.goto(noCorte("certidão retificadora"));
  await expect(page.getByText("“certidão retificadora” não foi localizado nas páginas legíveis deste corte.")).toBeVisible();

  // A página corrigida, vista no corte, mostra o texto de então.
  const ilegivel = await idDaPagina(processoId, caso[1].nome, 9);
  await page.goto(`/painel/autos/${processoId}/paginas/${ilegivel}?corte=${encodeURIComponent(corteV1)}`);
  await expect(page.getByText(/A leitura desta página mudou depois/)).toBeVisible();
  await expect(page.getByText("Neste corte, a página estava em revisão.")).toBeVisible();
  await expect(page.getByText(/quitação parcial/)).toHaveCount(0);
  await expect(page.getByText("depois do corte").first()).toBeVisible();

  // Busca salva no corte da versão 1: refazer no mesmo corte dá a mesma impressão digital; comparar com hoje, não.
  await page.goto(noCorte("R$ 60.000,00"));
  await page.getByRole("button", { name: "Salvar esta busca" }).click();
  const salva = page.getByRole("listitem").filter({ hasText: "“R$ 60.000,00”" });
  await expect(salva).toBeVisible();
  await salva.getByRole("button", { name: "Refazer no mesmo corte" }).click();
  await expect(salva.getByText(/Mesmo resultado no corte de .*: a impressão digital confere\./)).toBeVisible();
  await salva.getByRole("button", { name: "Comparar com hoje" }).click();
  await expect(salva.getByText(/Comparado com hoje .*, o resultado mudou\./)).toBeVisible();
  await expect(salva.getByText("Achados que passaram a aparecer")).toBeVisible();
  await expect(salva.getByText(/volume-02-retificado\.pdf · p\. 8/)).toBeVisible();

  // A mesma busca feita hoje no instante do corte dá o mesmo que a salva (o corte vem do banco, não da tela).
  const { rows } = await banco().query<{ corte: Date; achados: number }>(
    "select corte, jsonb_array_length(resultado) as achados from autos_consultas where processo_id = $1 and consulta = 'R$ 60.000,00'",
    [processoId],
  );
  expect(rows[0].corte.toISOString()).toBe(corteV1);
  expect(rows[0].achados).toBeGreaterThanOrEqual(3);
});

test("as relações não atravessam processos: o mesmo valor e o mesmo lote em outro processo não ligam nada", async ({ page }) => {
  // Outro processo da mesma conta, com o volume 2 (mesmo R$ 60.000,00, mesmo lote R-17).
  await page.goto("/painel/autos");
  await page.getByLabel("Processo", { exact: true }).selectOption("novo");
  await page.getByLabel("Nome do processo").fill(TITULO);
  await page.getByRole("button", { name: "Abrir os autos" }).click();
  await expect(page).toHaveURL(/\/painel\/autos\/[0-9a-f-]{36}$/);
  const outro = page.url().split("/").pop()!;
  expect(outro).not.toBe(processoId);
  await enviar(page, [caso[1]]);
  await expect(page.getByRole("heading", { name: "Cobertura dos autos" })).toBeVisible({ timeout: 180_000 });
  await esperarLeitura(outro);
  await esperarMencoes(outro);

  await page.goto(`/painel/autos/${processoId}?q=${encodeURIComponent("depoimento do gestor")}`);
  // O depoimento está no volume 2 e no retificado; o que importa é que todo link fique neste processo.
  await expect(page.getByRole("link", { name: /p\. 1 do PDF · fls\. 14/ }).first()).toBeVisible();
  const destinos = await page.locator('a[href*="/paginas/"]').evaluateAll((links) => links.map((a) => a.getAttribute("href") ?? ""));
  expect(destinos.length).toBeGreaterThan(3);
  for (const href of destinos) expect(href).toContain(`/painel/autos/${processoId}/paginas/`);
});

test("outra conta não abre o original nem envia para estes autos; origem externa é recusada", async ({ page, browser }) => {
  const { rows } = await banco().query<{ arquivoId: string; importacaoId: string }>(
    `select a.id as "arquivoId", a.importacao_id as "importacaoId" from autos_arquivos a where a.processo_id = $1 limit 1`,
    [processoId],
  );
  const { arquivoId, importacaoId } = rows[0];

  const outra = await browser.newContext({ storageState: sessao("admin") });
  try {
    expect((await outra.request.get(`/api/autos/arquivos/${arquivoId}/original`)).status()).toBe(404);
    const envio = await outra.request.post(`/api/autos/importacoes/${importacaoId}/arquivos`, {
      headers: { "Content-Type": "application/pdf", Origin: new URL(process.env.E2E_URL ?? "http://localhost:3000").origin },
      data: Buffer.from(caso[2].bytes),
    });
    expect(envio.status()).toBe(404);
  } finally {
    await outra.close();
  }

  // O dono, mas com a requisição vinda de outro site (CSRF): recusada antes de olhar a sessão.
  const forjada = await page.request.post(`/api/autos/importacoes/${importacaoId}/arquivos`, {
    headers: { "Content-Type": "application/pdf", Origin: "https://site-malicioso.example" },
    data: Buffer.from(caso[2].bytes),
  });
  expect(forjada.status()).toBe(403);
});

test("a investigação levanta os sinais dos autos e registra a decisão do advogado", async ({ page }) => {
  await page.goto(`/painel/autos/${processoId}`);
  await expect(page.getByRole("heading", { name: "Investigação dos autos" })).toBeVisible();

  // A varredura roda quando uma versão termina de ser lida; o botão força uma nova.
  await page.getByRole("button", { name: "Procurar sinais agora" }).click();
  const dupla = page.getByRole("listitem").filter({ hasText: /R\$ 60\.000,00 no lote R-17 aparece em \d+ documentos/ });
  await expect(dupla).toBeVisible();
  await expect(dupla.getByText(/Conciliar lote, fatura e data-base/)).toBeVisible();
  await expect(dupla.getByText(/Fica refutado se os documentos tratarem de obrigações distintas/)).toBeVisible();
  await expect(dupla.getByRole("link", { name: /fls\. 21/ })).toBeVisible();
  await expect(page.getByRole("listitem").filter({ hasText: "volume-02-retificado.pdf repete páginas de" })).toBeVisible();

  // A decisão é do advogado, com justificativa, e o sinal não é apagado.
  await dupla.getByRole("button", { name: "Registrar o que você conferiu" }).click();
  await dupla.getByRole("textbox").fill("Conferido no original: a planilha lança o crédito em rubrica própria, sem conciliação com a fatura.");
  await dupla.getByRole("button", { name: "Confirmar", exact: true }).click();
  await expect(dupla.getByText("confirmado")).toBeVisible();
  await expect(dupla.getByText(/Conferido no original: a planilha lança o crédito/)).toBeVisible();

  const { rows } = await banco().query<{ estado: string; decidido: string | null }>(
    "select estado, decidido_por::text as decidido from autos_achados where processo_id = $1 and detector = 'valor_repetido_no_identificador'",
    [processoId],
  );
  expect(rows[0]).toMatchObject({ estado: "confirmado" });
  expect(rows[0].decidido).not.toBeNull();
});

test("a questão jurídica entra na fila com polo, rito e ato, e a análise nasce atrelada a um corte", async ({ page }) => {
  const pergunta = "A transferência de R$ 60.000,00 do lote R-17 quita parte do saldo cobrado?";
  await page.goto(`/painel/autos/${processoId}`);
  await expect(page.getByRole("heading", { name: "Questões jurídicas" })).toBeVisible();
  await page.getByRole("button", { name: "Fazer uma pergunta jurídica sobre estes autos" }).click();
  await page.getByLabel("Questão jurídica").fill(pergunta);
  await page.getByLabel("Quem você representa").selectOption("reu");
  await page.getByLabel("Ato em exame (para questões de via e prazo)").selectOption("sentenca");
  await page.getByRole("button", { name: "Analisar" }).click();

  // A análise roda em segundo plano (fila de IA); a questão já aparece na lista.
  const naLista = page.getByRole("link").filter({ hasText: pergunta });
  await expect(naLista).toBeVisible();
  await expect(naLista.getByText(/Representando a ré · Procedimento comum cível · sentença/)).toBeVisible();

  const { rows } = await banco().query<{ polo: string; rito: string; ato: string; corte: Date; status: string; analises: number }>(
    `select q.polo, q.rito, q.ato, a.corte, a.status, count(*) over () as analises
       from autos_questoes q join autos_analises a on a.questao_id = q.id
      where q.processo_id = $1 and q.pergunta = $2`,
    [processoId, pergunta],
  );
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({ polo: "reu", rito: "Procedimento comum cível", ato: "sentenca" });
  // O corte é o instante do pedido: a análise responde sobre os autos como eram conhecidos então.
  expect(rows[0].corte.getTime()).toBeLessThanOrEqual(Date.now());

  await naLista.click();
  await expect(page.getByRole("heading", { name: pergunta })).toBeVisible();
  await expect(page.getByText(/representando a ré · Procedimento comum cível · sentença/)).toBeVisible();
  // Com a IA no ar, a análise fica em andamento; sem ela, a falha é dita na tela.
  await expect(page.getByText(/Na fila|Em andamento|O processamento parou|IA|indisponível/).first()).toBeVisible();

  // Excluir a questão leva de volta ao dossiê e tira a tarefa da fila (o item deixa de existir).
  page.once("dialog", (d) => d.accept());
  await page.getByRole("button", { name: "Excluir" }).click();
  await expect(page.getByRole("heading", { name: "Questões jurídicas" })).toBeVisible();
  await expect(page.getByRole("link").filter({ hasText: pergunta })).toHaveCount(0);
});

test("excluir os autos apaga páginas, recibos e os originais do armazenamento", async ({ page }) => {
  const userId = await idDaConta();
  const pasta = path.join(RAIZ_OBJETOS, "autos", userId, processoId);
  expect(existsSync(pasta)).toBe(true);

  await page.goto(`/painel/autos/${processoId}`);
  page.once("dialog", (d) => void d.accept());
  await page.getByRole("button", { name: "Excluir os autos" }).click();
  await expect(page).toHaveURL(/\/painel\/autos$/);

  const { rows } = await banco().query<{ n: number }>(
    "select (select count(*) from autos_paginas where processo_id = $1) + (select count(*) from autos_arquivos where processo_id = $1) as n",
    [processoId],
  );
  expect(Number(rows[0].n)).toBe(0);
  expect(existsSync(pasta)).toBe(false);
  // O processo continua (os prazos dependem dele).
  const { rows: processo } = await banco().query("select 1 from processos where id = $1", [processoId]);
  expect(processo.length).toBe(1);
});
