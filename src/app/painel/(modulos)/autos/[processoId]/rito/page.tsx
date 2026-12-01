import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Skeleton } from "@/components/ui/skeleton";
import { Section } from "@/components/app/page-parts";
import { requireSubscriber } from "@/lib/auth";
import { formatInstante } from "@/lib/format";
import { autosHabilitado } from "@/lib/autos/habilitado";
import { processoDoUsuario } from "@/lib/autos/dossie";
import { andamentoDoCaso, roteiroDoProcesso, type Andamento } from "@/lib/autos/piloto";
import { duracaoCurta } from "@/lib/autos/medidas";
import { andamentoDoRoteiro, NOMES_TIPO_EXIGENCIA, RITOS, type TipoExigencia } from "@/lib/autos/rito";
import { AnotarPiloto, ItemDoRoteiro } from "./roteiro";

export const metadata: Metadata = { title: "Roteiro da contestação" };

const n = (v: number) => v.toLocaleString("pt-BR");

/** Marcos de relógio e contadores do caso: o instrumento da comparação da Etapa 4. */
function PainelDoCaso({ a }: { a: Andamento }) {
  const marcos: [string, Date | null][] = [
    ["Autos chegaram", a.marcos.autosEm],
    ["Leitura concluída", a.marcos.leituraEm],
    ["Primeira revisão humana", a.marcos.primeiraRevisaoEm],
    ["Primeira questão jurídica", a.marcos.primeiraQuestaoEm],
    ["Primeira análise pronta", a.marcos.primeiraAnaliseEm],
    ["Última decisão humana", a.marcos.ultimaDecisaoEm],
  ];
  const tempos: [string, string][] = [
    ["Dos autos até a leitura concluída", duracaoCurta(a.tempos.leituraMs)],
    ["Espera na fila de IA (mediana)", duracaoCurta(a.tempos.filaMs)],
    ["Análise jurídica (mediana)", duracaoCurta(a.tempos.analiseMs)],
    ["Latência de revisão (mediana)", duracaoCurta(a.tempos.revisaoMs)],
    ["Latência de revisão (p90)", duracaoCurta(a.tempos.revisaoP90Ms)],
  ];

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <div className="space-y-2">
        <h3 className="text-sm font-semibold">Marcos</h3>
        <dl className="divide-y divide-border rounded-lg border border-border bg-folha text-sm">
          {marcos.map(([nome, quando]) => (
            <div key={nome} className="flex flex-wrap items-baseline justify-between gap-2 px-4 py-2">
              <dt>{nome}</dt>
              <dd className={quando ? "text-muted-foreground" : "text-muted-foreground/70"}>{quando ? formatInstante(quando) : "ainda não"}</dd>
            </div>
          ))}
        </dl>
      </div>
      <div className="space-y-2">
        <h3 className="text-sm font-semibold">Tempos e contagens</h3>
        <dl className="divide-y divide-border rounded-lg border border-border bg-folha text-sm">
          {tempos.map(([nome, valor]) => (
            <div key={nome} className="flex flex-wrap items-baseline justify-between gap-2 px-4 py-2">
              <dt>{nome}</dt>
              <dd className="text-muted-foreground">{valor}</dd>
            </div>
          ))}
          <div className="flex flex-wrap items-baseline justify-between gap-2 px-4 py-2">
            <dt>Autos</dt>
            <dd className="text-muted-foreground">
              {n(a.autos.arquivos)} arquivo(s), {n(a.autos.paginas)} página(s): {n(a.autos.legiveis)} legíveis, {n(a.autos.emRevisao)} em revisão,{" "}
              {n(a.autos.semLeitura)} sem leitura, {n(a.autos.revisadas)} revisada(s) por pessoa
            </dd>
          </div>
          <div className="flex flex-wrap items-baseline justify-between gap-2 px-4 py-2">
            <dt>Análises jurídicas</dt>
            <dd className="text-muted-foreground">
              {n(a.analises.total)}: {n(a.analises.respondidas)} respondida(s), {n(a.analises.bloqueadas)} bloqueada(s), {n(a.analises.abstidas)} sem
              base, {n(a.analises.emAndamento)} em andamento, {n(a.analises.comErro)} com erro
              {a.revisaoPendente > 0 && ` · ${n(a.revisaoPendente)} pronta(s) sem revisão humana depois`}
            </dd>
          </div>
          <div className="flex flex-wrap items-baseline justify-between gap-2 px-4 py-2">
            <dt>Achados da investigação</dt>
            <dd className="text-muted-foreground">
              {n(a.achados.total)}: {n(a.achados.abertos)} a conferir, {n(a.achados.confirmados)} confirmado(s), {n(a.achados.refutados)} refutado(s)
            </dd>
          </div>
        </dl>
      </div>
    </div>
  );
}

