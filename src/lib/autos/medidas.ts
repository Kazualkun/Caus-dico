/*
 * Medidas do caso (Causídico 2.0 · Etapa 4, p. 83: "controle de fila e latência
 * de revisão"; p. 76: "minutos ativos até revisão equivalente, p50/p90").
 *
 * Contas puras sobre instantes que o sistema já tem. O tempo de relógio sai
 * daqui; o tempo ativo do advogado, não — esse só a pessoa sabe informar, e fica
 * em autos_piloto.
 *
 * Testadas em tests/e2e/autos-rito.spec.ts.
 */

export function mediana(valores: number[]): number | null {
  if (!valores.length) return null;
  const ordenados = [...valores].sort((a, b) => a - b);
  const meio = Math.floor(ordenados.length / 2);
  return ordenados.length % 2 ? ordenados[meio] : Math.round((ordenados[meio - 1] + ordenados[meio]) / 2);
}

export function percentil(valores: number[], p: number): number | null {
  if (!valores.length) return null;
  const ordenados = [...valores].sort((a, b) => a - b);
  return ordenados[Math.min(ordenados.length - 1, Math.floor((p / 100) * ordenados.length))];
}

/**
 * Latência de revisão: de cada resultado pronto até a primeira decisão humana
 * depois dele (revisão de página, decisão sobre achado ou item do roteiro).
 * Resultado sem nenhuma decisão depois fica de fora da conta e é contado como
 * pendente de revisão: é informação, não zero.
 */
export function latenciaDeRevisao(
  prontos: (Date | null)[],
  decisoesHumanas: (Date | null)[],
): { amostras: number[]; semRevisao: number } {
  const decisoes = decisoesHumanas.filter((d): d is Date => d instanceof Date).map((d) => d.getTime()).sort((a, b) => a - b);
  const amostras: number[] = [];
  let semRevisao = 0;
  for (const pronto of prontos) {
    if (!(pronto instanceof Date)) continue;
    const t = pronto.getTime();
    const depois = decisoes.find((d) => d >= t);
    if (depois === undefined) semRevisao++;
    else amostras.push(depois - t);
  }
  return { amostras, semRevisao };
}

/** "3 min", "1 h 20 min", "2 d 4 h": duração para a tela, sem casas decimais. */
export function duracaoCurta(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms) || ms < 0) return "—";
  const seg = Math.round(ms / 1000);
  if (seg < 60) return `${seg} s`;
  const min = Math.round(seg / 60);
  if (min < 60) return `${min} min`;
  const horas = Math.floor(min / 60);
  if (horas < 24) return `${horas} h${min % 60 ? ` ${min % 60} min` : ""}`;
  const dias = Math.floor(horas / 24);
  return `${dias} d${horas % 24 ? ` ${horas % 24} h` : ""}`;
}

// ---------------------------------------------------------------------------
// Custo (Causídico 2.0 · Etapa 5: "custo por dossiê revisado")
// ---------------------------------------------------------------------------

/**
 * Preços de quem roda o relatório, não do sistema. `porMilhaoTokens` serve para
 * modelo cobrado por token; `gpuHora`, para placa alugada por hora. Os dois são
 * mostrados lado a lado, porque a escolha muda o custo por dossiê.
 */
export type Precos = {
  /** Preço da hora de CPU do servidor (leitura e OCR). */
  cpuHora: number;
  /** Preço da hora da placa que serve o modelo. */
  gpuHora: number;
  /** Preço por milhão de tokens, se o modelo for cobrado assim. */
  porMilhaoTokens: number;
  /** Moeda, só para o relatório. */
  moeda: string;
};

export const PRECOS_PADRAO: Precos = { cpuHora: 0, gpuHora: 0, porMilhaoTokens: 0, moeda: "R$" };

/**
 * Custo modelado de um conjunto de dossiês: as horas vêm do banco e os preços de
 * fora. `gpu` e `tokens` são duas formas de cobrar a mesma coisa (hora de placa
 * ou token), então `total` usa a maior das duas, que é a conta conservadora.
 */
export function custoDoDossie(uso: { cpuSegundos: number; gpuSegundos: number; tokens: number }, precos: Precos) {
  const cpu = (uso.cpuSegundos / 3600) * precos.cpuHora;
  const gpu = (uso.gpuSegundos / 3600) * precos.gpuHora;
  const tokens = (uso.tokens / 1_000_000) * precos.porMilhaoTokens;
  return { cpu, gpu, tokens, total: cpu + Math.max(gpu, tokens) };
}
