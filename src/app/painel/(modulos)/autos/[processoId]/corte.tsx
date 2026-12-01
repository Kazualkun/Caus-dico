"use client";

import { useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { HistoryIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

const selectClasse = "h-9 rounded-lg border border-input bg-folha px-2.5 text-sm";

/** datetime-local (horário de Brasília) para ISO; o navegador pode estar em outro fuso. */
function deBrasilia(valor: string) {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/.test(valor)) return null;
  const d = new Date(`${valor.length === 16 ? `${valor}:59` : valor}-03:00`);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

/**
 * Escolhe o corte de conhecimento: o estado de agora, o fim da leitura de uma
 * versão ou outro instante. Mantém a busca atual na URL.
 */
export function SeletorDeCorte({ versoes, atual }: { versoes: { versao: number; instante: string; rotulo: string }[]; atual: string | null }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [manual, setManual] = useState("");
  const [mostrarManual, setMostrarManual] = useState(false);
  const [erro, setErro] = useState<string>();

  function ir(corte: string | null) {
    setErro(undefined);
    const p = new URLSearchParams(params.toString());
    if (corte) p.set("corte", corte);
    else p.delete("corte");
    router.push(`${pathname}${p.size ? `?${p}` : ""}`);
  }

  const escolhido = mostrarManual ? "outro" : (versoes.find((v) => v.instante === atual)?.instante ?? (atual ? "outro" : ""));

  return (
    <div className="flex flex-wrap items-end gap-3">
      <div className="space-y-1.5">
        <Label htmlFor="corte" className="inline-flex items-center gap-1.5">
          <HistoryIcon className="size-4 text-tinta" aria-hidden />
          Ver os autos como estavam em
        </Label>
        <select
          id="corte"
          className={selectClasse}
          value={escolhido}
          onChange={(e) => {
            setMostrarManual(e.target.value === "outro");
            if (e.target.value !== "outro") ir(e.target.value || null);
          }}
        >
          <option value="">Agora (estado atual)</option>
          {versoes.map((v) => (
            <option key={v.versao} value={v.instante}>
              {v.rotulo}
            </option>
          ))}
          <option value="outro">Outro instante…</option>
        </select>
      </div>
      {escolhido === "outro" && (
        <form
          className="flex items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            const iso = deBrasilia(manual);
            if (!iso) return setErro("Informe data e hora.");
            ir(iso);
          }}
        >
          <div className="space-y-1.5">
            <Label htmlFor="corteManual">Instante (horário de Brasília)</Label>
            <Input id="corteManual" type="datetime-local" step={1} value={manual} onChange={(e) => setManual(e.target.value)} className="h-9" />
          </div>
          <Button type="submit" variant="outline">
            Ver
          </Button>
          {erro && <span className="text-sm text-carimbo">{erro}</span>}
        </form>
      )}
    </div>
  );
}