async function Rito({ params }: Pick<PageProps<"/painel/autos/[processoId]/rito">, "params">) {
  if (!autosHabilitado()) notFound();
  const viewer = await requireSubscriber();
  const { processoId } = await params;
  const processo = await processoDoUsuario(viewer.id, processoId);
  if (!processo) notFound();

  const [roteiro, andamento] = await Promise.all([roteiroDoProcesso(viewer.id, processoId), andamentoDoCaso(viewer.id, processoId)]);
  const resumo = andamentoDoRoteiro(roteiro.itens.map((i) => ({ exigencia: i.exigencia.id, estado: i.estado })));
  const tipos = [...new Set(roteiro.itens.map((i) => i.exigencia.tipo))] as TipoExigencia[];

  return (
    <div className="space-y-12">
      <header className="space-y-2">
        <p className="text-sm text-muted-foreground">
          <Link href={`/painel/autos/${processoId}`} className="text-tinta underline-offset-4 hover:underline">
            {processo.p.titulo}
          </Link>
          {processo.p.numero ? ` · ${processo.p.numero}` : ""}
        </p>
        <h1 className="font-serif text-2xl leading-snug font-semibold">{RITOS.contestacao_civel}</h1>
        <p className="max-w-3xl text-sm text-muted-foreground">
          O que o rito exige, com o dispositivo e o que se perde em cada item. O roteiro não redige a peça e não decide nada: ele aponta o
          material dos autos que pode cobrir cada exigência e guarda a sua decisão, com data e autor.{" "}
          <strong>
            {resumo.decididos} de {resumo.total} itens registrados
          </strong>{" "}
          ({resumo.atendida} coberto(s), {resumo.nao_se_aplica} não se aplica, {resumo.pendente} a fazer).
        </p>
      </header>

      <Section title="Andamento do caso">
        <PainelDoCaso a={andamento} />
      </Section>

      <Section title="Tempo ativo e avaliação">
        <AnotarPiloto
          processoId={processoId}
          minutosAtivos={andamento.piloto?.minutosAtivos ?? null}
          observacao={andamento.piloto?.observacao ?? null}
          anotadoEm={andamento.piloto?.anotadoEm ?? null}
        />
      </Section>

      {tipos.map((tipo) => (
        <Section key={tipo} title={NOMES_TIPO_EXIGENCIA[tipo]}>
          <ul className="space-y-4">
            {roteiro.itens
              .filter((i) => i.exigencia.tipo === tipo)
              .map((item) => (
                <ItemDoRoteiro
                  // A chave inclui a decisão: registrado o item, ele volta fechado, e o próximo da lista é o que importa.
                  key={`${item.exigencia.id}:${item.estado}:${item.decididoEm?.getTime() ?? 0}`}
                  processoId={processoId}
                  item={item}
                  questoes={roteiro.questoes}
                  achados={roteiro.achados}
                />
              ))}
          </ul>
        </Section>
      ))}
    </div>
  );
}

export default function RitoPage({ params }: PageProps<"/painel/autos/[processoId]/rito">) {
  return (
    <Suspense fallback={<Skeleton className="h-[40rem] w-full" />}>
      <Rito params={params} />
    </Suspense>
  );
}
