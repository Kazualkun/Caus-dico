"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Loader2Icon } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { FormError } from "@/components/form-bits";
import { revisarPagina } from "../../../actions";

/**
 * Revisão humana de uma página em revisão: depois de conferir no original, a
 * pessoa confirma o texto lido ou grava a correção. Nada muda sem esse gesto.
 */
export function RevisaoDaPagina({ processoId, paginaId, texto }: { processoId: string; paginaId: number; texto: string }) {
  const router = useRouter();
  const [rascunho, setRascunho] = useState(texto);
  const [erro, setErro] = useState<string>();
  const [pendente, iniciar] = useTransition();
  const alterado = rascunho !== texto;

  function enviar(comCorrecao: boolean) {
    setErro(undefined);
    iniciar(async () => {
      const r = await revisarPagina({ processoId, paginaId, texto: comCorrecao ? rascunho : null });
      if (r?.error) return setErro(r.error);
      toast.success(r?.mensagem ?? "Revisão gravada.");
      router.refresh();
    });
  }

  return (
    <div className="space-y-3 rounded-lg border border-atencao/30 bg-atencao/5 p-4">
      <div className="space-y-1">
        <Label htmlFor="texto-revisado">Conferiu no original?</Label>
        <p className="text-xs text-muted-foreground">
          Abra o original nesta página, compare e corrija o texto abaixo se preciso. A revisão fica registrada com seu nome e a data; a leitura
          anterior continua no histórico.
        </p>
      </div>
      <Textarea id="texto-revisado" rows={10} value={rascunho} onChange={(e) => setRascunho(e.target.value)} className="texto-juridico bg-folha" />
      <FormError message={erro} />
      <div className="flex flex-wrap gap-2">
        <Button type="button" disabled={pendente} onClick={() => enviar(alterado)}>
          {pendente && <Loader2Icon className="animate-spin" aria-hidden />}
          {alterado ? "Gravar a correção" : "Confirmar o texto como está"}
        </Button>
        {alterado && (
          <Button type="button" variant="ghost" disabled={pendente} onClick={() => setRascunho(texto)}>
            Desfazer as alterações
          </Button>
        )}
      </div>
    </div>
  );
}
