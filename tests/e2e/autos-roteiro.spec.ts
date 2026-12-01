import { expect, test } from "@playwright/test";
import { banco, contas, sessao } from "./apoio";

/*
 * Roteiro do rito e andamento do caso na tela (Causídico 2.0 · Etapa 4). Não
 * precisa dos autos lidos nem da IA: o roteiro existe desde o primeiro dia do
 * caso, e é isso que este teste cobre — as 14 exigências, a decisão do advogado
 * com justificativa e o tempo ativo declarado, que é a medida do piloto.
 */

test.use({ storageState: sessao("assinante") });
test.describe.configure({ mode: "serial" });

const TITULO = "Teste automatizado do roteiro — contestação cível";

async function limpar() {
  const { rows } = await banco().query<{ id: string }>("select id from users where email = $1", [contas().assinante.email]);
  await banco().query("delete from processos where user_id = $1 and titulo = $2", [rows[0].id, TITULO]);
}

test.beforeAll(limpar);
test.afterAll(limpar);

let processoId = "";

test("o roteiro da contestação abre com as exigências do rito e o caso ainda sem marcos", async ({ page }) => {
  await page.goto("/painel/autos");
  await page.getByLabel("Processo", { exact: true }).selectOption("novo");
  await page.getByLabel("Nome do processo").fill(TITULO);
  await page.getByRole("button", { name: "Abrir os autos" }).click();
  await expect(page).toHaveURL(/\/painel\/autos\/[0-9a-f-]{36}$/);
  processoId = page.url().split("/").pop()!;

  await page.goto(`/painel/autos/${processoId}/rito`);
  await expect(page.getByRole("heading", { name: "Contestação cível (procedimento comum)" })).toBeVisible();
  await expect(page.getByText("0 de 14 itens registrados")).toBeVisible();

  // Cada exigência aparece com o dispositivo e a consequência de ficar de fora.
  const prazo = page.getByRole("listitem").filter({ hasText: "C01 · Prazo de 15 dias úteis" });
  await expect(prazo).toBeVisible();
  await expect(prazo.getByText("CPC, arts. 335, 219 e 231")).toBeVisible();
  await expect(prazo.getByText(/revelia/)).toBeVisible();
  await expect(page.getByRole("listitem").filter({ hasText: "C09 · Impugnação específica" })).toBeVisible();
  await expect(page.getByRole("listitem").filter({ hasText: "C14 · Reconvenção" })).toBeVisible();

  // Os marcos do caso existem desde o começo, vazios: o painel diz "ainda não".
  await expect(page.getByRole("heading", { name: "Andamento do caso" })).toBeVisible();
  await expect(page.getByText("Autos chegaram")).toBeVisible();
  await expect(page.getByText("ainda não").first()).toBeVisible();
  await expect(page.getByText(/0 arquivo\(s\), 0 página\(s\)/)).toBeVisible();
});

test("a decisão do advogado em cada item fica registrada, com justificativa", async ({ page }) => {
  await page.goto(`/painel/autos/${processoId}/rito`);
  const prazo = page.getByRole("listitem").filter({ hasText: "C01 · Prazo de 15 dias úteis" });
  await prazo.getByRole("button", { name: "Registrar este item" }).click();

  // Marcar como coberto sem dizer onde não passa: o rastro é o que vale.
  await prazo.getByRole("button", { name: "Marcar como coberto" }).click();
  await expect(prazo.getByText(/vincule uma questão ou um achado, ou escreva onde o item foi coberto/)).toBeVisible();

  await prazo.getByRole("textbox").fill("Citação por AR juntada em 10/11/2026; prazo calculado em Prazos do processo.");
  await prazo.getByRole("button", { name: "Marcar como coberto" }).click();
  await expect(prazo.getByText("coberto", { exact: true })).toBeVisible();
  await expect(prazo.getByText(/Sua anotação: Citação por AR juntada/)).toBeVisible();
  await expect(page.getByText("1 de 14 itens registrados")).toBeVisible();

  // "Não se aplica" exige dizer por quê.
  const reconvencao = page.getByRole("listitem").filter({ hasText: "C14 · Reconvenção" });
  await reconvencao.getByRole("button", { name: "Registrar este item" }).click();
  await reconvencao.getByRole("button", { name: "Não se aplica" }).click();
  await expect(reconvencao.getByText(/Diga em uma linha por que este item não se aplica/)).toBeVisible();
  await reconvencao.getByRole("textbox").fill("O cliente não tem pretensão contra o autor.");
  await reconvencao.getByRole("button", { name: "Não se aplica" }).click();
  await expect(reconvencao.getByText("não se aplica", { exact: true })).toBeVisible();
  await expect(page.getByText("2 de 14 itens registrados")).toBeVisible();

  const { rows } = await banco().query<{ exigencia: string; estado: string; decidido: string | null }>(
    "select exigencia, estado, decidido_por::text as decidido from autos_roteiro where processo_id = $1 order by exigencia",
    [processoId],
  );
  expect(rows).toHaveLength(2);
  expect(rows[0]).toMatchObject({ exigencia: "C01", estado: "atendida" });
  expect(rows[1]).toMatchObject({ exigencia: "C14", estado: "nao_se_aplica" });
  expect(rows[0].decidido).not.toBeNull();
});

test("o tempo ativo declarado é guardado: é com ele que a comparação será feita", async ({ page }) => {
  await page.goto(`/painel/autos/${processoId}/rito`);
  await page.getByLabel("Minutos ativos no caso").fill("180");
  await page.getByLabel(/Sua avaliação/).fill("Dois terços do tempo foi conferir as páginas citadas; a lista de preliminares evitou esquecer o valor da causa.");
  await page.getByRole("button", { name: "Salvar a medida" }).click();
  await expect(page.getByText(/Última anotação:/)).toBeVisible();

  const { rows } = await banco().query<{ minutos: number; observacao: string }>(
    "select minutos_ativos as minutos, observacao from autos_piloto where processo_id = $1",
    [processoId],
  );
  expect(rows[0].minutos).toBe(180);
  expect(rows[0].observacao).toContain("preliminares");

  // Recusa o que não é medida: nem minutos, nem avaliação.
  await page.getByLabel("Minutos ativos no caso").fill("");
  await page.getByLabel(/Sua avaliação/).fill("");
  await page.getByRole("button", { name: "Salvar a medida" }).click();
  await expect(page.getByText(/Informe os minutos ativos ou escreva a sua avaliação/)).toBeVisible();
});
