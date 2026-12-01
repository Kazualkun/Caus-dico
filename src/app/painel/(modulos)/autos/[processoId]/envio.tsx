"use client";

import { useRef, useState, useTransition, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { CircleCheckIcon, CircleXIcon, CopyIcon, FileUpIcon, Loader2Icon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { FormError } from "@/components/form-bits";
import { cn } from "@/lib/utils";
import { abrirImportacao, concluirEnvio } from "../actions";

type Situacao = "aguardando" | "enviando" | "novo" | "duplicata_exata" | "erro";
type Item = { arquivo: File; evento: string; situacao: Situacao; progresso: number; mensagem?: string };

const MEGA = 1024 * 1024;
const ordenarPorNome = (a: File, b: File) => a.name.localeCompare(b.name, "pt-BR", { numeric: true });

/** Envia um arquivo com progresso. O fetch não informa o progresso do envio; o XMLHttpRequest informa. */
function enviarArquivo(importacaoId: string, item: Item, aoProgredir: (fracao: number) => void) {
  return new Promise<{ resultado: "novo" | "duplicata_exata" }>((ok, falha) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", `/api/autos/importacoes/${importacaoId}/arquivos`);
    xhr.setRequestHeader("Content-Type", "application/pdf");
    xhr.setRequestHeader("X-Nome-Arquivo", encodeURIComponent(item.arquivo.name));
    if (item.evento.trim()) xhr.setRequestHeader("X-Evento", encodeURIComponent(item.evento.trim()));
    xhr.upload.onprogress = (e) => e.lengthComputable && aoProgredir(e.loaded / e.total);
    xhr.onload = () => {
      let corpo: { resultado?: "novo" | "duplicata_exata"; error?: string } = {};
      try {
        corpo = JSON.parse(xhr.responseText);
      } catch {
        // resposta sem JSON
      }
      if (xhr.status >= 200 && xhr.status < 300 && corpo.resultado) ok({ resultado: corpo.resultado });
      else falha(new Error(corpo.error ?? `O servidor recusou o arquivo (código ${xhr.status}).`));
    };
    xhr.onerror = () => falha(new Error("A conexão caiu durante o envio. Tente de novo: o que já chegou não se perde."));
    xhr.send(item.arquivo);
  });
}

export function EnvioAutos({
  processoId,
  aberta,
  tamanhoMaximoMb,
}: {
  processoId: string;
  /** Importação com envio incompleto, que este formulário continua. */
  aberta: { importacaoId: string; versao: number; recebidos: number } | null;
  tamanhoMaximoMb: number;
}) {
  const router = useRouter();
  const [itens, setItens] = useState<Item[]>([]);
  const [erro, setErro] = useState<string>();
  const [enviando, setEnviando] = useState(false);
  const [concluindo, iniciarConclusao] = useTransition();
  // A mesma chave em todas as tentativas deste formulário: repetir não abre outra versão.
  const chave = useRef<string | null>(null);

  const atualizar = (i: number, mudanca: Partial<Item>) => setItens((lista) => lista.map((it, j) => (j === i ? { ...it, ...mudanca } : it)));

  function escolher(arquivos: FileList | null) {
    setErro(undefined);
    if (!arquivos?.length) return;
    const novos: Item[] = [];
    const recusados: string[] = [];
    for (const arquivo of [...arquivos].sort(ordenarPorNome)) {
      if (!/\.pdf$/i.test(arquivo.name)) recusados.push(`${arquivo.name} (não é PDF)`);
      else if (arquivo.size > tamanhoMaximoMb * MEGA) recusados.push(`${arquivo.name} (passa de ${tamanhoMaximoMb} MB)`);
      else if (arquivo.size === 0) recusados.push(`${arquivo.name} (vazio)`);
      else novos.push({ arquivo, evento: "", situacao: "aguardando", progresso: 0 });
    }
    setItens((lista) => [...lista.filter((it) => it.situacao !== "aguardando" || !novos.some((n) => n.arquivo.name === it.arquivo.name)), ...novos]);
    if (recusados.length) setErro(`Ficaram de fora: ${recusados.join("; ")}.`);
  }

  async function enviar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setErro(undefined);
    const pendentes = itens.map((it, i) => [it, i] as const).filter(([it]) => it.situacao === "aguardando" || it.situacao === "erro");
    if (!pendentes.length) return setErro("Escolha ao menos um PDF dos autos.");

    const formulario = e.currentTarget;
    const dados = new FormData(formulario);
    const bruto = String(dados.get("paginasEsperadas") ?? "").replace(/\D/g, "");
    chave.current ??= crypto.randomUUID();
    setEnviando(true);
    try {
      const aberturaDaImportacao = await abrirImportacao({
        processoId,
        chave: chave.current,
        paginasEsperadas: bruto ? Number(bruto) : null,
        observacao: String(dados.get("observacao") ?? ""),
      });
      if ("error" in aberturaDaImportacao) return setErro(aberturaDaImportacao.error);

      let falhas = 0;
      // Um arquivo por vez, na ordem dos autos: o servidor numera os arquivos na ordem de chegada.
      for (const [item, i] of pendentes) {
        atualizar(i, { situacao: "enviando", progresso: 0, mensagem: undefined });
        try {
          const { resultado } = await enviarArquivo(aberturaDaImportacao.importacaoId, item, (f) => atualizar(i, { progresso: f }));
          atualizar(i, { situacao: resultado, progresso: 1 });
        } catch (falha) {
          falhas++;
          atualizar(i, { situacao: "erro", mensagem: falha instanceof Error ? falha.message : String(falha) });
        }
      }

      if (falhas) {
        setErro(`${falhas} arquivo(s) não chegaram. Envie de novo os que falharam ou conclua a versão ${aberturaDaImportacao.versao} sem eles.`);
        router.refresh();
        return;
      }
      const r = await concluirEnvio(aberturaDaImportacao.importacaoId);
      if (r?.error) return setErro(r.error);
      chave.current = null;
      setItens([]);
      formulario.reset();
      router.refresh();
    } finally {
      setEnviando(false);
    }
  }

  const aguardando = itens.filter((it) => it.situacao === "aguardando" || it.situacao === "erro").length;

  return (
    <form onSubmit={enviar} className="space-y-5">
      {aberta && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-atencao/30 bg-atencao/5 px-4 py-3 text-sm">
          <p>
            O envio da <strong>versão {aberta.versao}</strong> ficou incompleto ({aberta.recebidos} arquivo(s) recebido(s)). Os próximos arquivos
            entram nela; conclua quando todos tiverem chegado.
          </p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={concluindo || enviando}
            onClick={() =>
              iniciarConclusao(async () => {
                const r = await concluirEnvio(aberta.importacaoId);
                if (r?.error) setErro(r.error);
                router.refresh();
              })
            }
          >
            {concluindo && <Loader2Icon className="animate-spin" aria-hidden />}
            Concluir a versão {aberta.versao}
          </Button>
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-[14rem_1fr]">
        <div className="space-y-1.5">
          <Label htmlFor="paginasEsperadas">Páginas no índice do tribunal</Label>
          <Input id="paginasEsperadas" name="paginasEsperadas" inputMode="numeric" placeholder="Ex.: 14.000" autoComplete="off" />
          <p className="text-xs text-muted-foreground">Opcional. Mede o que falta receber.</p>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="observacao">Observação sobre este envio</Label>
          <Input id="observacao" name="observacao" placeholder="Opcional. Ex.: autos baixados do e-SAJ em 28/11, volumes 1 a 6" />
        </div>
      </div>

      <label className="flex cursor-pointer flex-col items-center gap-2 rounded-lg border border-dashed border-input bg-folha px-6 py-8 text-center hover:border-tinta has-focus-visible:ring-2 has-focus-visible:ring-ring/50">
        <FileUpIcon className="size-6 text-tinta" aria-hidden />
        <span className="text-sm font-medium">Escolha os PDFs dos autos (volumes, peças ou anexos)</span>
        <span className="max-w-xl text-xs text-muted-foreground">
          Até {tamanhoMaximoMb} MB por arquivo; divida volumes maiores. O original fica guardado sem alteração e cada página recebe uma âncora
          (arquivo, página do PDF e folha). Reenviar o mesmo arquivo não duplica nada.
        </span>
        <input type="file" accept=".pdf,application/pdf" multiple className="sr-only" disabled={enviando} onChange={(e) => escolher(e.target.files)} />
      </label>

      {itens.length > 0 && (
        <ol className="divide-y divide-border rounded-lg border border-border bg-folha">
          {itens.map((it, i) => (
            <li key={`${it.arquivo.name}-${i}`} className="grid gap-2 px-4 py-3 sm:grid-cols-[1fr_16rem_11rem] sm:items-center">
              <span className="min-w-0">
                <span className="block truncate text-sm font-medium">{it.arquivo.name}</span>
                <span className="block text-xs text-muted-foreground">
                  {it.arquivo.size < MEGA
                    ? `${Math.max(1, Math.round(it.arquivo.size / 1024)).toLocaleString("pt-BR")} KB`
                    : `${(it.arquivo.size / MEGA).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} MB`}
                  {it.mensagem && <span className="text-carimbo"> · {it.mensagem}</span>}
                </span>
              </span>
              <Input
                aria-label={`Evento ou peça de ${it.arquivo.name}`}
                placeholder="Evento ou peça (opcional)"
                value={it.evento}
                disabled={it.situacao !== "aguardando" && it.situacao !== "erro"}
                onChange={(e) => atualizar(i, { evento: e.target.value.slice(0, 200) })}
                className="h-8"
              />
              <span className="text-sm" aria-live="polite">
                {it.situacao === "aguardando" && <span className="text-muted-foreground">Aguardando envio</span>}
                {it.situacao === "enviando" && (
                  <span className="inline-flex items-center gap-1.5 text-tinta">
                    <Loader2Icon className="size-4 animate-spin" aria-hidden />
                    Enviando, {Math.round(it.progresso * 100)}%
                  </span>
                )}
                {it.situacao === "novo" && (
                  <span className="inline-flex items-center gap-1.5 text-deferido">
                    <CircleCheckIcon className="size-4" aria-hidden />
                    Recebido
                  </span>
                )}
                {it.situacao === "duplicata_exata" && (
                  <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                    <CopyIcon className="size-4" aria-hidden />
                    Já estava nos autos
                  </span>
                )}
                {it.situacao === "erro" && (
                  <span className="inline-flex items-center gap-1.5 text-carimbo">
                    <CircleXIcon className="size-4" aria-hidden />
                    Não enviado
                  </span>
                )}
              </span>
            </li>
          ))}
        </ol>
      )}

      <FormError message={erro} />
      <div className="flex flex-wrap gap-2">
        <Button type="submit" size="lg" className={cn("h-10 px-5")} disabled={enviando || !aguardando}>
          {enviando && <Loader2Icon className="animate-spin" aria-hidden />}
          {enviando ? "Enviando os autos…" : aguardando ? `Enviar ${aguardando} arquivo(s)` : "Enviar os autos"}
        </Button>
        {itens.length > 0 && !enviando && (
          <Button type="button" variant="ghost" size="lg" className="h-10" onClick={() => setItens([])}>
            Limpar a lista
          </Button>
        )}
      </div>
    </form>
  );
}
