import { Suspense, type ReactNode } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ChevronLeftIcon, ChevronRightIcon, ExternalLinkIcon, HistoryIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { PageHeader, Section } from "@/components/app/page-parts";
import { AutoRefresh } from "@/components/form-bits";
import { SeloEstadoPagina } from "@/components/autos/estado";
import { requireSubscriber } from "@/lib/auth";
import { formatDateTime, formatInstante } from "@/lib/format";
import { ESTADOS_PAGINA } from "@/lib/autos/classificacao";
import { autosHabilitado } from "@/lib/autos/habilitado";
import { leiturasDaPagina, paginaDoUsuario, processoDoUsuario, type LeituraHistorica } from "@/lib/autos/dossie";
import { RevisaoDaPagina } from "./revisao";

export const metadata: Metadata = { title: "Página dos autos" };

type Props = PageProps<"/painel/autos/[processoId]/paginas/[paginaId]">;
const n = (v: number) => v.toLocaleString("pt-BR");

function Item({ termo, children }: { termo: string; children: ReactNode }) {
  return (
    <div className="space-y-0.5 py-2.5">
      <dt className="text-xs text-muted-foreground">{termo}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </div>
  );
}

/** Destaca a consulta que trouxe até aqui (sem HTML: o texto dos autos é tratado como dado). */
function TextoComDestaque({ texto, consulta }: { texto: string; consulta: string }) {
  const termos = consulta
    .split(/\s+/)
    .map((t) => t.replace(/[^\p{L}\p{N}.,/-]/gu, ""))
    .filter((t) => t.length >= 3)
    .map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  if (!termos.length) return <>{texto}</>;
  const partes = texto.split(new RegExp(`(${termos.join("|")})`, "giu"));
  return (
    <>
      {partes.map((parte, i) =>
        i % 2 === 1 ? (
          <mark key={i} className="rounded-sm bg-atencao/20 px-0.5 text-grafite">
            {parte}
          </mark>
        ) : (
          parte
        ),
      )}
    </>
  );
}

/** Corte da URL: um instante no passado. Inválido ou futuro vale como "agora". */
function lerCorte(valor: unknown) {
  if (typeof valor !== "string" || !valor) return null;
  const d = new Date(valor);
  return Number.isNaN(d.getTime()) || d.getTime() >= Date.now() ? null : d;
}

