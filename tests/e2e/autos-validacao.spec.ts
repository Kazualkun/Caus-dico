import { expect, test } from "@playwright/test";
import {
  classificarConsequencia,
  conferirCabimento,
  contarPorConsequencia,
  estadoDaAfirmacao,
  onusDoFato,
  onusEhNosso,
  VIAS,
} from "../../src/lib/autos/juridico";
import { CRITERIOS, decidir, erroMaterial } from "../../src/lib/autos/criterios";
import { conferirAfirmacoes, conferirVia, contarEstados, piorEstado, type AfirmacaoBruta, type PaginaConferida } from "../../src/lib/autos/verificacao";
import { consultasDaPergunta, exatosDaPergunta, palavrasDaPergunta } from "../../src/lib/autos/consulta";

/*
 * Regras da validação jurídica (Causídico 2.0 · Etapa 3, p. 83 do estudo):
 * conferência de fonte, data, valor, identificador, folha, ônus e cabimento;
 * classificação dos erros materiais por consequência; critérios de bloqueio e
 * de abstenção. Tudo determinístico, sem IA e sem banco: é esta camada que
 * decide o destino de uma análise, e não o modelo.
 */

const CORTE = new Date("2026-12-01T12:00:00Z");

const pagina = (p: Partial<PaginaConferida> & { paginaId: number }): PaginaConferida => ({
  arquivoNome: "volume-02.pdf",
  numero: 8,
  folha: "21",
  estado: "legivel",
  texto: "",
  ...p,
});

const COMPROVANTE = pagina({
  paginaId: 101,
  folha: "21",
  texto:
    "fls. 21\nCOMPROVANTE DE TRANSFERÊNCIA BANCÁRIA\nBanco Gama S.A. – Agência 0001 – Conta corrente 12345-6\nValor: R$ 60.000,00 · Lote R-17 · Data da operação: 18/03/2026\nFavorecido: Construtora Alfa Ltda.",
});
const SENTENCA = pagina({
  paginaId: 102,
  numero: 1,
  folha: "36",
  arquivoNome: "volume-03.pdf",
  texto: "fls. 36\nSENTENÇA\nAcolho a manifestação do réu de fls. 30 quanto à rubrica de abatimento. A imputação depende de conciliação.",
});
const ESCANEADA = pagina({ paginaId: 103, folha: "24", estado: "aguarda_ocr", texto: "fls. 24" });

const AUTOS = new Map<number, PaginaConferida>([
  [COMPROVANTE.paginaId, COMPROVANTE],
  [SENTENCA.paginaId, SENTENCA],
  [ESCANEADA.paginaId, ESCANEADA],
]);

const afirmacao = (a: Partial<AfirmacaoBruta>): AfirmacaoBruta => ({
  texto: "O comprovante registra a transferência do lote R-17.",
  paginas: [COMPROVANTE.paginaId],
  trecho: "Valor: R$ 60.000,00 · Lote R-17",
  tipoFato: "extintivo",
  onus: "reu",
  essencial: true,
  dataDoFato: null,
  ...a,
});

/** Conferência de uma afirmação só, com os autos de teste. */
const conferir = (a: Partial<AfirmacaoBruta>, opcoes: { foraDoEscopo?: Set<number> } = {}) =>
  conferirAfirmacoes({ afirmacoes: [afirmacao(a)], paginas: AUTOS, polo: "reu", corte: CORTE, ...opcoes });

const tipos = (r: ReturnType<typeof conferir>) => r.erros.map((e) => e.tipo).sort();

// ---------------------------------------------------------------------------

test.describe("ônus da prova (CPC, art. 373)", () => {
  test("fato constitutivo é do autor; impeditivo, modificativo e extintivo são do réu", () => {
    expect(onusDoFato("constitutivo")).toMatchObject({ de: "autor", dispositivo: "CPC, art. 373, I" });
    for (const tipo of ["impeditivo", "modificativo", "extintivo"] as const) {
      expect(onusDoFato(tipo)).toMatchObject({ de: "reu", dispositivo: "CPC, art. 373, II" });
    }
  });
  test("questão processual não se distribui pelo art. 373", () => {
    expect(onusDoFato("processual").de).toBe("nenhum");
  });
  test("o ônus do pagamento é de quem alega o pagamento", () => {
    expect(onusEhNosso("extintivo", "reu")).toBe(true);
    expect(onusEhNosso("extintivo", "autor")).toBe(false);
    expect(onusEhNosso("constitutivo", "autor")).toBe(true);
  });
});

