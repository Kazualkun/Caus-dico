import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { and, desc, eq } from "drizzle-orm";
import { ExternalLinkIcon, HistoryIcon, LinkIcon, SearchIcon, TextSearchIcon } from "lucide-react";
import { db } from "@/db";
import { autosConsultas } from "@/db/schema";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { ActionButton, AutoRefresh, ConfirmActionButton } from "@/components/form-bits";
import { EmptyState, PageHeader, Section } from "@/components/app/page-parts";
import { MapaDoArquivo, PainelCobertura, SeloArquivo, SituacaoOcr, tamanhoDoArquivo } from "@/components/autos/estado";
import { requireSubscriber } from "@/lib/auth";
import { formatDateTime, formatInstante } from "@/lib/format";
import { RAMOS } from "@/lib/prazos/calculo";
import { autosHabilitado } from "@/lib/autos/habilitado";
import { TAMANHO_MAXIMO_AUTOS } from "@/lib/autos/fila";
import { arquivosDoProcesso, coberturaDoProcesso, cortesDoProcesso, importacoesDoProcesso, processoDoUsuario, type Cobertura } from "@/lib/autos/dossie";
import { buscarHibrido, NOMES_RELACAO, type Ancora, type ResultadoBusca } from "@/lib/autos/recuperacao";
import { achadosDoProcesso } from "@/lib/autos/investigacao";
import { questoesDoProcesso } from "@/lib/autos/questoes";
import { excluirDossie, procurarSinais, reprocessarFalhas } from "../actions";
import { EnvioAutos } from "./envio";
import { SeletorDeCorte } from "./corte";
import { BuscasSalvas, SalvarBusca } from "./buscas";
import { Achados } from "./investigacao";
import { ListaDeQuestoes, NovaQuestao } from "./questoes";

export const metadata: Metadata = { title: "Autos do processo" };

const n = (v: number) => v.toLocaleString("pt-BR");
const MEGA = 1024 * 1024;

type Props = PageProps<"/painel/autos/[processoId]">;

/** Corte da URL: um instante no passado. Inválido ou futuro vale como "agora". */
function lerCorte(valor: unknown) {
  if (typeof valor !== "string" || !valor) return null;
  const d = new Date(valor);
  return Number.isNaN(d.getTime()) || d.getTime() >= Date.now() ? null : d;
}

