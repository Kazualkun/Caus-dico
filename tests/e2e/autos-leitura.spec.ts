import { expect, test } from "@playwright/test";
import {
  classificarOcr,
  classificarPagina,
  compararCriticos,
  detectarCarimbos,
  hashDoTexto,
  pareceSerPdf,
  qualidadeDoTexto,
  textoUtil,
  tokensCriticos,
} from "../../src/lib/autos/classificacao";
import { extrairMencoes, fundirPorPosicao } from "../../src/lib/autos/mencoes";

/*
 * Regras puras da leitura dos autos (Causídico 2.0 · M01): carimbos de folha e
 * do PJe, estado de cada página e impressão digital do conteúdo.
 */

test.describe("carimbos da página", () => {
  const casos: [string, string | null, string | null][] = [
    ["fls. 401\nPETIÇÃO INICIAL", "401", null],
    ["Texto da página\nfls. 0957", "957", null],
    ["Fls. 12", "12", null],
    ["fl. 3", "3", null],
    ["folhas 88", "88", null],
    // "fls." no meio da frase não é carimbo
    ["conforme fls. 401 dos autos, o réu", null, null],
    ["Documento assinado\nNum. 12345678 - Pág. 3\nAssinado eletronicamente", null, "Num. 12345678 - Pág. 3"],
    ["Num. 9876543 - Pag. 12", null, "Num. 9876543 - Pág. 12"],
  ];
  for (const [texto, folha, documentoTribunal] of casos) {
    test(JSON.stringify(texto), () => {
      expect(detectarCarimbos(texto)).toEqual({ folha, documentoTribunal });
    });
  }
});

test.describe("estado da página", () => {
  const corpo = "O réu cita o relato do gestor ouvido em audiência e vincula a dedução de R$ 60.000,00 a uma rubrica alternativa.";

  test("texto nativo de qualidade é legível", () => {
    expect(classificarPagina({ texto: `fls. 9\n${corpo}`, temImagem: false })).toEqual({ estado: "legivel", qualidade: 100 });
  });
  test("imagem com só o carimbo como texto aguarda OCR", () => {
    expect(classificarPagina({ texto: "fls. 401", temImagem: true }).estado).toBe("aguarda_ocr");
  });
  test("sem imagem e só o carimbo é página sem conteúdo", () => {
    expect(classificarPagina({ texto: "fls. 402", temImagem: false }).estado).toBe("vazia");
  });
  test("símbolos no lugar das letras vão para revisão", () => {
    const r = classificarPagina({ texto: "¤¦©¬ ®¯±² ³¶·¸ ¹¼½¾ ×÷¤¦ ©¬®¯ ±²³¶ ·¸¹¼ ½¾×÷ ¤¦©¬ Rec", temImagem: false });
    expect(r.estado).toBe("suspeita");
    expect(r.qualidade).toBeLessThan(80);
  });
  test("imagem com texto de verdade (assinatura sobre documento) é legível", () => {
    expect(classificarPagina({ texto: corpo, temImagem: true }).estado).toBe("legivel");
  });
  test("acentos, ordinais e símbolos jurídicos contam como plausíveis", () => {
    expect(qualidadeDoTexto("Cláusula 7ª – Do aceite. Art. 5º, § 2º: “prazo” de 10 dias (R$ 1.000,00).")).toBe(100);
  });
});

test.describe("impressão digital do conteúdo", () => {
  test("ignora carimbo, espaços e caixa: a mesma página em outro volume tem o mesmo hash", () => {
    const a = hashDoTexto("fls. 30\nO gestor afirmou que o aceite foi anterior.");
    const b = hashDoTexto("fls. 412\n  O GESTOR afirmou que o aceite\nfoi anterior.  ");
    expect(a).not.toBeNull();
    expect(a).toBe(b);
  });
  test("conteúdo diferente, hash diferente", () => {
    expect(hashDoTexto("Valor: R$ 60.000,00")).not.toBe(hashDoTexto("Valor: R$ 6.000,00"));
  });
  test("página só com carimbo não tem hash", () => {
    expect(hashDoTexto("fls. 7")).toBeNull();
    expect(textoUtil("fls. 7\nNum. 1234567 - Pág. 1")).toBe("");
  });
});

