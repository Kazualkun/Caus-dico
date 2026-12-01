import Link from "next/link";
import {
  CircleAlertIcon,
  CircleCheckIcon,
  CircleDashedIcon,
  CircleMinusIcon,
  CircleXIcon,
  ClockIcon,
  LockIcon,
  ScanTextIcon,
} from "lucide-react";
import { ESTADOS_PAGINA, type EstadoPagina } from "@/lib/autos/classificacao";
import type { Cobertura, Intervalo } from "@/lib/autos/dossie";
import { cn } from "@/lib/utils";

/*
 * Estados da leitura dos autos na tela: sempre ícone e rótulo, nunca só a cor.
 */

const n = (v: number) => v.toLocaleString("pt-BR");

/** `trecho`: o nome no meio da frase ("p. 1–10: legível"). */
const VISUAL: Record<EstadoPagina | "pendente", { icone: typeof ClockIcon; texto: string; barra: string; nome: string; trecho: string }> = {
  legivel: { icone: CircleCheckIcon, texto: "text-deferido", barra: "bg-deferido", nome: ESTADOS_PAGINA.legivel.nome, trecho: "legível" },
  suspeita: { icone: CircleAlertIcon, texto: "text-atencao", barra: "bg-atencao", nome: ESTADOS_PAGINA.suspeita.nome, trecho: "em revisão" },
  aguarda_ocr: { icone: ScanTextIcon, texto: "text-tinta", barra: "bg-tinta/55", nome: ESTADOS_PAGINA.aguarda_ocr.nome, trecho: "aguarda OCR" },
  vazia: { icone: CircleMinusIcon, texto: "text-muted-foreground", barra: "bg-border", nome: ESTADOS_PAGINA.vazia.nome, trecho: "sem conteúdo" },
  falha: { icone: CircleXIcon, texto: "text-carimbo", barra: "bg-carimbo", nome: ESTADOS_PAGINA.falha.nome, trecho: "falha na leitura" },
  pendente: { icone: CircleDashedIcon, texto: "text-muted-foreground", barra: "bg-muted", nome: "Ainda não lida", trecho: "ainda não lida" },
};

/** "820 KB", "12,4 MB". */
export function tamanhoDoArquivo(bytes: number) {
  const kb = bytes / 1024;
  return kb < 1024 ? `${Math.max(1, Math.round(kb)).toLocaleString("pt-BR")} KB` : `${(kb / 1024).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} MB`;
}

export function SeloEstadoPagina({ estado, className }: { estado: EstadoPagina | "pendente"; className?: string }) {
  const { icone: Icone, texto, nome } = VISUAL[estado];
  return (
    <span className={cn("inline-flex items-center gap-1.5 text-sm font-medium whitespace-nowrap", texto, className)}>
      <Icone className="size-4 shrink-0" aria-hidden />
      {nome}
    </span>
  );
}

type StatusArquivo = "na_fila" | "processando" | "concluido" | "protegido" | "falha";

const STATUS_ARQUIVO: Record<StatusArquivo, { icone: typeof ClockIcon; texto: string; nome: string }> = {
  na_fila: { icone: ClockIcon, texto: "text-tinta", nome: "Na fila de leitura" },
  processando: { icone: ClockIcon, texto: "text-tinta", nome: "Em leitura" },
  concluido: { icone: CircleCheckIcon, texto: "text-deferido", nome: "Lido" },
  protegido: { icone: LockIcon, texto: "text-carimbo", nome: "Protegido por senha" },
  falha: { icone: CircleXIcon, texto: "text-carimbo", nome: "Falha na leitura" },
};

type StatusOcr = "na_fila" | "processando" | "concluido" | "falha" | "indisponivel";

