import Link from "next/link";
import { CircleAlertIcon, CircleCheckIcon, CircleHelpIcon, CircleSlashIcon, FileSearchIcon, GavelIcon, OctagonAlertIcon, ScaleIcon, SearchXIcon } from "lucide-react";
import { CRITERIO, NOMES_DECISAO, type CriterioAcionado, type Decisao, type ErroMaterial } from "@/lib/autos/criterios";
import {
  EXPLICACAO_CONSEQUENCIA,
  NOMES_CONSEQUENCIA,
  NOMES_ERRO,
  NOMES_ESTADO_CONFERENCIA,
  NOMES_TIPO_FATO,
  ORDEM_CONSEQUENCIA,
  RESSALVA_ONUS,
  type Consequencia,
  type EstadoConferencia,
} from "@/lib/autos/juridico";
import { NOMES_CENARIO, type Cenario } from "@/lib/autos/tipos-validacao";
import type { AfirmacaoConferida } from "@/lib/autos/verificacao";
import { cn } from "@/lib/utils";

/*
 * A validação jurídica na tela (Etapa 3). Três regras de apresentação:
 *
 * 1. A conclusão só aparece como conclusão quando a análise foi respondida. Em
 *    bloqueio ou abstenção, o que aparece é o motivo e o que foi conferido.
 * 2. Nenhuma afirmação aparece sem o estado da conferência e a página de origem.
 * 3. Cenário do julgador e relação entre páginas vêm sempre rotulados como
 *    hipótese, nunca como prova.
 */

const DECISAO: Record<Decisao, { icone: typeof GavelIcon; cor: string; fundo: string; resumo: string }> = {
  respondida: {
    icone: CircleCheckIcon,
    cor: "text-deferido",
    fundo: "border-deferido/30 bg-deferido/5",
    resumo: "A conferência passou: fontes, datas, valores, ônus e cabimento conferidos nas páginas citadas.",
  },
  bloqueada: {
    icone: OctagonAlertIcon,
    cor: "text-carimbo",
    fundo: "border-carimbo/30 bg-carimbo/5",
    resumo: "A conclusão não é entregue: há erro material que muda o resultado, ou a cobertura dos autos não permite concluir.",
  },
  abstida: {
    icone: CircleHelpIcon,
    cor: "text-atencao",
    fundo: "border-atencao/30 bg-atencao/5",
    resumo: "Os autos lidos não sustentam uma conclusão. O que falta está abaixo, com quem resolve e como retomar.",
  },
};

export function SeloDecisao({ decisao }: { decisao: Decisao }) {
  const { icone: Icone, cor } = DECISAO[decisao];
  return (
    <span className={cn("inline-flex items-center gap-1.5 text-sm font-medium whitespace-nowrap", cor)}>
      <Icone className="size-4 shrink-0" aria-hidden />
      {NOMES_DECISAO[decisao]}
    </span>
  );
}

const CONFERENCIA: Record<EstadoConferencia, { icone: typeof CircleCheckIcon; cor: string }> = {
  verificado: { icone: CircleCheckIcon, cor: "text-deferido" },
  divergente: { icone: CircleAlertIcon, cor: "text-carimbo" },
  sem_fonte: { icone: SearchXIcon, cor: "text-carimbo" },
  depende_de_revisao: { icone: CircleHelpIcon, cor: "text-atencao" },
  imaterial: { icone: CircleSlashIcon, cor: "text-muted-foreground" },
};

export function SeloConferencia({ estado }: { estado: EstadoConferencia }) {
  const { icone: Icone, cor } = CONFERENCIA[estado];
  return (
    <span className={cn("inline-flex items-center gap-1.5 text-sm font-medium whitespace-nowrap", cor)}>
      <Icone className="size-4 shrink-0" aria-hidden />
      {NOMES_ESTADO_CONFERENCIA[estado]}
    </span>
  );
}

