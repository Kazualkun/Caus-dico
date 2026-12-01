"use client";

import { useActionState, useState } from "react";
import Link from "next/link";
import { CircleCheckIcon, CircleDotIcon, CircleSlashIcon, ScaleIcon } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { FormError, SubmitButton } from "@/components/form-bits";
import { NOMES_ESTADO_EXIGENCIA, type EstadoExigencia, type Exigencia, type Sugestao } from "@/lib/autos/rito";
import { cn } from "@/lib/utils";
import { anotarPiloto, decidirExigencia } from "../../actions";

/*
 * O roteiro do rito na tela (Etapa 4). Cada item é uma exigência do rito, com o
 * dispositivo e a consequência de não atender. O sistema sugere o que olhar; a
 * decisão é do advogado, com justificativa, e nada aqui redige a peça.
 */

const VISUAL: Record<EstadoExigencia, { icone: typeof CircleDotIcon; cor: string }> = {
  pendente: { icone: CircleDotIcon, cor: "text-atencao" },
  atendida: { icone: CircleCheckIcon, cor: "text-deferido" },
  nao_se_aplica: { icone: CircleSlashIcon, cor: "text-muted-foreground" },
};

const instante = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short", timeZone: "America/Sao_Paulo" });

export type ItemNaTela = {
  exigencia: Exigencia;
  estado: EstadoExigencia;
  justificativa: string | null;
  vinculos: { questoes: string[]; achados: number[] };
  decididoEm: Date | string | null;
  sugestao: Sugestao;
};

export function ItemDoRoteiro({
  processoId,
  item,
  questoes,
  achados,
}: {
  processoId: string;
  item: ItemNaTela;
  questoes: { id: string; pergunta: string; decisao: string | null }[];
  achados: { id: number; titulo: string; estado: string }[];
}) {
  const [state, action] = useActionState(decidirExigencia, undefined);
  const [aberto, setAberto] = useState(false);
  const { icone: Icone, cor } = VISUAL[item.estado];
  const e = item.exigencia;

  // Sugestão primeiro, depois o que já estava vinculado (o advogado pode ter ligado algo fora da sugestão).
  const questoesVisiveis = questoes.filter((q) => item.sugestao.questoes.includes(q.id) || item.vinculos.questoes.includes(q.id));
  const achadosVisiveis = achados.filter((a) => item.sugestao.achados.includes(a.id) || item.vinculos.achados.includes(a.id));

  return (
    <li className="folha space-y-3 p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <p className="min-w-0 flex-1 font-medium">
          <span className="text-muted-foreground">{e.id} · </span>
          {e.titulo}
        </p>
        <span className={cn("inline-flex items-center gap-1.5 text-sm font-medium whitespace-nowrap", cor)}>
          <Icone className="size-4 shrink-0" aria-hidden />
          {NOMES_ESTADO_EXIGENCIA[item.estado]}
        </span>
      </div>
      <p className="text-sm">{e.conferir}</p>
      <dl className="space-y-1 text-xs text-muted-foreground">
        <div>
          <dt className="inline font-medium">Fundamento: </dt>
          <dd className="inline">{e.dispositivo}</dd>
        </div>
        <div>
          <dt className="inline font-medium">Se ficar de fora: </dt>
          <dd className="inline">{e.consequencia}</dd>
        </div>
      </dl>

      {item.justificativa && (
        <p className="text-sm">
          <span className="font-medium">Sua anotação: </span>
          {item.justificativa}
          {item.decididoEm && <span className="text-muted-foreground"> · {instante.format(new Date(item.decididoEm))}</span>}
        </p>
      )}
      {(item.vinculos.questoes.length > 0 || item.vinculos.achados.length > 0) && (
        <p className="text-xs text-muted-foreground">
          Vinculado: {item.vinculos.questoes.length} questão(ões) e {item.vinculos.achados.length} achado(s) dos autos.
        </p>
      )}

      {aberto ? (
        <form action={action} className="space-y-3 border-t border-border pt-3">
          <input type="hidden" name="processoId" value={processoId} />
          <input type="hidden" name="exigencia" value={e.id} />

          {(questoesVisiveis.length > 0 || achadosVisiveis.length > 0) && (
            <fieldset className="space-y-2">
              <legend className="text-sm font-medium">
                Material dos autos que pode cobrir este item
                {item.sugestao.pistas.length > 0 && (
                  <span className="font-normal text-muted-foreground"> (sugerido por: {item.sugestao.pistas.join(", ")})</span>
                )}
              </legend>
              <p className="text-xs text-muted-foreground">
                Sugestão por palavras, não prova: confira se a questão realmente cobre a exigência antes de vincular.
              </p>
              {questoesVisiveis.map((q) => (
                <label key={q.id} className="flex items-start gap-2 text-sm">
                  <input type="checkbox" name="questao" value={q.id} defaultChecked={item.vinculos.questoes.includes(q.id)} className="mt-1" />
                  <span>
                    <Link href={`/painel/autos/${processoId}/questoes/${q.id}`} className="text-tinta underline-offset-4 hover:underline">
                      {q.pergunta}
                    </Link>
                    {q.decisao && <span className="text-muted-foreground"> · {q.decisao}</span>}
                  </span>
                </label>
              ))}
              {achadosVisiveis.map((a) => (
                <label key={a.id} className="flex items-start gap-2 text-sm">
                  <input type="checkbox" name="achado" value={a.id} defaultChecked={item.vinculos.achados.includes(a.id)} className="mt-1" />
                  <span>
                    {a.titulo} <span className="text-muted-foreground">· achado {a.estado}</span>
                  </span>
                </label>
              ))}
            </fieldset>
          )}

          <div className="space-y-1.5">
            <Label htmlFor={`nota-${e.id}`}>Onde foi coberto, ou por que não se aplica</Label>
            <Textarea id={`nota-${e.id}`} name="justificativa" rows={2} maxLength={1000} defaultValue={item.justificativa ?? ""} />
          </div>
          <FormError message={state?.error} />
          <div className="flex flex-wrap gap-2">
            <SubmitButton className="h-9 px-4" name="estado" value="atendida" pendingText="…">
              Marcar como coberto
            </SubmitButton>
            <SubmitButton className="h-9 px-4" variant="outline" name="estado" value="nao_se_aplica" pendingText="…">
              Não se aplica
            </SubmitButton>
            {item.estado !== "pendente" && (
              <SubmitButton className="h-9 px-4" variant="outline" name="estado" value="pendente" pendingText="…">
                Voltar para a lista
              </SubmitButton>
            )}
            <Button type="button" variant="ghost" size="sm" onClick={() => setAberto(false)}>
              Cancelar
            </Button>
          </div>
        </form>
      ) : (
        <button type="button" onClick={() => setAberto(true)} className="text-sm font-medium text-tinta underline-offset-4 hover:underline">
          {item.estado === "pendente" ? "Registrar este item" : "Mudar o registro"}
        </button>
      )}
    </li>
  );
}

