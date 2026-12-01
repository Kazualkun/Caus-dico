import { expect, test } from "@playwright/test";
import { andamentoDoRoteiro, CONTESTACAO, NOMES_TIPO_EXIGENCIA, ROTEIROS, sugerirMaterial } from "../../src/lib/autos/rito";
import { custoDoDossie, duracaoCurta, latenciaDeRevisao, mediana, percentil } from "../../src/lib/autos/medidas";

/*
 * Roteiro do rito e medidas do caso (Causídico 2.0 · Etapa 4, operação
 * assistida). Regras puras: a lista do que a contestação cível exige, a sugestão
 * de material dos autos (que é ordenação de trabalho, não prova) e as contas de
 * tempo que vão alimentar a comparação com a rotina convencional.
 */

test.describe("roteiro da contestação cível", () => {
  test("cada exigência tem dispositivo, o que conferir e a consequência de ficar de fora", () => {
    expect(CONTESTACAO.length).toBeGreaterThanOrEqual(14);
    for (const e of CONTESTACAO) {
      expect(e.id).toMatch(/^C\d{2}$/);
      expect(e.titulo.length).toBeGreaterThan(10);
      expect(e.dispositivo).toMatch(/CPC|Código Civil|CDC/);
      expect(e.conferir.length).toBeGreaterThan(40);
      expect(e.consequencia.length).toBeGreaterThan(20);
      expect(NOMES_TIPO_EXIGENCIA[e.tipo]).toBeTruthy();
    }
  });

  test("os ids não se repetem e o roteiro do rito é o mesmo objeto", () => {
    expect(new Set(CONTESTACAO.map((e) => e.id)).size).toBe(CONTESTACAO.length);
    expect(ROTEIROS.contestacao_civel).toBe(CONTESTACAO);
  });

  test("o que tranca prazo vem antes do mérito", () => {
    const posicao = (tipo: string) => CONTESTACAO.findIndex((e) => e.tipo === tipo);
    expect(posicao("prazo")).toBeLessThan(posicao("preliminar"));
    expect(posicao("preliminar")).toBeLessThan(posicao("merito"));
    expect(posicao("merito")).toBeLessThan(posicao("prova"));
  });

  test("os itens que a lei faz precluir dizem isso na consequência", () => {
    const prazo = CONTESTACAO.find((e) => e.id === "C01")!;
    expect(prazo.consequencia).toMatch(/revelia/i);
    expect(prazo.dispositivo).toContain("335");
    const impugnacao = CONTESTACAO.find((e) => e.id === "C09")!;
    expect(impugnacao.dispositivo).toContain("341");
    expect(impugnacao.consequencia).toMatch(/presume-se verdadeiro/i);
    const valor = CONTESTACAO.find((e) => e.id === "C07")!;
    expect(valor.consequencia).toMatch(/preclui/i);
    const extintivos = CONTESTACAO.find((e) => e.id === "C10")!;
    expect(extintivos.dispositivo).toContain("373");
  });

  test("as preliminares do art. 337 estão no item e a ressalva do § 5º também", () => {
    const preliminares = CONTESTACAO.find((e) => e.id === "C06")!;
    for (const materia of ["citação", "incompetência", "valor da causa", "inépcia", "litispendência", "coisa julgada", "arbitragem", "legitimidade", "gratuidade"]) {
      expect(preliminares.conferir.toLowerCase()).toContain(materia.toLowerCase());
    }
    expect(preliminares.consequencia).toMatch(/de ofício/i);
    expect(preliminares.consequencia).toMatch(/arbitragem e a incompetência relativa/i);
  });
});

test.describe("sugestão de material dos autos", () => {
  const material = {
    questoes: [
      { id: "11111111-1111-1111-1111-111111111111", texto: "A transferência de R$ 60.000,00 quita parte do saldo? Transferência confirmável, dedução indeterminada.", decisao: "abstida" },
      { id: "22222222-2222-2222-2222-222222222222", texto: "Cabe apelação contra a decisão interlocutória?", decisao: "bloqueada" },
    ],
    achados: [
      { id: 1, texto: "Folha 99 citada e não localizada nos autos", estado: "aberto" },
      { id: 2, texto: "R$ 60.000,00 no lote R-17 aparece em 3 documentos. Conciliar lote, fatura e data-base.", estado: "confirmado" },
    ],
  };

  test("a questão do pagamento é sugerida no item dos fatos extintivos", () => {
    const extintivos = CONTESTACAO.find((e) => e.id === "C10")!;
    const s = sugerirMaterial(extintivos, material);
    expect(s.questoes).toEqual(["11111111-1111-1111-1111-111111111111"]);
    // "quita parte do saldo" e "dedução indeterminada": a tela mostra por que sugeriu.
    expect(s.pistas).toContain("quita");
    expect(s.pistas).toContain("deducao");
  });

  test("casa sem acento e sem caixa", () => {
    const s = sugerirMaterial({ ...CONTESTACAO[0], pistas: ["CITAÇÃO"] }, material);
    expect(s.questoes).toEqual([]);
    const comAchado = sugerirMaterial({ ...CONTESTACAO[0], pistas: ["nao localizada"] }, material);
    expect(comAchado.achados).toEqual([1]);
  });

  test("exigência sem pistas não sugere nada (e não é erro)", () => {
    const semPistas = CONTESTACAO.find((e) => e.id === "C05")!;
    expect(semPistas.pistas).toBeUndefined();
    expect(sugerirMaterial(semPistas, material)).toEqual({ questoes: [], achados: [], pistas: [] });
  });

  test("o item das provas sugere o documento que a investigação não achou", () => {
    const provas = CONTESTACAO.find((e) => e.id === "C13")!;
    expect(sugerirMaterial(provas, material).achados).toContain(1);
  });
});

