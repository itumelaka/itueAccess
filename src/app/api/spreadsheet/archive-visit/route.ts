import { getCloudflareContext } from "@opennextjs/cloudflare";
import { unstable_rethrow } from "next/navigation";
import { NextResponse } from "next/server";

import { requireProfile } from "@/features/auth/require-profile";
import { resolveArchiveCategory } from "@/features/spreadsheet/archive-category";
import {
  type ArchiveMovement,
  deliverArchive,
} from "@/features/spreadsheet/archive-delivery";
import {
  type ArchivePayload,
  archiveUserMovement,
} from "@/features/spreadsheet/archive-sync";
import { createSupabaseServerClient } from "@/lib/supabase/server";

type ArchiveVisitRequest = {
  visitId?: string;
  status?: "MASUK" | "KELUAR";
};

async function syncAfterResponse(
  visitId: string,
  movement: ArchiveMovement,
  payload: ArchivePayload | null,
) {
  if (!payload) return;

  const delivery = deliverArchive(visitId, movement, payload);

  try {
    const { ctx } = getCloudflareContext({ async: false });
    ctx.waitUntil(delivery);
  } catch {
    await delivery;
  }
}

export async function POST(request: Request) {
  try {
    const { profile } = await requireProfile();
    const body = (await request.json()) as ArchiveVisitRequest;

    const status = body.status;
    if (!body.visitId || !status || !["MASUK", "KELUAR"].includes(status)) {
      return NextResponse.json(
        { ok: false, error: "Invalid archive request" },
        { status: 400 },
      );
    }

    const supabase = await createSupabaseServerClient();
    const { data: visit, error } = await supabase
      .from("visits")
      .select(
        "id, profile_id, check_in_at, check_out_at, locations(name), profiles!visits_profile_id_fkey(email, display_name, category)",
      )
      .eq("id", body.visitId)
      .eq("profile_id", profile.id)
      .single();

    if (error || !visit) {
      return NextResponse.json(
        { ok: false, error: "Visit not found" },
        { status: 404 },
      );
    }

    if (status === "KELUAR" && !visit.check_out_at) {
      return NextResponse.json(
        { ok: false, error: "Visit is still open" },
        { status: 409 },
      );
    }

    const occurredAt =
      status === "KELUAR" && visit.check_out_at
        ? visit.check_out_at
        : visit.check_in_at;
    const visitProfile = Array.isArray(visit.profiles)
      ? visit.profiles[0]
      : visit.profiles;
    const visitLocation = Array.isArray(visit.locations)
      ? visit.locations[0]
      : visit.locations;

    const payload = archiveUserMovement({
      status,
      occurredAt,
      email: visitProfile?.email ?? profile.email,
      displayName: visitProfile?.display_name ?? profile.display_name,
      category: resolveArchiveCategory({
        visitCategory: visitProfile?.category,
        profileCategory: profile.category,
        profileRole: profile.role,
      }),
      locationName: visitLocation?.name ?? "",
    });
    await syncAfterResponse(visit.id, status, payload);

    return NextResponse.json({ ok: true, queued: Boolean(payload) });
  } catch (error) {
    unstable_rethrow(error);
    console.error("Archive request failed", {
      message: error instanceof Error ? error.message : "Unknown error",
    });
    return NextResponse.json(
      { ok: false, error: "Archive sync failed" },
      { status: 500 },
    );
  }
}