test.describe("cabimento e prazo", () => {
  test("apelação cabe da sentença, em 15 dias úteis", () => {
    const r = conferirCabimento({ ato: "sentenca", via: "apelação", prazoDias: 15, rito: "Procedimento comum cível" });
    expect(r.estado).toBe("confere");
  });
  test("apelação não cabe de decisão interlocutória, e a resposta diz o que cabe", () => {
    const r = conferirCabimento({ ato: "decisao_interlocutoria", via: "apelação", prazoDias: 15 });
    expect(r.estado).toBe("incabivel");
    if (r.estado === "incabivel") expect(r.cabiveis).toContain("agravo de instrumento");
  });
  test("embargos de declaração são de 5 dias, não 15", () => {
    const r = conferirCabimento({ ato: "sentenca", via: "embargos de declaração", prazoDias: 15 });
    expect(r.estado).toBe("prazo_divergente");
    if (r.estado === "prazo_divergente") expect(r.via.prazoDias).toBe(5);
  });
  test("dos despachos não cabe recurso", () => {
    expect(conferirCabimento({ ato: "despacho", via: "agravo de instrumento" }).estado).toBe("incabivel");
  });
  test("via fora da tabela e rito fora do alcance não viram erro: viram conferência humana", () => {
    expect(conferirCabimento({ ato: "sentenca", via: "recurso inominado" }).estado).toBe("fora_do_alcance");
    expect(conferirCabimento({ ato: "sentenca", via: "apelação", rito: "Juizado Especial Cível" }).estado).toBe("fora_do_alcance");
  });
  test("caixa e acentuação não mudam a conferência", () => {
    expect(conferirCabimento({ ato: "sentenca", via: "APELACAO", prazoDias: 15 }).estado).toBe("confere");
  });
  test("toda via da tabela tem dispositivo e condição escritos", () => {
    for (const v of VIAS) {
      expect(v.dispositivo).toMatch(/CPC|CF/);
      expect(v.condicao.length).toBeGreaterThan(20);
      expect(v.prazoDias).toBeGreaterThan(0);
    }
  });
  test("via incabível e prazo divergente entram como erro que muda o resultado", () => {
    expect(conferirVia({ ato: "decisao_interlocutoria", via: "apelação" }).erros[0]).toMatchObject({
      tipo: "via_incabivel",
      consequencia: "muda_o_resultado",
    });
    expect(conferirVia({ ato: "sentenca", via: "embargos de declaração", prazoDias: 15 }).erros[0]).toMatchObject({
      tipo: "prazo_divergente",
      consequencia: "muda_o_resultado",
    });
  });
});

test.describe("conferência da fonte", () => {
  test("afirmação com página citada e trecho na página fica verificada", () => {
    const r = conferir({});
    expect(r.erros).toEqual([]);
    expect(r.conferidas[0].estado).toBe("verificado");
    expect(r.conferidas[0].transcricaoLocalizada).toBe(true);
    expect(r.conferidas[0].ancoras[0]).toMatchObject({ folha: "21", numero: 8 });
  });
  test("acento, caixa e quebra de linha não atrapalham a transcrição", () => {
    const r = conferir({ trecho: "comprovante   de transferencia\nBANCÁRIA" });
    expect(r.erros).toEqual([]);
  });
  test("transcrição que não está na página é erro que muda o resultado", () => {
    const r = conferir({ trecho: "Declaro aceitos os serviços da etapa 3, sem ressalvas" });
    expect(tipos(r)).toEqual(["transcricao_nao_encontrada"]);
    expect(r.erros[0].consequencia).toBe("muda_o_resultado");
    expect(r.conferidas[0].estado).toBe("divergente");
  });
  test("transcrição curta demais não é conferível", () => {
    expect(tipos(conferir({ trecho: "R$ 60" }))).toEqual(["transcricao_nao_encontrada"]);
  });
  test("afirmação sem página citada não tem fonte", () => {
    const r = conferir({ paginas: [] });
    expect(tipos(r)).toEqual(["sem_pagina_citada"]);
    expect(r.conferidas[0].estado).toBe("sem_fonte");
  });
  test("página que não existe no corte e página de outro processo são erros diferentes", () => {
    expect(tipos(conferir({ paginas: [99999] }))).toEqual(["pagina_inexistente"]);
    const r = conferir({ paginas: [777] }, { foraDoEscopo: new Set([777]) });
    expect(tipos(r)).toEqual(["pagina_fora_do_escopo"]);
    // Fonte fora do escopo é grave mesmo em afirmação acessória.
    expect(classificarConsequencia("pagina_fora_do_escopo", false)).toBe("muda_o_resultado");
  });
  test("página que aguarda OCR depende de revisão", () => {
    const r = conferir({ paginas: [ESCANEADA.paginaId], trecho: "qualquer transcrição longa o bastante" });
    expect(tipos(r)).toContain("pagina_sem_leitura");
    expect(r.conferidas[0].estado).toBe("depende_de_revisao");
  });
});

