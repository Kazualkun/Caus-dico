"use client";

import { useActionState, useState } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { FormError, SubmitButton } from "@/components/form-bits";
import { RAMOS, type Ramo } from "@/lib/prazos/calculo";
import { criarDossie } from "./actions";

const selectClasse = "h-9 w-full rounded-lg border border-input bg-folha px-2.5 text-sm";

export function NovoDossieForm({
  processos,
  clientes,
}: {
  /** Processos cadastrados que ainda não têm autos. */
  processos: { id: string; titulo: string; numero: string | null }[];
  clientes: { id: string; nome: string }[];
}) {
  const [state, action] = useActionState(criarDossie, undefined);
  const [escolha, setEscolha] = useState(processos[0]?.id ?? "novo");
  const novo = escolha === "novo";

  return (
    <form action={action} className="grid gap-4 rounded-lg border border-border bg-folha p-5 sm:grid-cols-2">
      <div className="space-y-1.5 sm:col-span-2">
        <Label htmlFor="processoId">Processo</Label>
        <select id="processoId" name="processoId" className={selectClasse} value={escolha} onChange={(e) => setEscolha(e.target.value)}>
          {processos.map((p) => (
            <option key={p.id} value={p.id}>
              {p.titulo}
              {p.numero ? ` (${p.numero})` : ""}
            </option>
          ))}
          <option value="novo">Cadastrar um processo novo</option>
        </select>
      </div>
      {novo && (
        <>
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="titulo">Nome do processo</Label>
            <Input id="titulo" name="titulo" required placeholder="Ex.: Cobrança — Construtora x Condomínio" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="numero">Número (opcional)</Label>
            <Input id="numero" name="numero" inputMode="numeric" placeholder="0000000-00.0000.0.00.0000" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="ramo">Ramo</Label>
            <select id="ramo" name="ramo" className={selectClasse} defaultValue="civel">
              {(Object.keys(RAMOS) as Ramo[]).map((r) => (
                <option key={r} value={r}>
                  {RAMOS[r].nome}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="clienteDossie">Cliente (opcional)</Label>
            <select id="clienteDossie" name="clienteId" className={selectClasse} defaultValue="">
              <option value="">Sem vínculo</option>
              {clientes.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.nome}
                </option>
              ))}
            </select>
          </div>
        </>
      )}
      <div className="space-y-3 sm:col-span-2">
        <FormError message={state?.error} />
        <SubmitButton className="h-9 px-4" pendingText="Abrindo…">
          Abrir os autos
        </SubmitButton>
      </div>
    </form>
  );
}
