import { textoUtil } from "./classificacao";

/*
 * Menções no texto de uma página (Causídico 2.0 · M04, relações entre páginas).
 * Regras puras, testadas em tests/e2e/autos-leitura.spec.ts.
 *
 * Cada menção tem uma chave normalizada, que liga páginas diferentes: "R$ 60.000,00"
 * e "R$60.000,00" viram a mesma chave; "13/08/2026" e "13/8/26" também. As relações
 * que saem daqui são candidatas: o mesmo valor em duas páginas não prova que se
 * trata do mesmo pagamento, só indica onde olhar.
 *
 * Fica de fora o que é ambíguo demais para ligar páginas: datas sem ano ("18/03"),
 * números soltos e nomes de pessoas (homônimos).
 */

export const VERSAO_MENCOES = "mencoes-1";

export type TipoMencao = "valor" | "data" | "identificador" | "processo" | "documento" | "folha";
export type Mencao = { tipo: TipoMencao; chave: string; rotulo: string };

export const NOMES_MENCAO: Record<TipoMencao, string> = {
  valor: "mesmo valor",
  data: "mesma data",
  identificador: "mesmo identificador",
  processo: "mesmo número de processo",
  documento: "mesmo documento do tribunal",
  folha: "citação de folha",
};

const MESES: Record<string, number> = {
  janeiro: 1, fevereiro: 2, março: 3, marco: 3, abril: 4, maio: 5, junho: 6,
  julho: 7, agosto: 8, setembro: 9, outubro: 10, novembro: 11, dezembro: 12,
};

const ROTULOS_IDENTIFICADOR = "lote|fatura|rubrica|protocolo|boleto|nota fiscal|nf-?e?|contrato|aditivo|pedido|ordem de servi[çc]o|conta corrente|conta|ag[êe]ncia|matr[íi]cula|ap[óo]lice";

type Achado = Mencao & { inicio: number; fim: number };

function dataIso(dia: number, mes: number, ano: number) {
  if (ano < 100) ano += ano < 50 ? 2000 : 1900;
  if (mes < 1 || mes > 12 || dia < 1 || dia > 31 || ano < 1900 || ano > 2100) return null;
  const d = new Date(Date.UTC(ano, mes - 1, dia));
  if (d.getUTCMonth() !== mes - 1) return null; // 31/02
  return `${ano}-${String(mes).padStart(2, "0")}-${String(dia).padStart(2, "0")}`;
}

