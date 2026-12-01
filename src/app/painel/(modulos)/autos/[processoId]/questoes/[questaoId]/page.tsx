import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Skeleton } from "@/components/ui/skeleton";
import { ActionButton, AutoRefresh, ConfirmActionButton, FormError } from "@/components/form-bits";
import { JobProgress, Section } from "@/components/app/page-parts";
import { Afirmacoes, Cenarios, CriteriosAcionados, ErrosMateriais, PainelDecisao, SeloDecisao } from "@/components/autos/validacao";
import { requireSubscriber } from "@/lib/auth";
import { situacaoNaFila } from "@/lib/ai/fila";
import { formatInstante } from "@/lib/format";
import { autosHabilitado } from "@/lib/autos/habilitado";
import { ETAPAS_VALIDACAO } from "@/lib/autos/analise";
import { CONTAGEM_DE_PRAZO, NOMES_ATO, contarPorConsequencia } from "@/lib/autos/juridico";
import { analisesDaQuestao, questaoDoUsuario, type Analise } from "@/lib/autos/questoes";
import { analisarDeNovo, excluirQuestao } from "../../../actions";

export const metadata: Metadata = { title: "Questão jurídica" };
export const maxDuration = 300;

const n = (v: number) => v.toLocaleString("pt-BR");

/** O escopo e a reprodutibilidade da análise: o que entrou, em que corte e com quais versões. */
function Procedencia({ a }: { a: Analise }) {
  const e = a.escopo;
  return (
    <div className="max-w-3xl space-y-2 text-sm text-muted-foreground">
      <p>
        Corte usado: <span className="text-grafite">{formatInstante(a.corte)}</span>. A análise só viu os autos como eram conhecidos nesse
        instante.
      </p>
      {e && (
        <p>
          Escopo: {n(e.paginas)} página(s) recuperada(s) pela busca ({n(e.porRelacao)} por relação entre páginas) de {n(e.paginasDoProcesso)} página(s)
          dos autos no corte, com as consultas «{e.consulta}».
          {e.semLeitura > 0 && ` ${n(e.semLeitura)} página(s) ainda sem leitura.`}
          {e.emRevisao > 0 && ` ${n(e.emRevisao)} página(s) em revisão.`}
        </p>
      )}
      {a.impressao && <p className="font-mono text-xs break-all">Impressão digital das páginas usadas: {a.impressao}</p>}
      <p className="text-xs">
        Versões: {Object.entries(a.versoes ?? {}).map(([k, v]) => `${k} = ${v}`).join(" · ")}
        {a.modelo && ` · modelo ${a.modelo}`}
        {a.duracaoMs != null && ` · ${(a.duracaoMs / 1000).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} s`}
      </p>
    </div>
  );
}

function Resultado({ a, processoId }: { a: Analise; processoId: string }) {
  const r = a.resposta;
  const conferencias = a.conferencias ?? [];
  const erros = a.erros ?? [];
  const contagem = contarPorConsequencia(erros);

  return (
    <div className="space-y-10">
      <PainelDecisao decisao={a.decisao ?? "abstida"}>
        {a.decisao === "respondida" && r?.conclusao && <p className="font-serif text-lg leading-snug">{r.conclusao}</p>}
        {a.decisao !== "respondida" && r?.conclusao && (
          <details className="text-sm">
            <summary className="cursor-pointer font-medium text-tinta">Ver o que a análise havia escrito, sem valor de conclusão</summary>
            <p className="mt-2 text-muted-foreground">{r.conclusao}</p>
          </details>
        )}
        <p className="text-xs text-muted-foreground">
          Erros materiais: {contagem.muda_o_resultado} que mudam o resultado, {contagem.muda_o_fundamento} que mudam o fundamento,{" "}
          {contagem.muda_a_forma} de forma, {contagem.imaterial} sem efeito prático.
        </p>
      </PainelDecisao>

      {(a.criterios ?? []).length > 0 && (
        <Section title="Critérios acionados">
          <CriteriosAcionados criterios={a.criterios ?? []} />
        </Section>
      )}

      <Section title="Afirmações e fontes">
        <Afirmacoes conferencias={conferencias} processoId={processoId} auditoria={r?.auditoria} />
      </Section>

      <Section title="Erros materiais por consequência">
        <ErrosMateriais erros={erros} />
      </Section>

      {r?.cabimento && (
        <Section title="Via e prazo">
          <div className="max-w-3xl space-y-2 text-sm">
            <p>
              <span className="font-medium">Via afirmada: </span>
              {r.cabimento.via}
              {r.cabimento.prazoDias ? ` · prazo de ${r.cabimento.prazoDias} dias úteis` : ""} · ato em exame: {NOMES_ATO[r.cabimento.ato]}
            </p>
            {r.cabimento.observacao && <p className="text-muted-foreground">{r.cabimento.observacao}</p>}
            <p className="text-xs text-muted-foreground">{CONTAGEM_DE_PRAZO}</p>
            {erros.some((e) => e.tipo === "via_incabivel" || e.tipo === "prazo_divergente") && (
              <p className="text-sm text-carimbo">A conferência contra a tabela de vias do CPC não confirmou a via ou o prazo acima.</p>
            )}
          </div>
        </Section>
      )}

      {(r?.elementosFaltantes ?? []).length > 0 && (
        <Section title="O que falta nos autos">
          <ul className="max-w-3xl list-disc space-y-1 pl-5 text-sm">
            {r!.elementosFaltantes.map((x, i) => (
              <li key={i}>{x}</li>
            ))}
          </ul>
        </Section>
      )}

      {(r?.cenarios ?? []).length > 0 && (
        <Section title="Julgador simulado">
          <Cenarios cenarios={r!.cenarios} />
        </Section>
      )}

      {(r?.divergenciasDoAuditor ?? []).length > 0 && (
        <Section title="Divergências do auditor independente">
          <ul className="max-w-3xl list-disc space-y-1 pl-5 text-sm">
            {r!.divergenciasDoAuditor.map((x, i) => (
              <li key={i}>{x}</li>
            ))}
          </ul>
          <p className="mt-2 text-xs text-muted-foreground">
            O auditor confere as afirmações contra as páginas sem receber a conclusão da análise. A divergência fica registrada mesmo que o
            resto da análise discorde.
          </p>
        </Section>
      )}

      <Section title="Procedência da análise">
        <Procedencia a={a} />
      </Section>
    </div>
  );
}