test.describe("conferência de números, datas e folhas", () => {
  test("valor com dígito perdido é erro que muda o resultado", () => {
    const r = conferir({ texto: "O comprovante registra transferência de R$ 6.000,00 do lote R-17." });
    expect(tipos(r)).toEqual(["valor_divergente"]);
    expect(r.erros[0].consequencia).toBe("muda_o_resultado");
    expect(r.erros[0].detalhe).toContain("R$ 6.000,00");
  });
  test("o mesmo valor escrito de outro jeito não é divergência", () => {
    expect(conferir({ texto: "transferência de R$60.000,00 do lote R-17" }).erros).toEqual([]);
  });
  test("identificador que não está na página é erro de fundamento", () => {
    const r = conferir({ texto: "O comprovante registra o lote R-18." });
    expect(tipos(r)).toEqual(["identificador_divergente"]);
    expect(r.erros[0].consequencia).toBe("muda_o_fundamento");
  });
  test("data que não está na página não se sustenta", () => {
    const r = conferir({ dataDoFato: "2026-08-18" });
    expect(tipos(r)).toEqual(["data_sem_fonte"]);
    expect(r.erros[0].consequencia).toBe("muda_o_fundamento");
  });
  test("data que está na página confere", () => {
    expect(conferir({ dataDoFato: "2026-03-18" }).erros).toEqual([]);
  });
  test("data posterior ao corte usado é erro que muda o resultado", () => {
    const antes = new Date("2026-02-01T00:00:00Z");
    const r = conferirAfirmacoes({ afirmacoes: [afirmacao({ dataDoFato: "2026-03-18" })], paginas: AUTOS, polo: "reu", corte: antes });
    expect(r.erros.map((e) => e.tipo)).toEqual(["data_posterior_ao_corte"]);
    expect(r.erros[0].consequencia).toBe("muda_o_resultado");
  });
  test("folha citada que a página cita no texto confere; outra folha não", () => {
    const comCitacao = conferirAfirmacoes({
      afirmacoes: [afirmacao({ paginas: [SENTENCA.paginaId], texto: "A sentença acolheu a manifestação de fls. 30.", trecho: "Acolho a manifestação do réu de fls. 30", tipoFato: "processual", onus: "nenhum" })],
      paginas: AUTOS,
      polo: "reu",
      corte: CORTE,
    });
    expect(comCitacao.erros).toEqual([]);
    const outra = conferir({ texto: "O comprovante está em fls. 99." });
    expect(tipos(outra)).toEqual(["folha_divergente"]);
    // Âncora errada com fundamento certo muda a forma, não o resultado.
    expect(outra.erros[0].consequencia).toBe("muda_a_forma");
  });
});

test.describe("ônus conferido contra a regra legal", () => {
  test("ônus de fato extintivo atribuído ao autor é erro que muda o resultado", () => {
    const r = conferir({ onus: "autor" });
    expect(tipos(r)).toEqual(["onus_no_polo_errado"]);
    expect(r.erros[0].consequencia).toBe("muda_o_resultado");
    expect(r.erros[0].detalhe).toContain("art. 373, II");
  });
  test("a regra legal vale mesmo quando o modelo acerta por outro caminho", () => {
    expect(conferir({ tipoFato: "processual", onus: "nenhum" }).erros).toEqual([]);
  });
});