/** Menções do texto, sem repetir a mesma chave, na ordem em que aparecem. */
export function extrairMencoes(textoDaPagina: string): Mencao[] {
  // Sem os carimbos da própria página: a folha carimbada não é citação de folha.
  const texto = textoUtil(textoDaPagina);
  const achados: Achado[] = [];
  const ocupado = (inicio: number, fim: number) => achados.some((a) => inicio < a.fim && fim > a.inicio);
  const adicionar = (m: Mencao, inicio: number, fim: number) => {
    if (!ocupado(inicio, fim)) achados.push({ ...m, inicio, fim });
  };

  // Número CNJ antes de tudo: os pedaços dele não podem virar data nem identificador.
  for (const m of texto.matchAll(/\b(\d{7})-(\d{2})\.(\d{4})\.(\d)\.(\d{2})\.(\d{4})\b/g)) {
    adicionar({ tipo: "processo", chave: m.slice(1).join(""), rotulo: m[0] }, m.index, m.index + m[0].length);
  }
  for (const m of texto.matchAll(/R\$\s?(\d{1,3}(?:\.\d{3})+|\d+),(\d{2})\b/g)) {
    // Centavos como texto, sem zeros à esquerda: "R$ 60.000,00" vira "6000000".
    const centavos = (m[1].replace(/\./g, "") + m[2]).replace(/^0+/, "");
    if (centavos) adicionar({ tipo: "valor", chave: centavos, rotulo: m[0].replace(/\s+/g, " ") }, m.index, m.index + m[0].length);
  }
  for (const m of texto.matchAll(/\b(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})\b/g)) {
    const iso = dataIso(Number(m[1]), Number(m[2]), Number(m[3]));
    if (iso) adicionar({ tipo: "data", chave: iso, rotulo: m[0] }, m.index, m.index + m[0].length);
  }
  for (const m of texto.matchAll(/\b(\d{1,2})º?\s+de\s+([a-zç]+)\s+de\s+(\d{4})\b/gi)) {
    const mes = MESES[m[2].toLowerCase()];
    const iso = mes ? dataIso(Number(m[1]), mes, Number(m[3])) : null;
    if (iso) adicionar({ tipo: "data", chave: iso, rotulo: m[0] }, m.index, m.index + m[0].length);
  }
  for (const m of texto.matchAll(/\b(?:id\.?|num\.)\s*(\d{6,})\b/gi)) {
    adicionar({ tipo: "documento", chave: m[1], rotulo: m[0] }, m.index, m.index + m[0].length);
  }
  const rotulados = new RegExp(`\\b(${ROTULOS_IDENTIFICADOR})\\s*(?:n[º°o]\\.?\\s*)?:?\\s*([A-Z0-9][A-Z0-9./-]*[A-Z0-9]|[A-Z0-9])`, "gi");
  for (const m of texto.matchAll(rotulados)) {
    const valor = m[2].toUpperCase();
    if (!/\d/.test(valor)) continue; // "contrato de prestação" não é identificador
    const rotulo = m[1].toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/\s+/g, " ");
    adicionar({ tipo: "identificador", chave: `${rotulo}:${valor}`, rotulo: m[0] }, m.index, m.index + m[0].length);
  }
  // Códigos sem rótulo, com letras e números: "TRF-2026-0318-R17".
  for (const m of texto.matchAll(/\b[A-Z]{2,5}-\d[A-Z0-9-]{2,}[A-Z0-9]\b/g)) {
    adicionar({ tipo: "identificador", chave: `codigo:${m[0]}`, rotulo: m[0] }, m.index, m.index + m[0].length);
  }
  // Citações de folha: "fls. 14", "fl. 3", "folhas 150/152" (intervalos curtos viram cada folha).
  for (const m of texto.matchAll(/\b(?:fls?|folhas?)\.?\s*(\d{1,6})(?:\s*(?:[-–/]|a|e)\s*(\d{1,6}))?\b/gi)) {
    const de = Number(m[1]);
    const ate = m[2] && Number(m[2]) > de && Number(m[2]) - de <= 10 ? Number(m[2]) : de;
    if (ocupado(m.index, m.index + m[0].length)) continue;
    for (let f = de; f <= ate; f++) achados.push({ tipo: "folha", chave: String(f), rotulo: m[0], inicio: m.index, fim: m.index + m[0].length });
  }

  const vistos = new Set<string>();
  return achados
    .sort((a, b) => a.inicio - b.inicio)
    .filter((a) => {
      const k = `${a.tipo}|${a.chave}`;
      if (vistos.has(k)) return false;
      vistos.add(k);
      return true;
    })
    .map(({ tipo, chave, rotulo }) => ({ tipo, chave, rotulo }));
}

/**
 * Fusão de listas ordenadas por posição (Reciprocal Rank Fusion, Cormack, Clarke e
 * Buettcher, 2009; ref. R5 do estudo): cada lista contribui 1/(k + posição). Junta
 * ordens de origens diferentes sem precisar comparar as notas de cada uma, e não
 * produz confiança jurídica: só a ordem de leitura.
 */
export function fundirPorPosicao<T extends string | number>(listas: T[][], k = 60): { id: T; nota: number; listas: number[] }[] {
  const notas = new Map<T, { nota: number; listas: number[] }>();
  listas.forEach((lista, l) =>
    lista.forEach((id, posicao) => {
      const atual = notas.get(id) ?? { nota: 0, listas: [] };
      atual.nota += 1 / (k + posicao + 1);
      atual.listas.push(l);
      notas.set(id, atual);
    }),
  );
  return [...notas.entries()].map(([id, v]) => ({ id, ...v })).sort((a, b) => b.nota - a.nota);
}