async function Pagina({ params, searchParams }: Pick<Props, "params" | "searchParams">) {
  if (!autosHabilitado()) notFound();
  const viewer = await requireSubscriber();
  const { processoId, paginaId } = await params;
  const id = Number(paginaId);
  if (!Number.isSafeInteger(id) || id < 1) notFound();
  const busca = await searchParams;
  const corte = lerCorte(busca.corte);
  const noCorte = corte !== null;
  const [processo, pagina, leituras] = await Promise.all([
    processoDoUsuario(viewer.id, processoId),
    paginaDoUsuario(viewer.id, processoId, id, corte),
    leiturasDaPagina(viewer.id, id),
  ]);
  if (!processo) notFound();
  if (!pagina) {
    // A página pode existir hoje e ainda não existir no corte.
    if (noCorte && (await paginaDoUsuario(viewer.id, processoId, id))) {
      return (
        <div className="space-y-6">
          <PageHeader title="Página ainda não conhecida neste corte" description={`Os autos como estavam em ${formatInstante(corte)}.`} />
          <p className="text-sm text-muted-foreground">
            Esta página foi recebida ou lida depois do instante escolhido.{" "}
            <Link href={`/painel/autos/${processoId}/paginas/${id}`} className="text-tinta underline-offset-2 hover:underline">
              Ver a página hoje
            </Link>
          </p>
        </div>
      );
    }
    notFound();
  }
  const consulta = String(busca.q ?? "").slice(0, 200);
  const parametros = [consulta && `q=${encodeURIComponent(consulta)}`, noCorte && `corte=${encodeURIComponent(corte.toISOString())}`].filter(Boolean).join("&");
  const sufixo = parametros ? `?${parametros}` : "";
  const editavel = !noCorte;
  const original = `/api/autos/arquivos/${pagina.arquivoId}/original#page=${pagina.numero}`;

  return (
    <div className="space-y-10">
      {editavel && pagina.ocr === "na_fila" && <AutoRefresh intervalMs={4000} />}
      <PageHeader
        title={`Página ${n(pagina.numero)}${pagina.totalPaginas ? ` de ${n(pagina.totalPaginas)}` : ""}${pagina.folha ? ` · fls. ${pagina.folha}` : ""}`}
        description={
          <>
            <Link href={`/painel/autos/${processoId}${noCorte ? `?corte=${encodeURIComponent(corte.toISOString())}` : ""}`} className="text-tinta underline-offset-2 hover:underline">
              {processo.p.titulo}
            </Link>{" "}
            · {pagina.evento ?? pagina.arquivoNome}
          </>
        }
        actions={
          <>
            <Button asChild variant="outline" size="lg" disabled={!pagina.anteriorId}>
              {pagina.anteriorId ? (
                <Link href={`/painel/autos/${processoId}/paginas/${pagina.anteriorId}${sufixo}`}>
                  <ChevronLeftIcon aria-hidden />
                  Anterior
                </Link>
              ) : (
                <span aria-disabled>
                  <ChevronLeftIcon aria-hidden />
                  Anterior
                </span>
              )}
            </Button>
            <Button asChild variant="outline" size="lg" disabled={!pagina.proximaId}>
              {pagina.proximaId ? (
                <Link href={`/painel/autos/${processoId}/paginas/${pagina.proximaId}${sufixo}`}>
                  Próxima
                  <ChevronRightIcon aria-hidden />
                </Link>
              ) : (
                <span aria-disabled>
                  Próxima
                  <ChevronRightIcon aria-hidden />
                </span>
              )}
            </Button>
            <Button asChild size="lg">
              <a href={original} target="_blank" rel="noopener">
                Abrir o original nesta página
                <ExternalLinkIcon aria-hidden />
                <span className="sr-only">(abre em nova aba)</span>
              </a>
            </Button>
          </>
        }
      />

      {noCorte && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-tinta/30 bg-accent/60 px-4 py-3 text-sm">
          <p className="inline-flex items-center gap-2">
            <HistoryIcon className="size-4 shrink-0 text-tinta" aria-hidden />
            <span>
              A página como estava em <strong>{formatInstante(corte)}</strong>.
              {pagina.mudouDepoisDoCorte ? " A leitura desta página mudou depois (veja o histórico)." : " A leitura não mudou desde então."}
            </span>
          </p>
          <Link href={`/painel/autos/${processoId}/paginas/${pagina.id}${consulta ? `?q=${encodeURIComponent(consulta)}` : ""}`} className="font-medium text-tinta underline-offset-2 hover:underline">
            Ver a página hoje
          </Link>
        </div>
      )}

      <div className="grid gap-8 lg:grid-cols-[1fr_22rem]">
        <Section title="Texto lido">
          {pagina.estado === "aguarda_ocr" ? (
            <div className="rounded-lg border border-dashed border-border px-5 py-6 text-sm">
              <p className="font-medium">Página digitalizada, sem texto pesquisável.</p>
              <p className="mt-1 text-muted-foreground">
                {pagina.ocr === "na_fila"
                  ? "Na fila do OCR seletivo: o texto aparece aqui assim que a página for lida."
                  : pagina.ocr === "falha"
                    ? "O OCR não conseguiu ler esta página. Use “Reler arquivos com falha” na página dos autos ou abra o original."
                    : "O OCR seletivo ainda não leu esta página. Até lá, ela não entra na busca: abra o original para ler a imagem."}
              </p>
            </div>
          ) : pagina.estado === "vazia" ? (
            <p className="text-sm text-muted-foreground">
              {pagina.rota === "ocr"
                ? "O OCR não encontrou texto na imagem desta página (foto, página em branco digitalizada ou imagem ilegível). Confira no original."
                : "Página sem texto nem imagem além do carimbo. Confira no original se é mesmo uma página em branco."}
            </p>
          ) : pagina.estado === "falha" ? (
            <p className="text-sm text-carimbo">O leitor não conseguiu abrir esta página ({pagina.erro}). Confira no original.</p>
          ) : (
            <>
              {editavel && pagina.estado === "suspeita" && <MotivoDaRevisao pagina={pagina} />}
              {noCorte && pagina.estado === "suspeita" && (
                <p className="rounded-md bg-atencao/10 px-3 py-2 text-sm text-atencao">Neste corte, a página estava em revisão.</p>
              )}
              {editavel && pagina.revisadaEm && (
                <p className="rounded-md bg-deferido/10 px-3 py-2 text-sm text-deferido">
                  Conferida no original por {pagina.revisadaPorEmail ?? "uma pessoa da equipe"} em {formatDateTime(pagina.revisadaEm)}.
                </p>
              )}
              <pre className="texto-juridico folha max-h-[70vh] overflow-auto p-5 whitespace-pre-wrap">
                <TextoComDestaque texto={pagina.texto} consulta={consulta} />
              </pre>
              {editavel && pagina.estado === "suspeita" && <RevisaoDaPagina processoId={processoId} paginaId={pagina.id} texto={pagina.texto} />}
            </>
          )}
        </Section>

        <Section title="Âncora e leitura">
          <dl className="divide-y divide-border rounded-lg border border-border bg-folha px-4 text-sm">
            <Item termo="Estado">
              <SeloEstadoPagina estado={pagina.estado} />
              <span className="mt-0.5 block text-xs text-muted-foreground">{ESTADOS_PAGINA[pagina.estado].detalhe}</span>
            </Item>
            <Item termo="Arquivo">{pagina.arquivoNome}</Item>
            {pagina.evento && <Item termo="Evento ou peça">{pagina.evento}</Item>}
            <Item termo="Página do PDF">{n(pagina.numero)}</Item>
            <Item termo="Folha dos autos">{pagina.folha ? `fls. ${pagina.folha} (pelo carimbo)` : "carimbo de folha não reconhecido"}</Item>
            {pagina.documentoTribunal && <Item termo="Documento no tribunal">{pagina.documentoTribunal}</Item>}
            <Item termo="SHA-256 do original">
              <span className="font-mono text-xs break-all">{pagina.sha256}</span>
            </Item>
            {pagina.hashTexto && (
              <Item termo="Hash do texto">
                <span className="font-mono text-xs break-all">{pagina.hashTexto}</span>
              </Item>
            )}
            <Item termo="Leitura">
              {pagina.rota === "nativa"
                ? "texto nativo do PDF"
                : pagina.rota === "ocr"
                  ? "OCR da imagem da página"
                  : pagina.rota === "humana"
                    ? "revisão humana"
                    : "sem texto"}
              {editavel && (
                <>
                  {" "}
                  · leitor {pagina.versaoLeitor}
                  {pagina.confianca !== null && pagina.rota === "ocr" && ` · confiança ${pagina.confianca}%`}
                  {pagina.qualidade !== null && ` · ${pagina.qualidade}% plausível`} · {n(pagina.caracteres)} caracteres
                </>
              )}
              {pagina.temImagem && " · contém imagem"}
            </Item>
            {editavel && pagina.revisadaEm && (
              <Item termo="Revisão humana">
                {pagina.revisadaPorEmail ?? "equipe"}, {formatDateTime(pagina.revisadaEm)}
              </Item>
            )}
            {pagina.largura && pagina.altura && (
              <Item termo="Dimensões">
                {pagina.largura} × {pagina.altura} pt{pagina.rotacao ? `, girada ${pagina.rotacao}°` : ""}
              </Item>
            )}
            <Item termo="Registrada em">{formatInstante(pagina.registradaEm)}</Item>
            {editavel && <Item termo="Leitura atual desde">{formatInstante(pagina.lidaEm)}</Item>}
          </dl>
          <p className="text-xs text-muted-foreground">
            A âncora identifica o original (hash) e a página física. A folha vem do carimbo impresso na página, quando reconhecido; a página do PDF e a
            folha dos autos podem ser diferentes.
          </p>
          {editavel && pagina.textoNativo && pagina.textoNativo !== pagina.texto && (
            <details className="rounded-lg border border-border bg-folha px-4 py-3 text-sm">
              <summary className="cursor-pointer font-medium">Texto da camada do PDF</summary>
              <p className="mt-2 text-xs text-muted-foreground">O que o PDF trazia como texto antes do OCR, guardado para comparação.</p>
              <pre className="mt-2 max-h-60 overflow-auto font-mono text-xs whitespace-pre-wrap">{pagina.textoNativo}</pre>
            </details>
          )}
        </Section>
      </div>

      <Historico leituras={leituras} corte={corte} />
    </div>
  );
}