test.describe("erros materiais classificados por consequência", () => {
  test("o mesmo defeito pesa diferente em afirmação essencial e acessória", () => {
    expect(classificarConsequencia("transcricao_nao_encontrada", true)).toBe("muda_o_resultado");
    expect(classificarConsequencia("transcricao_nao_encontrada", false)).toBe("muda_o_fundamento");
    expect(classificarConsequencia("folha_divergente", false)).toBe("imaterial");
  });
  test("o estado da afirmação sai dos defeitos encontrados", () => {
    expect(estadoDaAfirmacao([])).toBe("verificado");
    expect(estadoDaAfirmacao([{ tipo: "sem_pagina_citada", consequencia: "muda_o_resultado" }])).toBe("sem_fonte");
    expect(estadoDaAfirmacao([{ tipo: "pagina_sem_leitura", consequencia: "muda_o_fundamento" }])).toBe("depende_de_revisao");
    expect(estadoDaAfirmacao([{ tipo: "folha_divergente", consequencia: "imaterial" }])).toBe("imaterial");
    expect(estadoDaAfirmacao([{ tipo: "valor_divergente", consequencia: "muda_o_resultado" }])).toBe("divergente");
  });
  test("a contagem por consequência é o denominador do relatório", () => {
    const erros = [
      erroMaterial({ tipo: "valor_divergente", essencial: true, afirmacao: 0, detalhe: "" }),
      erroMaterial({ tipo: "data_sem_fonte", essencial: true, afirmacao: 1, detalhe: "" }),
      erroMaterial({ tipo: "folha_divergente", essencial: false, afirmacao: 2, detalhe: "" }),
    ];
    expect(contarPorConsequencia(erros)).toEqual({ muda_o_resultado: 1, muda_o_fundamento: 1, muda_a_forma: 0, imaterial: 1 });
  });
  test("o auditor de IA só agrava o estado da conferência", () => {
    expect(piorEstado("verificado", "divergente")).toBe("divergente");
    expect(piorEstado("sem_fonte", "verificado")).toBe("sem_fonte");
    expect(piorEstado("divergente", "depende_de_revisao")).toBe("divergente");
  });
  test("a contagem de estados fecha com as afirmações", () => {
    const r = conferirAfirmacoes({
      afirmacoes: [afirmacao({}), afirmacao({ paginas: [] })],
      paginas: AUTOS,
      polo: "reu",
      corte: CORTE,
    });
    expect(contarEstados(r.conferidas)).toMatchObject({ verificado: 1, sem_fonte: 1 });
  });
});