test("assinatura de PDF", () => {
  expect(pareceSerPdf(Buffer.from("%PDF-1.7\n..."))).toBe(true);
  expect(pareceSerPdf(Buffer.from("PK\u0003\u0004 docx"))).toBe(false);
});

test.describe("OCR seletivo: campos críticos e segunda leitura", () => {
  test("acha valores, datas, número CNJ e números longos, sem contar duas vezes o mesmo trecho", () => {
    const texto = "Valor: R$ 60.000,00 · Lote R-17 · Data: 18/03 · Processo 0001234-56.2026.8.26.0114 · Conta 12345-6";
    expect(tokensCriticos(texto)).toEqual(["R$60.000,00", "18/03", "0001234-56.2026.8.26.0114", "12345-6"]);
  });
  test("uma data lida de dois jeitos é divergência, com as duas versões", () => {
    expect(compararCriticos(["13/08/2026", "R$60.000,00"], ["18/08/2026", "R$60.000,00"])).toEqual({
      divergente: true,
      soPrimeira: ["13/08/2026"],
      soSegunda: ["18/08/2026"],
    });
  });
  test("repetição conta: um valor que some numa das leituras é divergência", () => {
    expect(compararCriticos(["R$10,00", "R$10,00"], ["R$10,00"]).divergente).toBe(true);
    expect(compararCriticos(["R$10,00", "05/03"], ["05/03", "R$10,00"]).divergente).toBe(false);
  });
  test("estado depois do OCR", () => {
    const texto = "CERTIDÃO DE PUBLICAÇÃO. Certifico que a decisão foi disponibilizada no Diário de Justiça Eletrônico em 13/08/2026.";
    expect(classificarOcr({ texto, confianca: 92, divergente: false }).estado).toBe("legivel");
    expect(classificarOcr({ texto, confianca: 50, divergente: false }).estado).toBe("suspeita");
    expect(classificarOcr({ texto, confianca: 95, divergente: true }).estado).toBe("suspeita");
    expect(classificarOcr({ texto: "fls. 23\n| —", confianca: 30, divergente: false }).estado).toBe("vazia");
  });
});

test.describe("menções e relações entre páginas", () => {
  const chaves = (texto: string) => extrairMencoes(texto).map((m) => `${m.tipo}:${m.chave}`);

  test("valor, data, identificador rotulado e código, com chave normalizada", () => {
    expect(chaves("Valor: R$ 60.000,00 · Lote R-17 · Data da operação: 18/03 · Identificador da operação: TRF-2026-0318-R17")).toEqual([
      "valor:6000000",
      "identificador:lote:R-17",
      "identificador:codigo:TRF-2026-0318-R17",
    ]);
  });
  test("a mesma quantia escrita de jeitos diferentes tem a mesma chave", () => {
    expect(chaves("R$ 60.000,00")).toEqual(chaves("R$60.000,00"));
    expect(chaves("R$ 1.234,50")).toEqual(["valor:123450"]);
  });
  test("datas completas (numéricas e por extenso) viram ISO; datas sem ano ficam de fora", () => {
    expect(chaves("em 13/08/2026, e em 05/03")).toEqual(["data:2026-08-13"]);
    expect(chaves("Campinas, 10 de fevereiro de 2026.")).toEqual(["data:2026-02-10"]);
    expect(chaves("31/02/2026")).toEqual([]);
  });
  test("número CNJ não vira data nem identificador", () => {
    expect(chaves("Processo 0001234-56.2026.8.26.0114")).toEqual(["processo:00012345620268260114"]);
  });
  test("citação de folha, com intervalo curto; o carimbo da própria página não é citação", () => {
    expect(chaves("fls. 30\nO réu cita o relato do gestor (fls. 14) e os documentos de fls. 150/152.")).toEqual([
      "folha:14",
      "folha:150",
      "folha:151",
      "folha:152",
    ]);
  });
  test("rótulo sem número não é identificador", () => {
    expect(chaves("contrato de prestação de serviços")).toEqual([]);
  });
  test("fusão por posição: quem aparece nas duas listas sobe; a ordem de cada lista conta", () => {
    const fundido = fundirPorPosicao([
      [1, 2, 3],
      [4, 2, 5],
    ]);
    expect(fundido[0].id).toBe(2);
    expect(fundido[0].listas).toEqual([0, 1]);
    expect(fundido.map((f) => f.id).slice(1, 3)).toEqual([1, 4]);
  });
});