type Motivo = {
  divergencias: { primeira: string[]; segunda: string[] } | null;
  confianca: number | null;
  qualidade: number | null;
  rota: string | null;
};

/** Por que a página está em revisão: duas leituras discordantes, confiança baixa ou texto com caracteres improváveis. */
function MotivoDaRevisao({ pagina }: { pagina: Motivo }) {
  if (pagina.divergencias) {
    return (
      <div className="space-y-2 rounded-md bg-atencao/10 px-3 py-2 text-sm text-atencao">
        <p className="font-medium">Duas leituras do OCR discordaram nestes campos. Confira na imagem do original antes de usar.</p>
        <dl className="grid gap-x-4 gap-y-1 sm:grid-cols-[9rem_1fr]">
          <dt>Primeira leitura</dt>
          <dd className="font-mono">{pagina.divergencias.primeira.join(" · ") || "(sem o campo)"}</dd>
          <dt>Segunda leitura</dt>
          <dd className="font-mono">{pagina.divergencias.segunda.join(" · ") || "(sem o campo)"}</dd>
        </dl>
      </div>
    );
  }
  return (
    <p className="rounded-md bg-atencao/10 px-3 py-2 text-sm text-atencao">
      {pagina.rota === "ocr"
        ? `OCR com confiança baixa (${pagina.confianca ?? 0}%). Confira no original antes de citar.`
        : `Texto nativo com caracteres improváveis (${pagina.qualidade ?? 0}% plausíveis). Confira no original antes de citar.`}
    </p>
  );
}