/** Situação do OCR seletivo de um arquivo, em texto ("OCR: 3 de 5 páginas"). */
export function SituacaoOcr({ status, feitas, total, erro }: { status: StatusOcr | null; feitas: number; total: number; erro: string | null }) {
  if (!status) return null;
  const texto =
    status === "na_fila"
      ? `OCR seletivo na fila: ${n(total)} página(s) digitalizada(s) ou duvidosa(s)`
      : status === "processando"
        ? `OCR seletivo em andamento: ${n(Math.min(feitas, total))} de ${n(total)} página(s)`
        : status === "concluido"
          ? `OCR seletivo concluído em ${n(total)} página(s)`
          : status === "indisponivel"
            ? `OCR indisponível neste servidor${erro ? `: ${erro}` : ""}`
            : `OCR com falha${erro ? `: ${erro}` : ""}`;
  const tom = status === "falha" ? "text-carimbo" : status === "indisponivel" ? "text-atencao" : status === "concluido" ? "text-muted-foreground" : "text-tinta";
  return (
    <p className={cn("inline-flex items-center gap-1.5 text-xs", tom)}>
      <ScanTextIcon className="size-3.5 shrink-0" aria-hidden />
      {texto}
    </p>
  );
}

export function SeloArquivo({ status }: { status: StatusArquivo }) {
  const { icone: Icone, texto, nome } = STATUS_ARQUIVO[status];
  return (
    <span className={cn("inline-flex items-center gap-1.5 text-sm font-medium whitespace-nowrap", texto)}>
      <Icone className="size-4 shrink-0" aria-hidden />
      {nome}
    </span>
  );
}

/** Barra proporcional (decorativa; os números estão no texto ao lado). */
function Barra({ partes }: { partes: { estado: EstadoPagina | "pendente"; valor: number }[] }) {
  const total = partes.reduce((a, p) => a + p.valor, 0);
  if (!total) return null;
  return (
    <div className="flex h-2 overflow-hidden rounded-full bg-muted" aria-hidden>
      {partes
        .filter((p) => p.valor > 0)
        .map((p) => (
          <div key={p.estado} className={VISUAL[p.estado].barra} style={{ width: `${(p.valor / total) * 100}%` }} />
        ))}
    </div>
  );
}

const pct = (parte: number, todo: number) =>
  todo ? `${(Math.floor((parte / todo) * 1000) / 10).toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%` : "—";

/**
 * Cobertura com denominadores separados: o recebimento é medido contra o índice
 * oficial (esperadas), a leitura contra o que chegou (recebidas). Um número nunca
 * empresta o denominador do outro.
 */
