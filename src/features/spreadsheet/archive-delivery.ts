import { createSupabaseAdminClient } from "@/lib/supabase/admin";

import { type ArchivePayload, syncArchivePayload } from "./archive-sync";

export type ArchiveMovement = "MASUK" | "KELUAR";
type DeliveryResult = { ok: boolean; message?: string };
type AdminClient = ReturnType<typeof createSupabaseAdminClient>;

const UNIQUE_VIOLATION = "23505";

async function finish(
  supabase: AdminClient,
  visitId: string,
  movement: ArchiveMovement,
  result: DeliveryResult,
) {
  const { error } = await supabase
    .from("visit_archive_syncs")
    .update({
      state: result.ok ? "SYNCED" : "FAILED",
      last_error: result.ok ? null : (result.message ?? "Unknown error").slice(0, 300),
      updated_at: new Date().toISOString(),
    })
    .eq("visit_id", visitId)
    .eq("movement", movement);
  if (error) console.error("Archive status update failed", { visitId, movement });
}

async function send(
  supabase: AdminClient,
  visitId: string,
  movement: ArchiveMovement,
  payload: ArchivePayload,
  tracked: boolean,
) {
  const result = await syncArchivePayload(payload);
  if (!result.ok) {
    console.error("Spreadsheet archive sync failed", {
      visitId,
      movement,
      message: result.message,
    });
  }
  if (tracked) await finish(supabase, visitId, movement, result);
  return result;
}

/** Hantar satu pergerakan ke Sheet sekali sahaja. Tidak pernah throw. */
export async function deliverArchive(
  visitId: string,
  movement: ArchiveMovement,
  payload: ArchivePayload | null,
): Promise<DeliveryResult> {
  if (!payload) return { ok: false, message: "No archive payload to sync" };

  try {
    const supabase = createSupabaseAdminClient();
    const { error } = await supabase
      .from("visit_archive_syncs")
      .insert({ visit_id: visitId, movement });

    if (error?.code === UNIQUE_VIOLATION) {
      // Sudah dituntut. Hanya rekod yang gagal boleh dihantar semula.
      const { data: reclaimed } = await supabase
        .from("visit_archive_syncs")
        .update({ state: "PENDING", updated_at: new Date().toISOString() })
        .eq("visit_id", visitId)
        .eq("movement", movement)
        .eq("state", "FAILED")
        .select("visit_id");
      if (!reclaimed?.length) return { ok: true, message: "Already archived" };
    } else if (error) {
      // Contoh: migration belum dijalankan. Arkib tetap dihantar.
      console.warn("Archive tracking unavailable", { code: error.code });
      return await send(supabase, visitId, movement, payload, false);
    }

    return await send(supabase, visitId, movement, payload, true);
  } catch (error) {
    console.error("Archive delivery failed", {
      visitId,
      movement,
      message: error instanceof Error ? error.message : "Unknown error",
    });
    return { ok: false, message: "Archive delivery failed" };
  }
}

/** Hantar semula rekod tersangkut. Syarat updated_at mengelakkan dua admin menghantar serentak. */
export async function retryArchive(
  row: { visitId: string; movement: ArchiveMovement; updatedAt: string },
  payload: ArchivePayload,
): Promise<DeliveryResult> {
  const supabase = createSupabaseAdminClient();
  const { data: claimed, error } = await supabase
    .from("visit_archive_syncs")
    .update({ state: "PENDING", updated_at: new Date().toISOString() })
    .eq("visit_id", row.visitId)
    .eq("movement", row.movement)
    .eq("updated_at", row.updatedAt)
    .neq("state", "SYNCED")
    .select("visit_id");
  if (error || !claimed?.length) return { ok: false, message: "Record is already being handled" };
  return send(supabase, row.visitId, row.movement, payload, true);
}
