import "server-only";
import { pool } from "@/db";
import {
  limparTemporarios,
  originaisDaPasta,
  pastasDeProcesso,
  removerOriginaisDoProcesso,
  removerOriginal,
  chaveDoOriginal,
} from "./armazenamento";

/** O envio grava o original um instante antes do registro: o que é recente fica para a próxima rodada. */
const CARENCIA_MS = 60 * 60 * 1000;

/**
 * Conferência diária do armazenamento dos autos contra o banco. A exclusão de uma
 * conta ou processo apaga os registros em cascata no banco e, em seguida, os
 * originais no disco; se o segundo passo falhar (queda, disco indisponível), o
 * original ficaria sem dono. Esta rotina apaga o que não tem mais registro, para
 * a exclusão alcançar também o armazenamento (LGPD, arts. 15 e 16).
 */
export async function varrerOriginaisSemDono() {
  let pastas = 0;
  let arquivos = 0;
  const limite = Date.now() - CARENCIA_MS;
  for (const { userId, processoId } of await pastasDeProcesso()) {
    const { rows } = await pool.query<{ sha256: string }>(
      "select sha256 from autos_arquivos where user_id = $1 and processo_id = $2",
      [userId, processoId],
    );
    const registrados = new Set(rows.map((r) => r.sha256));
    const originais = await originaisDaPasta(userId, processoId);
    const semDono = originais.filter((o) => !registrados.has(o.sha256) && o.modificadoEm < limite);
    if (!rows.length && semDono.length === originais.length) {
      await removerOriginaisDoProcesso(userId, processoId);
      pastas++;
      continue;
    }
    for (const o of semDono) {
      await removerOriginal(chaveDoOriginal(userId, processoId, o.sha256));
      arquivos++;
    }
  }
  return { pastasRemovidas: pastas, originaisRemovidos: arquivos, temporariosRemovidos: await limparTemporarios() };
}