export function PainelCobertura({ c }: { c: Cobertura }) {
  const estados: (EstadoPagina | "pendente")[] = ["legivel", "suspeita", "aguarda_ocr", "vazia", "falha", "pendente"];
  const valor = (e: EstadoPagina | "pendente") => (e === "pendente" ? c.pendentes : c.porEstado[e]);
  return (
    <div className="grid gap-6 lg:grid-cols-[18rem_1fr]">
      <div className="folha space-y-3 p-5">
        <h3 className="text-sm font-semibold">Recebimento</h3>
        <dl className="space-y-2 text-sm">
          <div className="flex justify-between gap-4">
            <dt className="text-muted-foreground">Esperadas pelo índice</dt>
            <dd className="font-medium tabular-nums">{c.paginasEsperadas === null ? "não informado" : n(c.paginasEsperadas)}</dd>
          </div>
          <div className="flex justify-between gap-4">
            <dt className="text-muted-foreground">Recebidas</dt>
            <dd className="font-medium tabular-nums">{n(c.paginasRecebidas)}</dd>
          </div>
          {c.paginasEsperadas !== null && (
            <div className="flex justify-between gap-4">
              <dt className="text-muted-foreground">Das esperadas</dt>
              <dd className={cn("font-medium tabular-nums", c.paginasRecebidas < c.paginasEsperadas && "text-atencao")}>
                {pct(c.paginasRecebidas, c.paginasEsperadas)}
              </dd>
            </div>
          )}
        </dl>
        <p className="text-xs text-muted-foreground">
          {c.paginasEsperadas === null
            ? "Informe o total de páginas do índice do tribunal no próximo envio para medir o que falta receber."
            : c.paginasRecebidas < c.paginasEsperadas
              ? `Faltam ${n(c.paginasEsperadas - c.paginasRecebidas)} páginas do índice. Conclusões que dependam delas ficam condicionadas.`
              : c.paginasRecebidas > c.paginasEsperadas
                ? "Chegaram mais páginas do que o índice informado: confira se há volumes repetidos ou um índice desatualizado."
                : "Todas as páginas do índice foram recebidas."}
          {c.arquivosSemContagem > 0 && ` ${c.arquivosSemContagem} arquivo(s) ainda não aberto(s): as páginas deles ainda não entraram na conta.`}
        </p>
      </div>

      <div className="folha space-y-4 p-5">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h3 className="text-sm font-semibold">Leitura das {n(c.paginasRecebidas)} páginas recebidas</h3>
          <span className="text-sm text-muted-foreground">{pct(c.porEstado.legivel, c.paginasRecebidas)} legíveis</span>
        </div>
        <Barra partes={estados.map((estado) => ({ estado, valor: valor(estado) }))} />
        <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2 xl:grid-cols-3">
          {estados.map((e) => (
            <div key={e} className="flex items-center justify-between gap-3">
              <dt>
                <SeloEstadoPagina estado={e} className="font-normal" />
              </dt>
              <dd className="font-medium tabular-nums">{n(valor(e))}</dd>
            </div>
          ))}
        </dl>
        <p className="text-xs text-muted-foreground">
          {n(c.arquivos)} arquivo(s) no dossiê
          {c.duplicatasExatas > 0 && `, ${n(c.duplicatasExatas)} reenvio(s) idêntico(s) reaproveitado(s) sem nova leitura`}
          {c.possiveisVersoes > 0 && `, ${n(c.possiveisVersoes)} possível(is) versão(ões) de outro arquivo`}
          {c.protegidos > 0 && `, ${n(c.protegidos)} protegido(s) por senha`}
          {c.falhas > 0 && `, ${n(c.falhas)} com falha na leitura`}.
          {c.lidasPorOcr > 0 && ` ${n(c.lidasPorOcr)} página(s) lida(s) por OCR.`}
          {c.revisadas > 0 && ` ${n(c.revisadas)} página(s) conferida(s) por uma pessoa.`}
          {c.ocrNaFila > 0 && ` OCR em andamento: ${n(c.ocrNaFila)} página(s) na fila.`} Páginas que aguardam OCR ainda não entram na busca.
        </p>
        {c.ocrIndisponivel > 0 && (
          <p className="rounded-md bg-atencao/10 px-3 py-2 text-xs text-atencao">
            O OCR não está disponível neste servidor: as páginas digitalizadas de {n(c.ocrIndisponivel)} arquivo(s) continuam aguardando. Use
            “Reler arquivos com falha” depois que o OCR for instalado.
          </p>
        )}
      </div>
    </div>
  );
}

/** Páginas seguidas no mesmo estado, como intervalos com link para a primeira página. */
/** `sufixo`: parâmetros que os links levam (o corte, quando há). */
export function MapaDoArquivo({ processoId, intervalos, sufixo = "" }: { processoId: string; intervalos: Intervalo[]; sufixo?: string }) {
  const limite = 60;
  const mostrados = intervalos.slice(0, limite);
  const totalPaginas = intervalos.reduce((a, i) => a + (i.ate - i.de + 1), 0);
  return (
    <div className="space-y-2">
      <div className="flex h-3 overflow-hidden rounded-sm bg-muted" aria-hidden>
        {intervalos.map((i) => (
          <div
            key={`${i.estado}-${i.de}`}
            className={cn(VISUAL[i.estado].barra, "border-r border-folha/60 last:border-r-0")}
            style={{ width: `${((i.ate - i.de + 1) / totalPaginas) * 100}%` }}
          />
        ))}
      </div>
      <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
        {mostrados.map((i) => {
          const rotulo = `${i.de === i.ate ? `p. ${n(i.de)}` : `p. ${n(i.de)}–${n(i.ate)}`}: ${VISUAL[i.estado].trecho}`;
          return (
            <li key={`${i.estado}-${i.de}`} className={VISUAL[i.estado].texto}>
              {i.paginaId ? (
                <Link href={`/painel/autos/${processoId}/paginas/${i.paginaId}${sufixo ? `?${sufixo}` : ""}`} className="underline-offset-2 hover:underline">
                  {rotulo}
                </Link>
              ) : (
                rotulo
              )}
            </li>
          );
        })}
        {intervalos.length > limite && <li className="text-muted-foreground">e mais {n(intervalos.length - limite)} intervalos</li>}
      </ul>
    </div>
  );
}