const COR_CONSEQUENCIA: Record<Consequencia, string> = {
  muda_o_resultado: "text-carimbo",
  muda_o_fundamento: "text-atencao",
  muda_a_forma: "text-tinta",
  imaterial: "text-muted-foreground",
};

/** Cabeçalho da análise: a decisão e o que ela significa. */
export function PainelDecisao({ decisao, children }: { decisao: Decisao; children?: React.ReactNode }) {
  const { icone: Icone, cor, fundo, resumo } = DECISAO[decisao];
  return (
    <div className={cn("space-y-3 rounded-lg border p-5", fundo)}>
      <h2 className={cn("flex items-center gap-2 font-serif text-lg font-semibold", cor)}>
        <Icone className="size-5 shrink-0" aria-hidden />
        {decisao === "respondida" ? "Resposta conferida" : decisao === "bloqueada" ? "Análise bloqueada" : "Sem base para concluir"}
      </h2>
      <p className="text-sm text-muted-foreground">{resumo}</p>
      {children}
    </div>
  );
}

/** Erros materiais agrupados pela consequência, do mais grave para o menos. */
export function ErrosMateriais({ erros }: { erros: ErroMaterial[] }) {
  if (!erros.length) {
    return <p className="text-sm text-muted-foreground">Nenhum erro material encontrado pela conferência.</p>;
  }
  return (
    <div className="space-y-5">
      {ORDEM_CONSEQUENCIA.filter((c) => erros.some((e) => e.consequencia === c)).map((c) => (
        <div key={c} className="space-y-2">
          <h3 className={cn("text-sm font-semibold", COR_CONSEQUENCIA[c])}>
            {NOMES_CONSEQUENCIA[c]} · {erros.filter((e) => e.consequencia === c).length}
          </h3>
          <p className="text-xs text-muted-foreground">{EXPLICACAO_CONSEQUENCIA[c]}</p>
          <ul className="space-y-1.5 text-sm">
            {erros
              .filter((e) => e.consequencia === c)
              .map((e, i) => (
                <li key={i} className="rounded-md border border-border bg-folha px-3 py-2">
                  <span className="font-medium">{NOMES_ERRO[e.tipo]}</span>
                  {e.essencial && e.afirmacao >= 0 && <span className="text-muted-foreground"> · afirmação essencial</span>}
                  <span className="block text-muted-foreground">{e.detalhe}</span>
                </li>
              ))}
          </ul>
        </div>
      ))}
    </div>
  );
}