test.describe("andamento do roteiro", () => {
  test("o que não foi decidido conta como a fazer, e item repetido conta uma vez", () => {
    const r = andamentoDoRoteiro([
      { exigencia: "C01", estado: "atendida" },
      { exigencia: "C01", estado: "pendente" },
      { exigencia: "C07", estado: "nao_se_aplica" },
    ]);
    expect(r.total).toBe(CONTESTACAO.length);
    expect(r.atendida).toBe(1);
    expect(r.nao_se_aplica).toBe(1);
    expect(r.decididos).toBe(2);
    expect(r.pendente).toBe(CONTESTACAO.length - 2);
  });
  test("roteiro vazio é tudo a fazer", () => {
    expect(andamentoDoRoteiro([]).pendente).toBe(CONTESTACAO.length);
  });
});

test.describe("medidas do caso", () => {
  test("mediana e percentil", () => {
    expect(mediana([])).toBeNull();
    expect(mediana([5])).toBe(5);
    expect(mediana([3, 1, 2])).toBe(2);
    expect(mediana([1, 2, 3, 4])).toBe(3);
    expect(percentil([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 90)).toBe(10);
    expect(percentil([], 90)).toBeNull();
  });

  test("latência de revisão: da análise pronta até a primeira decisão humana depois dela", () => {
    const t = (iso: string) => new Date(iso);
    const r = latenciaDeRevisao(
      [t("2026-12-01T10:00:00Z"), t("2026-12-01T12:00:00Z")],
      [t("2026-12-01T09:00:00Z"), t("2026-12-01T10:30:00Z"), t("2026-12-01T11:00:00Z")],
    );
    // A primeira análise foi revisada 30 min depois; a decisão anterior a ela não conta.
    expect(r.amostras).toEqual([30 * 60 * 1000]);
    // A segunda ficou sem revisão: é pendência, não zero.
    expect(r.semRevisao).toBe(1);
  });

  test("análise sem instante de conclusão fica de fora da conta", () => {
    expect(latenciaDeRevisao([null], [new Date()])).toEqual({ amostras: [], semRevisao: 0 });
  });

  test("custo do dossiê: a hora de placa e o token são a mesma coisa cobrada de dois jeitos", () => {
    const precos = { cpuHora: 0.6, gpuHora: 4.5, porMilhaoTokens: 0, moeda: "R$" };
    // Uma hora de leitura na CPU e meia hora de modelo na placa.
    const c = custoDoDossie({ cpuSegundos: 3600, gpuSegundos: 1800, tokens: 0 }, precos);
    expect(c.cpu).toBeCloseTo(0.6, 6);
    expect(c.gpu).toBeCloseTo(2.25, 6);
    expect(c.total).toBeCloseTo(2.85, 6);
    // Com preço por token, o total usa o maior dos dois, que é a conta conservadora.
    const porToken = custoDoDossie({ cpuSegundos: 0, gpuSegundos: 1800, tokens: 1_000_000 }, { ...precos, porMilhaoTokens: 10 });
    expect(porToken.tokens).toBeCloseTo(10, 6);
    expect(porToken.total).toBeCloseTo(10, 6);
    // Sem preços, o custo é zero, nunca um palpite.
    expect(custoDoDossie({ cpuSegundos: 7200, gpuSegundos: 7200, tokens: 9e6 }, { cpuHora: 0, gpuHora: 0, porMilhaoTokens: 0, moeda: "R$" }).total).toBe(0);
  });

  test("duração para a tela", () => {
    expect(duracaoCurta(null)).toBe("—");
    expect(duracaoCurta(-1)).toBe("—");
    expect(duracaoCurta(4500)).toBe("5 s");
    expect(duracaoCurta(90_000)).toBe("2 min");
    expect(duracaoCurta(3 * 3600_000)).toBe("3 h");
    expect(duracaoCurta(80 * 60_000)).toBe("1 h 20 min");
    expect(duracaoCurta(52 * 3600_000)).toBe("2 d 4 h");
  });
});