test.describe("critérios de bloqueio e de abstenção", () => {
  const base = {
    erros: [],
    afirmacoes: [{ essencial: true, estado: "verificado" as const }],
    escopo: { paginas: 50, semLeitura: 0, emRevisao: 0 },
    documentosAusentes: [],
    leiturasDefensaveis: false,
    dependeDeFatoPosteriorAoCorte: false,
  };

  test("sem erro e com base documental, a análise é respondida", () => {
    expect(decidir(base).decisao).toBe("respondida");
  });
  test("erro que muda o resultado bloqueia (B1)", () => {
    const r = decidir({ ...base, erros: [erroMaterial({ tipo: "valor_divergente", essencial: true, afirmacao: 0, detalhe: "valor" })] });
    expect(r.decisao).toBe("bloqueada");
    expect(r.acionados.map((a) => a.id)).toEqual(["B1"]);
  });
  test("erro que muda só o fundamento não bloqueia", () => {
    const r = decidir({ ...base, erros: [erroMaterial({ tipo: "data_sem_fonte", essencial: true, afirmacao: 0, detalhe: "data" })] });
    expect(r.decisao).toBe("respondida");
  });
  test("fonte fora do escopo bloqueia por si (B2)", () => {
    const r = decidir({ ...base, erros: [erroMaterial({ tipo: "pagina_fora_do_escopo", essencial: false, afirmacao: 0, detalhe: "outro processo" })] });
    expect(r.acionados.map((a) => a.id)).toEqual(["B2"]);
  });
  test("via ou prazo divergente bloqueia a parte processual (B3)", () => {
    const r = decidir({ ...base, erros: [erroMaterial({ tipo: "via_incabivel", essencial: true, afirmacao: -1, detalhe: "apelação" })] });
    expect(r.acionados.map((a) => a.id)).toEqual(["B3"]);
  });
  test("cobertura insuficiente no escopo bloqueia (B4)", () => {
    const porPagina = decidir({ ...base, erros: [erroMaterial({ tipo: "pagina_sem_leitura", essencial: true, afirmacao: 0, detalhe: "aguarda OCR" })] });
    expect(porPagina.acionados.map((a) => a.id)).toContain("B4");
    const porProporcao = decidir({ ...base, escopo: { paginas: 50, semLeitura: 6, emRevisao: 0 } });
    expect(porProporcao.acionados.map((a) => a.id)).toContain("B4");
    const pouco = decidir({ ...base, escopo: { paginas: 50, semLeitura: 2, emRevisao: 2 } });
    expect(pouco.decisao).toBe("respondida");
  });
  test("sem afirmação essencial verificada, o sistema se abstém (A1)", () => {
    const r = decidir({ ...base, afirmacoes: [{ essencial: true, estado: "divergente" }] });
    expect(r.decisao).toBe("abstida");
    expect(r.acionados.map((a) => a.id)).toEqual(["A1"]);
  });
  test("documento esperado ausente, duas leituras defensáveis e fato posterior ao corte levam à abstenção", () => {
    expect(decidir({ ...base, documentosAusentes: ["Folha 99 citada e não localizada"] }).acionados.map((a) => a.id)).toEqual(["A2"]);
    expect(decidir({ ...base, leiturasDefensaveis: true }).acionados.map((a) => a.id)).toEqual(["A3"]);
    expect(decidir({ ...base, dependeDeFatoPosteriorAoCorte: true }).acionados.map((a) => a.id)).toEqual(["A4"]);
  });
  test("bloqueio vence abstenção, e todos os critérios ficam registrados", () => {
    const r = decidir({
      ...base,
      erros: [erroMaterial({ tipo: "transcricao_nao_encontrada", essencial: true, afirmacao: 0, detalhe: "trecho" })],
      afirmacoes: [{ essencial: true, estado: "divergente" }],
      leiturasDefensaveis: true,
    });
    expect(r.decisao).toBe("bloqueada");
    expect(r.acionados.map((a) => a.id).sort()).toEqual(["A1", "A3", "B1"]);
  });
  test("todo critério tem responsável, alcance, evidência de correção e condição de retomada", () => {
    expect(CRITERIOS.length).toBeGreaterThanOrEqual(8);
    for (const c of CRITERIOS) {
      expect(c.id).toMatch(/^[AB]\d$/);
      for (const campo of [c.quando, c.responsavel, c.alcance, c.evidencia, c.retomada]) {
        expect(campo.length).toBeGreaterThan(20);
      }
    }
  });
});

test.describe("a pergunta vira consultas da busca", () => {
  test("palavras de conteúdo, sem as vazias e sem repetir", () => {
    expect(palavrasDaPergunta("A transferência de R$ 60.000,00 quita parte do saldo cobrado?")).toEqual([
      "transferencia",
      "quita",
      "parte",
      "saldo",
      "cobrado",
    ]);
  });
  test("valores, datas, códigos e número CNJ saem como sequência exata", () => {
    expect(exatosDaPergunta("pagamento de R$ 60.000,00 no lote R-17 em 18/03/2026")).toEqual(["R$ 60.000,00", "R-17", "18/03/2026"]);
    expect(exatosDaPergunta("o processo 0001234-56.2026.8.26.0114")).toEqual(["0001234-56.2026.8.26.0114"]);
  });
  test("a consulta larga liga as palavras por ou (a busca ligaria por e, e não acharia nada)", () => {
    const [larga, ...exatos] = consultasDaPergunta("Qual o valor do comprovante do lote R-17?");
    expect(larga).toBe("valor or comprovante or lote");
    expect(exatos).toEqual(["R-17"]);
  });
  test("pergunta sem palavra de conteúdo não gera consulta larga", () => {
    expect(consultasDaPergunta("e se não?")).toEqual([]);
  });
});
