import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { and, asc, eq, notExists } from "drizzle-orm";
import { db } from "@/db";
import { autosImportacoes, processos } from "@/db/schema";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState, PageHeader, Section } from "@/components/app/page-parts";
import { requireSubscriber } from "@/lib/auth";
import { clientesParaSelecao } from "@/lib/crm";
import { formatDateTime } from "@/lib/format";
import { autosHabilitado } from "@/lib/autos/habilitado";
import { dossiesDoUsuario } from "@/lib/autos/dossie";
import { NovoDossieForm } from "./novo-dossie";

export const metadata: Metadata = { title: "Autos do processo" };

const n = (v: number) => v.toLocaleString("pt-BR");

async function Formulario() {
  const viewer = await requireSubscriber();
  const [semAutos, clientes] = await Promise.all([
    db
      .select({ id: processos.id, titulo: processos.titulo, numero: processos.numero })
      .from(processos)
      .where(
        and(
          eq(processos.userId, viewer.id),
          eq(processos.situacao, "ativo"),
          notExists(db.select({ id: autosImportacoes.id }).from(autosImportacoes).where(eq(autosImportacoes.processoId, processos.id))),
        ),
      )
      .orderBy(asc(processos.titulo)),
    clientesParaSelecao(viewer.id),
  ]);
  return <NovoDossieForm processos={semAutos} clientes={clientes} />;
}

async function Lista() {
  const viewer = await requireSubscriber();
  const dossies = await dossiesDoUsuario(viewer.id);
  if (!dossies.length) {
    return <EmptyState title="Nenhum processo com autos ainda">Abra os autos de um processo e envie os PDFs baixados do tribunal.</EmptyState>;
  }
  return (
    <ul className="divide-y divide-border rounded-lg border border-border bg-folha">
      {dossies.map((d) => (
        <li key={d.processoId}>
          <Link href={`/painel/autos/${d.processoId}`} className="grid gap-1 px-4 py-3 hover:bg-muted/40 sm:grid-cols-[1fr_auto] sm:gap-4">
            <span className="min-w-0">
              <span className="block truncate font-medium">{d.titulo}</span>
              <span className="block text-sm text-muted-foreground">
                {[d.numero, `${n(d.arquivos)} arquivo(s)`, `${n(d.paginas)} página(s)`, d.atualizadoEm && `atualizado em ${formatDateTime(d.atualizadoEm)}`]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
            </span>
            <span className="text-sm text-muted-foreground sm:self-center sm:text-right">
              {d.emLeitura > 0 ? (
                <span className="text-tinta">Em leitura</span>
              ) : (
                <>
                  {n(d.legiveis)} legíveis
                  {d.aguardaOcr > 0 && <span className="block">{n(d.aguardaOcr)} aguardam OCR</span>}
                </>
              )}
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

export default function AutosPage() {
  if (!autosHabilitado()) notFound();
  return (
    <div className="space-y-12">
      <PageHeader
        title="Autos do processo"
        description="Envie os autos em PDF e o Causídico monta o inventário: cada página com estado de leitura e âncora no original, a cobertura do que chegou e a busca nas páginas legíveis."
      />
      <Section title="Abrir os autos de um processo">
        <Suspense fallback={<Skeleton className="h-40 w-full" />}>
          <Formulario />
        </Suspense>
      </Section>
      <Section title="Processos com autos">
        <Suspense fallback={<Skeleton className="h-40 w-full" />}>
          <Lista />
        </Suspense>
      </Section>
      <p className="max-w-3xl text-xs text-muted-foreground">
        Os originais ficam guardados sem alteração, separados por conta e processo, e saem junto com o processo ou a conta. Páginas digitalizadas
        aparecem como “aguarda OCR” e ainda não entram na busca.
      </p>
    </div>
  );
}