/** Tempo ativo do advogado e avaliação do caso: a parte da medição que o sistema não deriva. */
export function AnotarPiloto({
  processoId,
  minutosAtivos,
  observacao,
  anotadoEm,
}: {
  processoId: string;
  minutosAtivos: number | null;
  observacao: string | null;
  anotadoEm: Date | string | null;
}) {
  const [state, action] = useActionState(anotarPiloto, undefined);
  return (
    <form action={action} className="grid max-w-3xl gap-4 rounded-lg border border-border bg-folha p-5 sm:grid-cols-[12rem_1fr]">
      <input type="hidden" name="processoId" value={processoId} />
      <div className="space-y-1.5">
        <Label htmlFor="minutosAtivos">Minutos ativos no caso</Label>
        <Input id="minutosAtivos" name="minutosAtivos" inputMode="numeric" defaultValue={minutosAtivos ?? ""} placeholder="ex.: 180" />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="observacao">Sua avaliação (qualidade, o que ajudou, o que atrapalhou)</Label>
        <Textarea id="observacao" name="observacao" rows={3} maxLength={2000} defaultValue={observacao ?? ""} />
      </div>
      <div className="space-y-2 sm:col-span-2">
        <p className="text-xs text-muted-foreground">
          <ScaleIcon className="mr-1 inline size-3.5 align-[-2px]" aria-hidden />
          É com este número que a comparação com a rotina convencional vai ser feita: conte o tempo que você passou trabalhando no caso, não o
          tempo de relógio.
          {anotadoEm && ` Última anotação: ${instante.format(new Date(anotadoEm))}.`}
        </p>
        <FormError message={state?.error} />
        <SubmitButton className="h-9 px-4" pendingText="Salvando…">
          Salvar a medida
        </SubmitButton>
      </div>
    </form>
  );
}