async function Questao({ params }: Pick<PageProps<"/painel/autos/[processoId]/questoes/[questaoId]">, "params">) {
  if (!autosHabilitado()) notFound();
  const viewer = await requireSubscriber();
  const { processoId, questaoId } = await params;
  const questao = await questaoDoUsuario(viewer.id, questaoId);
  if (!questao || questao.q.processoId !== processoId) notFound();

  const analises = await analisesDaQuestao(viewer.id, questaoId);
  const atual = analises[0];
  const fila = atual?.status === "processando" ? await situacaoNaFila("validacao", atual.id) : null;
  const travada = fila?.estado === "inativa";

  return (
    <>
      <header className="mb-8 flex flex-wrap items-start justify-between gap-4">
        <div className="max-w-3xl space-y-2">
          <p className="text-sm text-muted-foreground">
            <Link href={`/painel/autos/${processoId}`} className="text-tinta underline-offset-4 hover:underline">
              {questao.processoTitulo}
            </Link>{" "}
            · {questao.q.polo === "autor" ? "representando a autora" : "representando a ré"} · {questao.q.rito}
            {questao.q.ato !== "nenhum" && ` · ${NOMES_ATO[questao.q.ato]}`}
          </p>
          <h1 className="font-serif text-2xl leading-snug font-semibold">{questao.q.pergunta}</h1>
        </div>
        <div className="flex flex-wrap gap-2">
          {atual?.status !== "processando" && (
            <>
              <ActionButton variant="outline" size="lg" action={analisarDeNovo.bind(null, questaoId, null)} pendingText="Enviando…">
                Analisar de novo, com os autos de agora
              </ActionButton>
              {atual && (
                <ActionButton
                  variant="outline"
                  size="lg"
                  action={analisarDeNovo.bind(null, questaoId, atual.corte.toISOString())}
                  pendingText="Enviando…"
                >
                  Repetir no mesmo corte
                </ActionButton>
              )}
            </>
          )}
          <ConfirmActionButton
            variant="destructive"
            size="lg"
            action={excluirQuestao.bind(null, questaoId)}
            confirmText="Excluir esta questão e todas as suas análises? Essa ação não pode ser desfeita."
          >
            Excluir
          </ConfirmActionButton>
        </div>
      </header>

      {!atual && <p className="text-sm text-muted-foreground">Esta questão ainda não tem análise.</p>}

      {atual?.status === "processando" && (
        <>
          {!travada && <AutoRefresh />}
          <JobProgress
            etapas={ETAPAS_VALIDACAO}
            atual={atual.progresso}
            estimativa="A validação costuma levar de 5 a 12 minutos nesta máquina: são três passagens pelo modelo, mais a conferência."
            travada={travada}
            fila={fila}
            acao={
              travada ? (
                <ActionButton variant="outline" action={analisarDeNovo.bind(null, questaoId, null)} pendingText="Reiniciando…">
                  Tentar novamente
                </ActionButton>
              ) : undefined
            }
          />
        </>
      )}

      {atual?.status === "erro" && (
        <div className="max-w-xl space-y-4">
          <FormError message={atual.erro ?? "Não foi possível concluir a análise."} />
          <ActionButton variant="outline" action={analisarDeNovo.bind(null, questaoId, null)} pendingText="Reiniciando…">
            Tentar novamente
          </ActionButton>
        </div>
      )}

      {atual?.status === "concluida" && <Resultado a={atual} processoId={processoId} />}

      {analises.length > 1 && (
        <Section title="Análises anteriores" className="mt-12">
          <ul className="divide-y divide-border rounded-lg border border-border bg-folha text-sm">
            {analises.slice(1).map((a) => (
              <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
                <span className="text-muted-foreground">
                  {formatInstante(a.criadaEm)} · corte {formatInstante(a.corte)}
                  {a.impressao && atual?.impressao && (
                    <span className={a.impressao === atual.impressao ? "text-deferido" : "text-atencao"}>
                      {a.impressao === atual.impressao ? " · mesmas páginas da análise atual" : " · páginas diferentes da análise atual"}
                    </span>
                  )}
                </span>
                {a.decisao ? <SeloDecisao decisao={a.decisao} /> : <span className="text-muted-foreground">{a.status}</span>}
              </li>
            ))}
          </ul>
        </Section>
      )}
    </>
  );
}

export default function QuestaoPage({ params }: PageProps<"/painel/autos/[processoId]/questoes/[questaoId]">) {
  return (
    <Suspense fallback={<Skeleton className="h-[40rem] w-full" />}>
      <Questao params={params} />
    </Suspense>
  );
}
