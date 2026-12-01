/**
 * Módulo de autos (Causídico 2.0 · M01) ligado neste ambiente. Em desenvolvimento,
 * ligado por padrão; em produção, só com AUTOS_HABILITADO=true.
 *
 * A Política de Privacidade já prevê a guarda dos autos e as questões jurídicas sobre
 * eles (versão 2026-12-01). O que
 * falta para ligar em produção é infraestrutura: os originais ficam em disco, então
 * a hospedagem precisa de disco persistente (servidor próprio; a Vercel não tem) ou
 * de um armazenamento de objetos. Se já houver usuários, a nova Política precisa do
 * aviso prévio de 30 dias (AUDITORIA-JURIDICA.md). Ver ROADMAP-2.0.md.
 *
 * A casca estática do painel é gerada no build: defina a variável também lá.
 */
export function autosHabilitado() {
  const v = process.env.AUTOS_HABILITADO;
  if (v === "true") return true;
  if (v === "false") return false;
  return process.env.NODE_ENV !== "production";
}
