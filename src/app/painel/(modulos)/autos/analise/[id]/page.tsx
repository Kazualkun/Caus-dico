import { notFound, redirect } from "next/navigation";
import { requireSubscriber } from "@/lib/auth";
import { autosHabilitado } from "@/lib/autos/habilitado";
import { analiseDoUsuario } from "@/lib/autos/questoes";

/*
 * Atalho estável para uma análise (o painel de tarefas de IA liga para cá, sem
 * conhecer o processo nem a questão). Leva para a questão, onde está o histórico.
 */
export default async function AnalisePage({ params }: PageProps<"/painel/autos/analise/[id]">) {
  if (!autosHabilitado()) notFound();
  const viewer = await requireSubscriber();
  const { id } = await params;
  const analise = await analiseDoUsuario(viewer.id, id);
  if (!analise) notFound();
  redirect(`/painel/autos/${analise.a.processoId}/questoes/${analise.a.questaoId}`);
}
