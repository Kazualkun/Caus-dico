"use client";

import { useActionState, useState } from "react";
import Link from "next/link";
import { ScaleIcon } from "lucide-react";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { FormError, SubmitButton } from "@/components/form-bits";
import { SeloDecisao } from "@/components/autos/validacao";
import { NOMES_ATO } from "@/lib/autos/juridico";
import type { QuestaoNaLista } from "@/lib/autos/questoes";
import { criarQuestao } from "../actions";

/*
 * Questões jurídicas sobre os autos (Etapa 3). O formulário pede o que a regra
 * precisa para conferir a resposta: o polo que o advogado representa (ônus do
 * CPC art. 373), o rito (alcance da tabela de vias) e o ato em exame (cabimento).
 */

const selectClasse = "h-9 w-full rounded-lg border border-input bg-folha px-2.5 text-sm";

const RITOS = ["Procedimento comum cível", "Juizado Especial Cível", "Execução ou cumprimento de sentença", "Outro rito"];
const ATOS = ["nenhum", "sentenca", "decisao_interlocutoria", "decisao_monocratica", "acordao", "despacho", "citacao"] as const;

const instante = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short", timeZone: "America/Sao_Paulo" });

export function NovaQuestao({ processoId }: { processoId: string }) {
  const [state, action] = useActionState(criarQuestao, undefined);
  const [aberto, setAberto] = useState(false);

  if (!aberto) {
    return (
      <button type="button" onClick={() => setAberto(true)} className="text-sm font-medium text-tinta underline-offset-4 hover:underline">
        Fazer uma pergunta jurídica sobre estes autos
      </button>
    );
  }
  return (
    <form action={action} className="grid gap-4 rounded-lg border border-border bg-folha p-5 sm:grid-cols-2">
      <input type="hidden" name="processoId" value={processoId} />
      <div className="space-y-1.5 sm:col-span-2">
        <Label htmlFor="pergunta">Questão jurídica</Label>
        <Textarea
          id="pergunta"
          name="pergunta"
          required
          rows={3}
          maxLength={1000}
          placeholder="Ex.: A transferência de R$ 60.000,00 do lote R-17 quita parte do saldo cobrado?"
        />
        <p className="text-xs text-muted-foreground">
          A análise responde só com as páginas destes autos, cita a folha de cada afirmação e passa por conferência de fonte, data, valor, ônus
          e cabimento antes de aparecer aqui.
        </p>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="polo">Quem você representa</Label>
        <select id="polo" name="polo" className={selectClasse} defaultValue="autor">
          <option value="autor">A parte autora</option>
          <option value="reu">A parte ré</option>
        </select>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="rito">Rito</Label>
        <select id="rito" name="rito" className={selectClasse} defaultValue={RITOS[0]}>
          {RITOS.map((r) => (
            <option key={r} value={r}>
              {r}
            </option>
          ))}
        </select>
      </div>
      <div className="space-y-1.5 sm:col-span-2">
        <Label htmlFor="ato">Ato em exame (para questões de via e prazo)</Label>
        <select id="ato" name="ato" className={selectClasse} defaultValue="nenhum">
          {ATOS.map((a) => (
            <option key={a} value={a}>
              {NOMES_ATO[a]}
            </option>
          ))}
        </select>
      </div>
      <div className="space-y-3 sm:col-span-2">
        <FormError message={state?.error} />
        <SubmitButton className="h-9 px-4" pendingText="Enviando…">
          Analisar
        </SubmitButton>
      </div>
    </form>
  );
}

export function ListaDeQuestoes({ processoId, questoes }: { processoId: string; questoes: QuestaoNaLista[] }) {
  if (!questoes.length) return null;
  return (
    <ul className="divide-y divide-border rounded-lg border border-border bg-folha">
      {questoes.map((q) => (
        <li key={q.id}>
          <Link href={`/painel/autos/${processoId}/questoes/${q.id}`} className="grid gap-1 px-4 py-3 hover:bg-muted/40 sm:grid-cols-[1fr_auto] sm:gap-4">
            <span className="min-w-0">
              <span className="block font-medium">{q.pergunta}</span>
              <span className="block text-sm text-muted-foreground">
                <ScaleIcon className="mr-1 inline size-3.5 align-[-2px]" aria-hidden />
                {q.polo === "autor" ? "Representando a autora" : "Representando a ré"} · {q.rito}
                {q.ato !== "nenhum" && ` · ${NOMES_ATO[q.ato]}`}
                {q.ultimaEm && ` · ${instante.format(new Date(q.ultimaEm))}`}
              </span>
            </span>
            <span className="text-sm sm:self-center sm:text-right">
              {q.ultimoStatus === "concluida" && q.ultimaDecisao ? (
                <>
                  <SeloDecisao decisao={q.ultimaDecisao} />
                  {q.mudamResultado > 0 && (
                    <span className="block text-xs text-carimbo">
                      {q.mudamResultado} erro(s) que mudam o resultado
                    </span>
                  )}
                </>
              ) : q.ultimoStatus === "erro" ? (
                <span className="text-carimbo">Falhou</span>
              ) : (
                <span className="text-tinta">Em andamento…</span>
              )}
              {q.analises > 1 && <span className="block text-xs text-muted-foreground">{q.analises} análises</span>}
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
