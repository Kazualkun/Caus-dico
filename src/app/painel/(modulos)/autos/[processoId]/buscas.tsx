"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { BookmarkPlusIcon, CircleAlertIcon, CircleCheckIcon, Loader2Icon } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { ConfirmActionButton } from "@/components/form-bits";
import { excluirConsulta, refazerConsulta, salvarConsulta, type Reproducao } from "../actions";

const instante = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "medium", timeZone: "America/Sao_Paulo" });
const quando = (iso: string) => instante.format(new Date(iso));

/** Salva a busca atual, no corte atual, para refazer depois. */
export function SalvarBusca({ processoId, consulta, corte }: { processoId: string; consulta: string; corte: string | null }) {
  const router = useRouter();
  const [pendente, iniciar] = useTransition();
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      disabled={pendente}
      onClick={() =>
        iniciar(async () => {
          const r = await salvarConsulta({ processoId, consulta, corte });
          if (r?.error) toast.error(r.error);
          else {
            toast.success(r?.mensagem ?? "Busca salva.");
            router.refresh();
          }
        })
      }
    >
      {pendente ? <Loader2Icon className="animate-spin" aria-hidden /> : <BookmarkPlusIcon aria-hidden />}
      Salvar esta busca
    </Button>
  );
}

type Salva = { id: string; consulta: string; corte: string; impressao: string; criadaEm: string; achados: number };

function Lista({ titulo, itens }: { titulo: string; itens: Reproducao["novos"] }) {
  if (!itens.length) return null;
  return (
    <div>
      <p className="font-medium">{titulo}</p>
      <ul className="ml-4 list-disc text-muted-foreground">
        {itens.map((a) => (
          <li key={`${a.arquivoSha256}:${a.numero}`}>
            {a.evento ?? a.arquivoNome} · p. {a.numero}
            {a.folha && ` · fls. ${a.folha}`}
          </li>
        ))}
      </ul>
    </div>
  );
}

function ResultadoDaReproducao({ r }: { r: Reproducao }) {
  const mesmoCorte = r.modo === "mesmo_corte";
  return (
    <div className={`space-y-2 rounded-md px-3 py-2 text-sm ${r.igual ? "bg-deferido/10" : "bg-atencao/10"}`} aria-live="polite">
      <p className={`inline-flex items-center gap-1.5 font-medium ${r.igual ? "text-deferido" : "text-atencao"}`}>
        {r.igual ? <CircleCheckIcon className="size-4" aria-hidden /> : <CircleAlertIcon className="size-4" aria-hidden />}
        {mesmoCorte
          ? r.igual
            ? `Mesmo resultado no corte de ${quando(r.corte)}: a impressão digital confere.`
            : `O resultado no corte de ${quando(r.corte)} mudou.`
          : r.igual
            ? "Nada mudou desde então: o resultado de hoje é igual."
            : `Comparado com hoje (${quando(r.corte)}), o resultado mudou.`}
      </p>
      <p className="font-mono text-xs text-muted-foreground">
        salva {r.impressaoSalva.slice(0, 16)}… · agora {r.impressaoNova.slice(0, 16)}…
      </p>
      {r.versoesMudaram.length > 0 && (
        <p className="text-atencao">Ferramentas atualizadas desde que a busca foi salva: {r.versoesMudaram.join(", ")}.</p>
      )}
      <Lista titulo="Achados que passaram a aparecer" itens={r.novos} />
      <Lista titulo="Achados que deixaram de aparecer" itens={r.sairam} />
      <Lista titulo="Achados com o texto da página mudado (OCR ou revisão)" itens={r.textoMudou} />
      {!r.igual && !r.novos.length && !r.sairam.length && !r.textoMudou.length && r.ordemMudou && (
        <p className="text-muted-foreground">Os mesmos achados, em outra ordem.</p>
      )}
    </div>
  );
}

/** Buscas salvas: refazer no mesmo corte prova a reprodução; comparar com hoje mostra o que mudou nos autos. */
export function BuscasSalvas({ consultas }: { consultas: Salva[] }) {
  const [resultados, setResultados] = useState<Record<string, Reproducao | string>>({});
  const [pendente, iniciar] = useTransition();
  const [emCurso, setEmCurso] = useState<string | null>(null);

  function refazer(id: string, modo: "mesmo_corte" | "agora") {
    setEmCurso(`${id}:${modo}`);
    iniciar(async () => {
      const r = await refazerConsulta(id, modo);
      setResultados((atual) => ({ ...atual, [id]: "error" in r ? r.error : r }));
      setEmCurso(null);
    });
  }

  return (
    <ol className="space-y-3">
      {consultas.map((c) => {
        const r = resultados[c.id];
        return (
          <li key={c.id} className="space-y-2 rounded-lg border border-border bg-folha p-4 text-sm">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="font-medium">“{c.consulta}”</p>
                <p className="text-xs text-muted-foreground">
                  Corte de {quando(c.corte)} · {c.achados} achado(s) · impressão{" "}
                  <span className="font-mono" title={c.impressao}>
                    {c.impressao.slice(0, 16)}…
                  </span>{" "}
                  · salva em {quando(c.criadaEm)}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button type="button" size="sm" variant="outline" disabled={pendente} onClick={() => refazer(c.id, "mesmo_corte")}>
                  {emCurso === `${c.id}:mesmo_corte` && <Loader2Icon className="animate-spin" aria-hidden />}
                  Refazer no mesmo corte
                </Button>
                <Button type="button" size="sm" variant="outline" disabled={pendente} onClick={() => refazer(c.id, "agora")}>
                  {emCurso === `${c.id}:agora` && <Loader2Icon className="animate-spin" aria-hidden />}
                  Comparar com hoje
                </Button>
                <ConfirmActionButton size="sm" variant="ghost" action={excluirConsulta.bind(null, c.id)} confirmText="Excluir esta busca salva?">
                  Excluir
                </ConfirmActionButton>
              </div>
            </div>
            {typeof r === "string" && <p className="text-sm text-carimbo">{r}</p>}
            {r && typeof r !== "string" && <ResultadoDaReproducao r={r} />}
          </li>
        );
      })}
    </ol>
  );
}
