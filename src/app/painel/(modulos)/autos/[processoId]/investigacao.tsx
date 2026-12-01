"use client";

import { useActionState, useState } from "react";
import Link from "next/link";
import { CircleAlertIcon, CircleDotIcon, CircleSlashIcon, FileSearchIcon } from "lucide-react";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { FormError, SubmitButton } from "@/components/form-bits";
import { DETECTORES, NOMES_ESTADO_ACHADO, type AchadoNaTela, type Detector, type EstadoAchado } from "@/lib/autos/tipos-validacao";
import { cn } from "@/lib/utils";
import { decidirAchado } from "../actions";

/*
 * Achados da investigação (M05) na tela: cada um é hipótese com indício,
 * diligência e condição de descarte. A decisão é do advogado, com justificativa,
 * e o achado não é apagado: fica com autor e data.
 */

const VISUAL: Record<EstadoAchado, { icone: typeof CircleDotIcon; cor: string }> = {
  aberto: { icone: CircleDotIcon, cor: "text-atencao" },
  confirmado: { icone: CircleAlertIcon, cor: "text-carimbo" },
  parcial: { icone: CircleAlertIcon, cor: "text-atencao" },
  refutado: { icone: CircleSlashIcon, cor: "text-muted-foreground" },
};

const instante = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short", timeZone: "America/Sao_Paulo" });

export function Achados({ processoId, achados, sufixo = "" }: { processoId: string; achados: AchadoNaTela[]; sufixo?: string }) {
  if (!achados.length) {
    return (
      <p className="text-sm text-muted-foreground">
        Nenhum sinal na varredura: nenhuma folha citada e ausente, nenhum valor repetido no mesmo identificador, nenhuma leitura divergente
        pendente. A varredura roda quando uma versão dos autos termina de ser lida.
      </p>
    );
  }
  return (
    <ul className="space-y-4">
      {achados.map((a) => (
        <Item key={a.id} processoId={processoId} achado={a} sufixo={sufixo} />
      ))}
    </ul>
  );
}

function Item({ processoId, achado, sufixo }: { processoId: string; achado: AchadoNaTela; sufixo: string }) {
  const [state, action] = useActionState(decidirAchado, undefined);
  const [aberto, setAberto] = useState(false);
  const { icone: Icone, cor } = VISUAL[achado.estado as EstadoAchado];
  const familia = DETECTORES[achado.detector as Detector]?.familia ?? "Sinal dos autos";

  return (
    <li className="folha space-y-3 p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <p className="min-w-0 flex-1 font-medium">{achado.titulo}</p>
        <span className={cn("inline-flex items-center gap-1.5 text-sm font-medium whitespace-nowrap", cor)}>
          <Icone className="size-4 shrink-0" aria-hidden />
          {NOMES_ESTADO_ACHADO[achado.estado as EstadoAchado]}
        </span>
      </div>
      <p className="text-sm">{achado.indicio}</p>
      <dl className="space-y-1 text-xs text-muted-foreground">
        <div>
          <dt className="inline font-medium">Família do sinal: </dt>
          <dd className="inline">{familia}</dd>
        </div>
        <div>
          <dt className="inline font-medium">O que conferir: </dt>
          <dd className="inline">{achado.diligencia}</dd>
        </div>
        <div>
          <dt className="inline font-medium">Condição de descarte: </dt>
          <dd className="inline">{achado.descarte}</dd>
        </div>
      </dl>
      {achado.paginas.length > 0 && (
        <p className="flex flex-wrap gap-x-3 gap-y-1 text-sm">
          {achado.paginas.map((p) => (
            <Link
              key={p.paginaId}
              href={`/painel/autos/${processoId}/paginas/${p.paginaId}${sufixo}`}
              className="inline-flex items-center gap-1.5 text-tinta underline-offset-4 hover:underline"
            >
              <FileSearchIcon className="size-4 shrink-0" aria-hidden />
              {p.rotulo}
            </Link>
          ))}
        </p>
      )}
      {!achado.sinalAtivo && <p className="text-xs text-muted-foreground">A última varredura não encontrou mais este sinal nos autos.</p>}
      {achado.justificativa && (
        <p className="text-sm">
          <span className="font-medium">Decisão: </span>
          {achado.justificativa}
          {achado.decididoEm && <span className="text-muted-foreground"> · {instante.format(new Date(achado.decididoEm))}</span>}
        </p>
      )}
      {aberto ? (
        <form action={action} className="space-y-3 border-t border-border pt-3">
          <input type="hidden" name="achadoId" value={achado.id} />
          <Textarea name="justificativa" rows={2} required maxLength={1000} placeholder="O que você conferiu e onde (ex.: a folha 99 não existe; a citação é erro da peça)." />
          <FormError message={state?.error} />
          <div className="flex flex-wrap gap-2">
            <SubmitButton className="h-9 px-4" name="estado" value="confirmado" pendingText="…">
              Confirmar
            </SubmitButton>
            <SubmitButton className="h-9 px-4" variant="outline" name="estado" value="parcial" pendingText="…">
              Confirmar em parte
            </SubmitButton>
            <SubmitButton className="h-9 px-4" variant="outline" name="estado" value="refutado" pendingText="…">
              Refutar
            </SubmitButton>
            <Button type="button" variant="ghost" size="sm" onClick={() => setAberto(false)}>
              Cancelar
            </Button>
          </div>
        </form>
      ) : (
        <button type="button" onClick={() => setAberto(true)} className="text-sm font-medium text-tinta underline-offset-4 hover:underline">
          {achado.estado === "aberto" ? "Registrar o que você conferiu" : "Mudar a decisão"}
        </button>
      )}
    </li>
  );
}