async function Dossie({ params, searchParams }: Pick<Props, "params" | "searchParams">) {
  if (!autosHabilitado()) notFound();
  const viewer = await requireSubscriber();
  const { processoId } = await params;
  const processo = await processoDoUsuario(viewer.id, processoId);
  if (!processo) notFound();
  const { p, clienteNome } = processo;
  const busca = await searchParams;
  const consulta = String(busca.q ?? "").slice(0, 200);
  const corte = lerCorte(busca.corte);
  const noCorte = corte !== null;
  const sufixoCorte = noCorte ? `corte=${encodeURIComponent(corte.toISOString())}` : "";

  const [cobertura, arquivos, importacoes, cortes, salvas, questoes, achados] = await Promise.all([
    coberturaDoProcesso(viewer.id, p.id, corte),
    arquivosDoProcesso(viewer.id, p.id, corte),
    importacoesDoProcesso(viewer.id, p.id, corte),
    cortesDoProcesso(viewer.id, p.id),
    db
      .select()
      .from(autosConsultas)
      .where(and(eq(autosConsultas.processoId, p.id), eq(autosConsultas.userId, viewer.id)))
      .orderBy(desc(autosConsultas.criadaEm))
      .limit(20),
    questoesDoProcesso(viewer.id, p.id),
    achadosDoProcesso(viewer.id, p.id),
  ]);
  const aberta = noCorte ? undefined : importacoes.find((i) => i.status === "recebendo");
  const emAndamento = !noCorte && (cobertura.emLeitura > 0 || cobertura.ocrEmAndamento > 0 || importacoes.some((i) => i.status === "processando"));
  const comFalha = cobertura.falhas + arquivos.filter((a) => a.ocrStatus === "falha" || a.ocrStatus === "indisponivel").length;

  return (
    <div className="space-y-12">
      {emAndamento && <AutoRefresh intervalMs={3000} />}
      <PageHeader
        title={p.titulo}
        description={[p.numero, RAMOS[p.ramo].nome, clienteNome].filter(Boolean).join(" · ")}
        actions={
          <>
            <Button asChild variant="outline" size="lg">
              <Link href={`/painel/prazos/processos/${p.id}`}>Prazos do processo</Link>
            </Button>
            {!noCorte && arquivos.length > 0 && (
              <Button asChild variant="outline" size="lg">
                <Link href={`/painel/autos/${p.id}/rito`}>Roteiro da contestação</Link>
              </Button>
            )}
            {!noCorte && comFalha > 0 && (
              <ActionButton variant="outline" size="lg" action={reprocessarFalhas.bind(null, p.id)} pendingText="…">
                Reler arquivos com falha
              </ActionButton>
            )}
            {!noCorte && (arquivos.length > 0 || importacoes.length > 0) && (
              <ConfirmActionButton
                variant="destructive"
                size="lg"
                action={excluirDossie.bind(null, p.id)}
                confirmText="Excluir os autos deste processo? Os originais, as páginas lidas e os recibos serão apagados. O processo e os prazos continuam."
              >
                Excluir os autos
              </ConfirmActionButton>
            )}
          </>
        }
      />

      {cortes.length > 0 && (
        <div className="space-y-3">
          <SeletorDeCorte
            atual={corte?.toISOString() ?? null}
            versoes={cortes.map((c) => ({
              versao: c.versao,
              instante: c.instante.toISOString(),
              rotulo: `Fim da leitura da versão ${c.versao} (${formatInstante(c.instante)})`,
            }))}
          />
          {noCorte && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-tinta/30 bg-accent/60 px-4 py-3 text-sm">
              <p className="inline-flex items-center gap-2">
                <HistoryIcon className="size-4 shrink-0 text-tinta" aria-hidden />
                <span>
                  Os autos como estavam em <strong>{formatInstante(corte)}</strong>: arquivos, leituras, revisões e relações registrados depois disso
                  não aparecem. Nada pode ser alterado neste modo.
                </span>
              </p>
              <Link href={`/painel/autos/${p.id}${consulta ? `?q=${encodeURIComponent(consulta)}` : ""}`} className="font-medium text-tinta underline-offset-2 hover:underline">
                Voltar ao estado atual
              </Link>
            </div>
          )}
        </div>
      )}

      {arquivos.length > 0 && (
        <Section title="Cobertura dos autos">
          <PainelCobertura c={cobertura} />
          {emAndamento && <p className="text-sm text-muted-foreground">A leitura continua em segundo plano; os números se atualizam sozinhos.</p>}
        </Section>
      )}

      {arquivos.length > 0 && (
        <Section title="Buscar nos autos">
          <form className="flex max-w-2xl gap-2" role="search">
            <Input name="q" defaultValue={consulta} placeholder="Palavras, nomes, valores (R$ 60.000,00), datas ou números de lote" aria-label="Buscar nos autos" />
            {noCorte && <input type="hidden" name="corte" value={corte.toISOString()} />}
            <Button type="submit" variant="outline">
              <SearchIcon aria-hidden />
              Buscar
            </Button>
          </form>
          {consulta.length >= 2 && <Resultados userId={viewer.id} processoId={p.id} consulta={consulta} corte={corte} cobertura={cobertura} sufixoCorte={sufixoCorte} />}
        </Section>
      )}

      {salvas.length > 0 && (
        <Section title="Buscas salvas">
          <p className="max-w-3xl text-sm text-muted-foreground">
            Cada busca salva guarda o corte, as versões das ferramentas e a impressão digital do resultado. Refazer no mesmo corte deve dar a mesma
            impressão, mesmo que os autos tenham mudado depois; comparar com hoje mostra o que mudou.
          </p>
          <BuscasSalvas
            consultas={salvas.map((s) => ({
              id: s.id,
              consulta: s.consulta,
              corte: s.corte.toISOString(),
              impressao: s.impressao,
              criadaEm: s.criadaEm.toISOString(),
              achados: Array.isArray(s.resultado) ? s.resultado.length : 0,
            }))}
          />
        </Section>
      )}

      {!noCorte && arquivos.length > 0 && (
        <Section title="Questões jurídicas">
          <p className="max-w-3xl text-sm text-muted-foreground">
            A IA responde só com as páginas destes autos e cada afirmação passa por conferência de fonte, transcrição, valor, data, ônus e
            cabimento. Quando a conferência encontra erro que muda o resultado, ou quando falta base nos autos, a resposta não é entregue como
            conclusão: aparece o motivo, o responsável e o que falta para retomar.
          </p>
          <ListaDeQuestoes processoId={p.id} questoes={questoes} />
          <NovaQuestao processoId={p.id} />
        </Section>
      )}

      {!noCorte && arquivos.length > 0 && (
        <Section title="Investigação dos autos">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <p className="max-w-3xl text-sm text-muted-foreground">
              Sinais que os autos lidos levantam sozinhos: folha citada e não localizada, mesmo valor no mesmo lote em documentos diferentes,
              valores divergentes, leitura em revisão, volume repetido. Cada um é hipótese com condição de descarte, e quem decide é você.
            </p>
            <ActionButton variant="outline" size="sm" action={procurarSinais.bind(null, p.id)} pendingText="Procurando…">
              Procurar sinais agora
            </ActionButton>
          </div>
          <Achados processoId={p.id} achados={achados} />
        </Section>
      )}

      {!noCorte && (
        <Section title={arquivos.length ? "Enviar mais arquivos" : "Enviar os autos"}>
          <EnvioAutos
            processoId={p.id}
            aberta={aberta ? { importacaoId: aberta.id, versao: aberta.versao, recebidos: aberta.recibos.length } : null}
            tamanhoMaximoMb={TAMANHO_MAXIMO_AUTOS / MEGA}
          />
        </Section>
      )}

      {arquivos.length > 0 && (
        <Section title="Mapa dos autos">
          <ol className="space-y-4">
            {arquivos.map((a) => (
              <li key={a.id} className="folha space-y-3 p-4">
                <div className="grid gap-3 sm:grid-cols-[1fr_auto] sm:items-start">
                  <div className="min-w-0 space-y-0.5">
                    <p className="font-medium">
                      <span className="text-muted-foreground tabular-nums">{a.ordem}.</span> {a.evento ?? a.nome}
                    </p>
                    <p className="text-xs break-all text-muted-foreground">
                      {a.evento && <>{a.nome} · </>}
                      {a.paginas !== null ? `${n(a.paginas)} página(s)` : "páginas ainda não contadas"} ·{" "}
                      {tamanhoDoArquivo(a.tamanho)} · SHA-256{" "}
                      <span title={a.sha256} className="font-mono">
                        {a.sha256.slice(0, 12)}…
                      </span>
                    </p>
                    {a.possivelVersaoDe && (
                      <p className="text-xs text-atencao">
                        Possível versão de “{a.versaoDeNome}”: {a.sobreposicao}% das páginas legíveis têm o mesmo conteúdo. Os dois ficam nos autos;
                        compare datas, assinaturas e diferenças antes de usar um no lugar do outro.
                      </p>
                    )}
                    {!noCorte && a.erro && <p className="text-xs text-carimbo">{a.erro}</p>}
                    {!noCorte && <SituacaoOcr status={a.ocrStatus} feitas={a.ocrFeitas} total={a.ocrPaginas} erro={a.ocrErro} />}
                  </div>
                  <div className="flex items-center gap-3 whitespace-nowrap">
                    {!noCorte && <SeloArquivo status={a.status} />}
                    <a
                      href={`/api/autos/arquivos/${a.id}/original`}
                      target="_blank"
                      rel="noopener"
                      className="inline-flex items-center gap-1 text-sm text-tinta underline-offset-2 hover:underline"
                    >
                      Original
                      <ExternalLinkIcon className="size-3.5" aria-hidden />
                      <span className="sr-only">(abre em nova aba)</span>
                    </a>
                  </div>
                </div>
                {a.intervalos.length > 0 ? (
                  <MapaDoArquivo processoId={p.id} intervalos={a.intervalos} sufixo={sufixoCorte} />
                ) : (
                  a.status === "na_fila" && <p className="text-xs text-muted-foreground">Aguardando a vez na fila de leitura.</p>
                )}
              </li>
            ))}
          </ol>
        </Section>
      )}

      {importacoes.length > 0 && (
        <Section title="Versões dos autos e recibos">
          <p className="max-w-3xl text-sm text-muted-foreground">
            Cada envio é uma versão. O manifesto da versão reúne os arquivos recebidos nela e nas anteriores; o recibo registra o que chegou, quando e
            com qual impressão digital. Só o que é novo é lido: o resto do manifesto é reaproveitado.
          </p>
          <ol className="space-y-3">
            {importacoes.map((i) => (
              <li key={i.id} className="rounded-lg border border-border bg-folha p-4 text-sm">
                <p className="font-medium">
                  Versão {i.versao} ·{" "}
                  {i.status === "recebendo" ? "envio incompleto" : i.status === "processando" ? "em leitura" : "lida"} · aberta em{" "}
                  {formatDateTime(i.criadaEm)}
                  {i.paginasEsperadas !== null && <> · índice com {n(i.paginasEsperadas)} páginas</>}
                </p>
                {i.paginasNoManifesto > 0 && (
                  <p className="text-muted-foreground">
                    Leu {n(i.paginasNovas)} página(s) nova(s) de {n(i.paginasNoManifesto)} no manifesto (
                    {Math.round((i.paginasNovas / i.paginasNoManifesto) * 100)}%)
                    {i.paginasNoManifesto > i.paginasNovas && `; as outras ${n(i.paginasNoManifesto - i.paginasNovas)} foram reaproveitadas`}.
                  </p>
                )}
                {i.observacao && <p className="text-muted-foreground">{i.observacao}</p>}
                <ul className="mt-2 space-y-1 text-xs text-muted-foreground">
                  {i.recibos.map((r) => (
                    <li key={`${r.sha256}-${new Date(r.recebidoEm).toISOString()}`}>
                      {formatDateTime(r.recebidoEm)} · {r.evento ? `${r.evento} (${r.nomeEnviado})` : r.nomeEnviado} ·{" "}
                      {r.resultado === "novo" ? "novo" : "idêntico a arquivo já recebido"} ·{" "}
                      <span title={r.sha256} className="font-mono">
                        {r.sha256.slice(0, 12)}…
                      </span>
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ol>
        </Section>
      )}

      {!arquivos.length && !importacoes.length && (
        <EmptyState title={noCorte ? "Os autos ainda não existiam neste corte" : "Nenhum arquivo nos autos ainda"}>
          {noCorte ? "Escolha um instante posterior." : "Envie os PDFs baixados do sistema do tribunal. A leitura começa assim que o primeiro arquivo chega."}
        </EmptyState>
      )}
    </div>
  );
}

const rotuloDaAncora = (a: Ancora) => `${a.evento ?? a.arquivoNome} · p. ${n(a.numero)}${a.folha ? ` · fls. ${a.folha}` : ""}`;

/** De onde veio o achado: o caminho de relações a partir de um achado do texto. */
function Caminho({ achado, processoId, sufixo }: { achado: ResultadoBusca["achados"][number]; processoId: string; sufixo: string }) {
  if (!achado.caminho.length) return null;
  return (
    <ol className="space-y-0.5 text-xs text-muted-foreground">
      {achado.caminho.map((passo, i) => (
        <li key={i} className="flex flex-wrap items-center gap-1">
          <LinkIcon className="size-3 shrink-0" aria-hidden />
          <Link href={`/painel/autos/${processoId}/paginas/${passo.de.paginaId}${sufixo ? `?${sufixo}` : ""}`} className="underline-offset-2 hover:underline">
            {rotuloDaAncora(passo.de)}
          </Link>
          <span>
            {NOMES_RELACAO[passo.relacao]} {passo.relacao === "cita_folha" || passo.relacao === "citada_por" ? "" : "· "}
            <span className="font-mono">{passo.rotulo}</span>
            {i === achado.caminho.length - 1 ? " → esta página" : " →"}
          </span>
        </li>
      ))}
    </ol>
  );
}

/**
 * Resultado da busca híbrida com o enunciado de ausência: "não localizado" vale para
 * as páginas legíveis deste corte, nunca para os autos inteiros.
 */
async function Resultados({
  userId,
  processoId,
  consulta,
  corte,
  cobertura,
  sufixoCorte,
}: {
  userId: string;
  processoId: string;
  consulta: string;
  corte: Date | null;
  cobertura: Cobertura;
  sufixoCorte: string;
}) {
  let resultado: ResultadoBusca;
  try {
    resultado = await buscarHibrido(userId, processoId, consulta, corte);
  } catch (e) {
    console.error("[autos] falha na busca", e);
    return <p className="text-sm text-carimbo">A busca demorou demais e foi interrompida. Use termos mais específicos.</p>;
  }
  const { achados, expansao } = resultado;
  const pesquisaveis = cobertura.porEstado.legivel + cobertura.porEstado.suspeita;
  const foraDaBusca = cobertura.porEstado.aguarda_ocr + cobertura.porEstado.falha + cobertura.pendentes;
  const alcance = `Busca em ${n(pesquisaveis)} página(s) com texto, de ${n(cobertura.paginasRecebidas)} recebida(s)${
    foraDaBusca ? `; ${n(foraDaBusca)} página(s) sem texto pesquisável (aguardam OCR, falharam ou ainda não foram lidas) ficaram de fora` : ""
  }${cobertura.paginasEsperadas !== null && cobertura.paginasRecebidas < cobertura.paginasEsperadas ? `; ${n(cobertura.paginasEsperadas - cobertura.paginasRecebidas)} página(s) do índice não foram recebidas` : ""}.`;
  const sufixo = [`q=${encodeURIComponent(consulta)}`, sufixoCorte].filter(Boolean).join("&");

  if (!achados.length) {
    return (
      <div className="rounded-lg border border-dashed border-border px-4 py-4 text-sm">
        <p className="font-medium">“{consulta}” não foi localizado nas páginas legíveis deste corte.</p>
        <p className="mt-1 text-muted-foreground">{alcance} Isto não significa que o termo não conste dos autos.</p>
      </div>
    );
  }
  const porRelacao = achados.filter((a) => a.origem !== "texto").length;
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="max-w-3xl space-y-1 text-xs text-muted-foreground">
          <p>
            {achados.length} página(s): {n(achados.length - porRelacao)} pelo texto e {n(porRelacao)} por relação com elas
            {expansao.saltos > 0 && ` (até ${expansao.saltos} salto${expansao.saltos > 1 ? "s" : ""}${expansao.limiteAtingido ? ", limite de páginas atingido" : ""})`}.{" "}
            {alcance}
          </p>
          {porRelacao > 0 && (
            <p>
              Relações são ligações candidatas (mesmo valor, mesmo lote, citação de folha): indicam onde olhar e não provam, sozinhas, que se trata do
              mesmo fato.
            </p>
          )}
          {expansao.ignoradas.length > 0 && (
            <p>
              Não ligaram páginas por aparecerem em muitas delas:{" "}
              {expansao.ignoradas.map((i) => `${i.rotulo} (${i.paginas} páginas)`).join(", ")}.
            </p>
          )}
        </div>
        <SalvarBusca processoId={processoId} consulta={consulta} corte={corte?.toISOString() ?? null} />
      </div>
      <ol className="divide-y divide-border rounded-lg border border-border bg-folha">
        {achados.map((a) => (
          <li key={a.paginaId} className="space-y-1.5 px-4 py-3">
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-tinta">
              {a.origem === "relacao" ? <LinkIcon className="size-3.5" aria-hidden /> : <TextSearchIcon className="size-3.5" aria-hidden />}
              {a.origem === "texto" ? "No texto" : a.origem === "relacao" ? "Por relação" : "No texto e por relação"}
            </span>
            <Link href={`/painel/autos/${processoId}/paginas/${a.paginaId}?${sufixo}`} className="block space-y-1 hover:underline-offset-2">
              <span className="block text-sm font-medium hover:underline">
                {a.evento ?? a.arquivoNome} · p. {n(a.numero)} do PDF
                {a.folha && <> · fls. {a.folha}</>}
                {a.documentoTribunal && <> · {a.documentoTribunal}</>}
              </span>
              <span className="texto-juridico block text-sm text-muted-foreground">{a.trecho}</span>
            </Link>
            <Caminho achado={a} processoId={processoId} sufixo={sufixoCorte} />
          </li>
        ))}
      </ol>
    </div>
  );
}

export default function DossiePage({ params, searchParams }: Props) {
  return (
    <Suspense fallback={<Skeleton className="h-[32rem] w-full" />}>
      <Dossie params={params} searchParams={searchParams} />
    </Suspense>
  );
}