/** Critérios acionados, cada um com responsável, alcance, evidência e retomada. */
export function CriteriosAcionados({ criterios }: { criterios: CriterioAcionado[] }) {
  if (!criterios.length) return null;
  return (
    <ul className="space-y-3">
      {criterios.map((a) => {
        const c = CRITERIO[a.id];
        return (
          <li key={a.id} className="space-y-2 rounded-md border border-border bg-folha px-4 py-3 text-sm">
            <p className="font-medium">
              <span className="text-muted-foreground">{a.id} · {a.tipo === "bloqueio" ? "bloqueio" : "abstenção"} · </span>
              {a.titulo}
            </p>
            <p>{a.detalhe}</p>
            {c && (
              <dl className="grid gap-x-6 gap-y-1 text-xs text-muted-foreground sm:grid-cols-2">
                <div>
                  <dt className="inline font-medium">Responsável: </dt>
                  <dd className="inline">{c.responsavel}</dd>
                </div>
                <div>
                  <dt className="inline font-medium">Alcance: </dt>
                  <dd className="inline">{c.alcance}</dd>
                </div>
                <div>
                  <dt className="inline font-medium">Evidência de correção: </dt>
                  <dd className="inline">{c.evidencia}</dd>
                </div>
                <div>
                  <dt className="inline font-medium">Retomada: </dt>
                  <dd className="inline">{c.retomada}</dd>
                </div>
              </dl>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** Afirmações com o estado da conferência, a transcrição e a página de origem. */
export function Afirmacoes({
  conferencias,
  processoId,
  sufixo = "",
  auditoria,
}: {
  conferencias: AfirmacaoConferida[];
  processoId: string;
  sufixo?: string;
  auditoria?: { afirmacao: number; estado: EstadoConferencia; motivo: string }[];
}) {
  if (!conferencias.length) return <p className="text-sm text-muted-foreground">A análise não produziu nenhuma afirmação.</p>;
  return (
    <ol className="space-y-4">
      {conferencias.map((c, i) => {
        const doAuditor = auditoria?.find((a) => a.afirmacao === i + 1);
        return (
          <li key={i} className="folha space-y-3 p-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <p className="min-w-0 flex-1 font-medium">
                <span className="text-muted-foreground">{i + 1}. </span>
                {c.afirmacao.texto}
              </p>
              <SeloConferencia estado={c.estado} />
            </div>
            {c.afirmacao.trecho && (
              <blockquote className="border-l-2 border-border pl-3 text-sm text-muted-foreground italic">
                “{c.afirmacao.trecho}”
                {!c.transcricaoLocalizada && <span className="not-italic text-carimbo"> — não localizada no texto da página citada</span>}
              </blockquote>
            )}
            <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
              {c.ancoras.length ? (
                c.ancoras.map((a) => (
                  <Link
                    key={a.paginaId}
                    href={`/painel/autos/${processoId}/paginas/${a.paginaId}${sufixo}`}
                    className="inline-flex items-center gap-1.5 text-tinta underline-offset-4 hover:underline"
                  >
                    <FileSearchIcon className="size-4 shrink-0" aria-hidden />
                    {a.arquivoNome} · p. {a.numero}
                    {a.folha ? ` · fls. ${a.folha}` : ""}
                  </Link>
                ))
              ) : (
                <span className="text-carimbo">Sem página citada</span>
              )}
            </p>
            <p className="text-xs text-muted-foreground">
              <ScaleIcon className="mr-1 inline size-3.5 align-[-2px]" aria-hidden />
              {NOMES_TIPO_FATO[c.afirmacao.tipoFato]} · ônus{" "}
              {c.onusLegal.de === "nenhum" ? "não distribuído pelo art. 373" : `d${c.onusLegal.de === "autor" ? "o autor" : "o réu"}`} ({c.onusLegal.dispositivo})
              {c.afirmacao.essencial && " · essencial para a conclusão"}
            </p>
            {doAuditor && doAuditor.estado !== "verificado" && (
              <p className="text-xs text-atencao">Auditor independente: {doAuditor.motivo}</p>
            )}
          </li>
        );
      })}
      <li className="text-xs text-muted-foreground">{RESSALVA_ONUS}</li>
    </ol>
  );
}

/** Cenários do julgador simulado, sempre rotulados como hipótese. */
export function Cenarios({ cenarios }: { cenarios: Cenario[] }) {
  if (!cenarios.length) return null;
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">
        <GavelIcon className="mr-1 inline size-4 align-[-3px]" aria-hidden />
        Cenários de uma simulação interna: posições processuais possíveis diante das afirmações verificadas. Não preveem o resultado e não
        correspondem à intenção de nenhum juiz.
      </p>
      <ul className="grid gap-3 sm:grid-cols-2">
        {cenarios.map((c, i) => (
          <li key={i} className="folha space-y-2 p-4 text-sm">
            <p className="font-serif font-semibold">{NOMES_CENARIO[c.tipo]}</p>
            <p>{c.fundamento}</p>
            <dl className="space-y-1 text-xs text-muted-foreground">
              <div>
                <dt className="inline font-medium">Efeito: </dt>
                <dd className="inline">{c.efeito}</dd>
              </div>
              <div>
                <dt className="inline font-medium">Ponto contestável: </dt>
                <dd className="inline">{c.ponto_contestavel}</dd>
              </div>
              <div>
                <dt className="inline font-medium">Mudaria se: </dt>
                <dd className="inline">{c.condicao_de_mudanca}</dd>
              </div>
            </dl>
          </li>
        ))}
      </ul>
    </div>
  );
}
