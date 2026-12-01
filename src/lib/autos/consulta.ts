/*
 * Da pergunta jurídica para as consultas da busca (Etapa 3). Sem IA: a pergunta
 * do advogado não é uma boa consulta textual, porque o `websearch_to_tsquery`
 * liga as palavras com "e" e a pergunta inteira não acharia nada.
 *
 * Daqui saem a consulta larga (todas as palavras de conteúdo, ligadas por "or")
 * e os valores, datas e códigos citados, que a busca procura como sequência
 * exata. As consultas estreitas, que dependem de quantas páginas dos autos têm
 * cada palavra, ficam em analise.ts, onde há banco.
 */

const VAZIAS = new Set(
  ("a o as os um uma uns umas de da do das dos em no na nos nas por para com sem sob sobre entre ate até apos após " +
    "que qual quais quando onde como porque pois se e ou mas nem ja já foi ser sao são era eram esta está estao estão " +
    "tem têm ha há havia houve pode podem deve devem seu sua seus suas este esta esse essa isso aquele aquela " +
    "meu minha nosso nossa qualquer algum alguma todo toda cada mesmo mesma outro outra muito pouco mais menos " +
    "nao não sim tambem também apenas ainda sempre nunca agora depois antes").split(" "),
);

const semAcento = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "");

/** Palavras de conteúdo da pergunta, sem acento e sem as palavras vazias. */
export function palavrasDaPergunta(pergunta: string): string[] {
  const palavras = semAcento(pergunta.toLowerCase())
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter((p) => p.length >= 4 && !VAZIAS.has(p) && !/^\d+$/.test(p));
  return [...new Set(palavras)].slice(0, 12);
}

/** Valores, datas, códigos e números de processo citados na pergunta. */
export function exatosDaPergunta(pergunta: string): string[] {
  return [
    ...pergunta.matchAll(/R\$\s?\d{1,3}(?:\.\d{3})*,\d{2}|\b\d{1,2}\/\d{1,2}\/\d{2,4}\b|\b[A-Z]{1,5}-\d[A-Z0-9-]*\b|\b\d{7}-\d{2}\.\d{4}\.\d\.\d{2}\.\d{4}\b/g),
  ]
    .map((m) => m[0])
    .slice(0, 4);
}

/** Consulta larga (palavras ligadas por "or") mais uma consulta por sequência exata citada. */
export function consultasDaPergunta(pergunta: string): string[] {
  const palavras = palavrasDaPergunta(pergunta);
  return [...(palavras.length ? [palavras.join(" or ")] : []), ...exatosDaPergunta(pergunta)];
}