const ROTA: Record<LeituraHistorica["rota"], string> = { nativa: "Texto do PDF", ocr: "OCR", humana: "Revisão humana" };

function descricaoDaLeitura(l: LeituraHistorica) {
  if (l.rota === "humana") return `${l.autorEmail ?? "equipe"} ${l.detalhes.corrigido ? "corrigiu o texto" : "confirmou o texto como estava"}`;
  const segunda = l.detalhes.segunda;
  return [
    l.versao,
    l.confianca !== null && `confiança ${l.confianca}%`,
    l.detalhes.dpi && `${l.detalhes.dpi} dpi`,
    l.detalhes.duracaoMs && `${(l.detalhes.duracaoMs / 1000).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} s`,
    segunda && `segunda leitura a ${segunda.dpi} dpi (${segunda.segmentacao}), confiança ${segunda.confianca}%`,
    l.detalhes.erro,
  ]
    .filter(Boolean)
    .join(" · ");
}

/** Histórico das leituras da página: cada OCR e cada revisão, com versão, autor e resultado. */
function Historico({ leituras, corte }: { leituras: LeituraHistorica[]; corte: Date | null }) {
  if (!leituras.length) return null;
  return (
    <Section title="Histórico das leituras">
      <ol className="divide-y divide-border rounded-lg border border-border bg-folha text-sm">
        {leituras.map((l) => (
          <li
            key={l.id}
            className={`grid gap-1 px-4 py-3 sm:grid-cols-[11rem_1fr] sm:gap-4 ${corte && new Date(l.criadaEm) > corte ? "opacity-60" : ""}`}
          >
            <span className="text-muted-foreground">
              {formatInstante(l.criadaEm)}
              {corte && new Date(l.criadaEm) > corte && <span className="block text-xs">depois do corte</span>}
            </span>
            <span className="space-y-1">
              <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="font-medium">{ROTA[l.rota]}</span>
                <SeloEstadoPagina estado={l.estado} className="font-normal" />
                {l.valeAgora ? (
                  <span className="text-xs text-muted-foreground">vale na página hoje</span>
                ) : (
                  l.vigente && <span className="text-xs text-muted-foreground">valeu até a leitura seguinte</span>
                )}
              </span>
              <span className="block text-xs text-muted-foreground">{descricaoDaLeitura(l)}</span>
              {l.detalhes.criticos && l.detalhes.criticos.length > 0 && (
                <span className="block text-xs text-muted-foreground">
                  Campos críticos lidos: <span className="font-mono">{l.detalhes.criticos.slice(0, 12).join(" · ")}</span>
                </span>
              )}
            </span>
          </li>
        ))}
      </ol>
    </Section>
  );
}

export default function PaginaDosAutos({ params, searchParams }: Props) {
  return (
    <Suspense fallback={<Skeleton className="h-[32rem] w-full" />}>
      <Pagina params={params} searchParams={searchParams} />
    </Suspense>
  );
}
