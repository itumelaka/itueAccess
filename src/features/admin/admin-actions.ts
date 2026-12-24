"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";

import { requireProfile } from "@/features/auth/require-profile";
import { resolveArchiveCategory } from "@/features/spreadsheet/archive-category";
import {
  type ArchiveMovement,
  deliverArchive,
  retryArchive,
} from "@/features/spreadsheet/archive-delivery";
import {
  archiveGuestMovement,
  archiveUserMovement,
} from "@/features/spreadsheet/archive-sync";
import { createSupabaseServerClient } from "@/lib/supabase/server";

import { unsentArchiveFilter } from "./archive-retry-filter";
import {
  parseGuestRegistration,
  parseUserApproval,
  parseUserCategoryUpdate,
  toLocationCode,
} from "./admin-inputs";

function text(formData: FormData, key: string) {
  return String(formData.get(key) ?? "").trim();
}

async function adminClient() {
  await requireProfile("ADMIN");
  return createSupabaseServerClient();
}

async function adminClientForOtherUser(profileId: string) {
  const { profile } = await requireProfile("ADMIN");
  if (profile.id === profileId) {
    throw new Error("Admin tidak boleh mengubah peranan atau status sendiri");
  }
  return createSupabaseServerClient();
}

function ensureSuccess(error: { message: string } | null) {
  if (error) throw new Error(error.message);
}

type GuestVisitRow = {
  id: string;
  check_in_at: string;
  check_out_at: string | null;
  guest_name: string | null;
  guest_organization: string | null;
  guest_purpose: string | null;
};

async function syncGuestVisitArchive(input: {
  visit: GuestVisitRow | null;
  status: "MASUK" | "KELUAR";
  recorderEmail: string;
}) {
  if (!input.visit) return;

  await deliverArchive(
    input.visit.id,
    input.status,
    archiveGuestMovement({
      status: input.status,
      occurredAt:
        input.status === "KELUAR"
          ? (input.visit.check_out_at ?? input.visit.check_in_at)
          : input.visit.check_in_at,
      recorderEmail: input.recorderEmail,
      guestName: input.visit.guest_name,
      organization: input.visit.guest_organization,
      purpose: input.visit.guest_purpose,
    }),
  );
}

export async function approveUser(formData: FormData) {
  const input = parseUserApproval({
    profileId: text(formData, "profileId"),
    category: text(formData, "category"),
    displayName: text(formData, "displayName"),
  });
  const supabase = await adminClient();
  const { error } = await supabase
    .from("profiles")
    .update({
      category: input.category,
      display_name: input.displayName,
      status: "ACTIVE",
    })
    .eq("id", input.profileId);
  ensureSuccess(error);
  revalidatePath("/admin/users");
}

export async function rejectUser(formData: FormData) {
  const profileId = text(formData, "profileId");
  if (!profileId) throw new Error("Pengguna tidak sah");
  const supabase = await adminClientForOtherUser(profileId);
  const { error } = await supabase
    .from("profiles")
    .update({ status: "SUSPENDED" })
    .eq("id", profileId);
  ensureSuccess(error);
  revalidatePath("/admin/users");
}

export async function setUserStatus(formData: FormData) {
  const profileId = text(formData, "profileId");
  const status = text(formData, "status");
  if (!profileId || !["ACTIVE", "SUSPENDED"].includes(status)) {
    throw new Error("Status pengguna tidak sah");
  }
  const supabase = await adminClientForOtherUser(profileId);
  const { error } = await supabase
    .from("profiles")
    .update({ status: status as "ACTIVE" | "SUSPENDED" })
    .eq("id", profileId);
  ensureSuccess(error);
  revalidatePath("/admin/users");
}

export async function updateUserCategory(formData: FormData) {
  const input = parseUserCategoryUpdate({
    profileId: text(formData, "profileId"),
    category: text(formData, "category"),
  });
  const supabase = await adminClient();
  const { error } = await supabase
    .from("profiles")
    .update({ category: input.category || null })
    .eq("id", input.profileId);
  ensureSuccess(error);
  revalidatePath("/admin/users");
}

export async function promoteUser(formData: FormData) {
  const profileId = text(formData, "profileId");
  const confirmation = text(formData, "confirmation").toLowerCase();
  const supabase = await adminClient();
  const { data: target, error: readError } = await supabase
    .from("profiles")
    .select("email")
    .eq("id", profileId)
    .single();
  ensureSuccess(readError);
  if (!target || confirmation !== target.email.toLowerCase()) {
    throw new Error("Taip e-mel pengguna untuk pengesahan kedua");
  }
  const { error } = await supabase
    .from("profiles")
    .update({ role: "ADMIN", status: "ACTIVE" })
    .eq("id", profileId);
  ensureSuccess(error);
  revalidatePath("/admin/users");
}

export async function demoteAdmin(formData: FormData) {
  const profileId = text(formData, "profileId");
  if (!profileId) throw new Error("Pengguna tidak sah");
  const supabase = await adminClientForOtherUser(profileId);
  const { error } = await supabase
    .from("profiles")
    .update({ role: "USER" })
    .eq("id", profileId);
  ensureSuccess(error);
  revalidatePath("/admin/users");
}

export async function createLocation(formData: FormData) {
  const name = text(formData, "name");
  const code = toLocationCode(text(formData, "code") || name);
  if (!name || code.length < 3) throw new Error("Nama dan kod lokasi diperlukan");
  const supabase = await adminClient();
  const { error } = await supabase.from("locations").insert({ name, code });
  ensureSuccess(error);
  revalidatePath("/admin/locations");
}

export async function toggleLocation(formData: FormData) {
  const locationId = text(formData, "locationId");
  const isActive = text(formData, "isActive") === "true";
  const supabase = await adminClient();
  const { error } = await supabase
    .from("locations")
    .update({ is_active: !isActive })
    .eq("id", locationId);
  ensureSuccess(error);
  revalidatePath("/admin/locations");
}

export async function registerGuest(formData: FormData) {
  const input = parseGuestRegistration({
    name: text(formData, "name"),
    organization: text(formData, "organization"),
    purpose: text(formData, "purpose"),
    locationId: text(formData, "locationId"),
  });
  const { profile } = await requireProfile("ADMIN");
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc("register_guest", {
    p_location_id: input.locationId,
    p_name: input.name,
    p_organization: input.organization,
    p_purpose: input.purpose,
    p_request_id: randomUUID(),
  });
  ensureSuccess(error);
  await syncGuestVisitArchive({
    visit: data,
    status: "MASUK",
    recorderEmail: profile.email,
  });
  revalidatePath("/admin/guests");
  revalidatePath("/admin");
}

export async function checkOutGuest(formData: FormData) {
  const visitId = text(formData, "visitId");
  if (!visitId) throw new Error("Rekod tetamu tidak ditemui");
  const { profile } = await requireProfile("ADMIN");
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc("admin_check_out_guest", {
    p_visit_id: visitId,
    p_request_id: randomUUID(),
  });
  ensureSuccess(error);
  await syncGuestVisitArchive({
    visit: data,
    status: "KELUAR",
    recorderEmail: profile.email,
  });
  revalidatePath("/admin/guests");
  revalidatePath("/admin");
}

export async function checkOutUser(formData: FormData) {
  const visitId = text(formData, "visitId");
  const reason = text(formData, "reason");
  if (!visitId) throw new Error("Rekod pengguna tidak ditemui");
  if (reason.length < 5) {
    throw new Error("Sebab checkout mesti sekurang-kurangnya 5 aksara");
  }

  const supabase = await adminClient();
  const { data: checkedOutVisit, error: checkoutError } = await supabase.rpc(
    "admin_check_out_user",
    {
      p_visit_id: visitId,
      p_request_id: randomUUID(),
      p_reason: reason,
    },
  );
  ensureSuccess(checkoutError);
  if (!checkedOutVisit) throw new Error("Rekod pengguna tidak ditemui");

  const { data: visit, error: readError } = await supabase
    .from("visits")
    .select(
      "check_in_at, check_out_at, locations(name), profiles!visits_profile_id_fkey(email, display_name, category, role)",
    )
    .eq("id", checkedOutVisit.id)
    .single();
  ensureSuccess(readError);

  if (visit) {
    const visitProfile = Array.isArray(visit.profiles)
      ? visit.profiles[0]
      : visit.profiles;
    const visitLocation = Array.isArray(visit.locations)
      ? visit.locations[0]
      : visit.locations;
    await deliverArchive(
      checkedOutVisit.id,
      "KELUAR",
      archiveUserMovement({
        status: "KELUAR",
        occurredAt: visit.check_out_at ?? visit.check_in_at,
        email: visitProfile?.email ?? "",
        displayName: visitProfile?.display_name ?? "",
        category: resolveArchiveCategory({
          visitCategory: visitProfile?.category,
          profileRole: visitProfile?.role,
        }),
        locationName: visitLocation?.name ?? "",
      }),
    );
  }

  revalidatePath("/admin");
  revalidatePath("/admin/history");
}

const ARCHIVE_RETRY_BATCH = 10;

export async function retryArchiveSyncs() {
  const supabase = await adminClient();
  const { data: rows, error } = await supabase
    .from("visit_archive_syncs")
    .select(
      "visit_id, movement, updated_at, visits!inner(person_type, check_in_at, check_out_at, guest_name, guest_organization, guest_purpose, locations(name), owner:profiles!visits_profile_id_fkey(email, display_name, category, role), recorder:profiles!visits_recorded_by_fkey(email))",
    )
    .or(unsentArchiveFilter())
    .order("updated_at")
    .limit(ARCHIVE_RETRY_BATCH);
  ensureSuccess(error);

  for (const row of rows ?? []) {
    const visit = row.visits;
    const movement = row.movement as ArchiveMovement;
    const occurredAt = movement === "KELUAR" ? visit.check_out_at : visit.check_in_at;
    if (!occurredAt) continue;

    const payload =
      visit.person_type === "GUEST"
        ? archiveGuestMovement({
            status: movement,
            occurredAt,
            recorderEmail: visit.recorder?.email ?? "",
            guestName: visit.guest_name,
            organization: visit.guest_organization,
            purpose: visit.guest_purpose,
          })
        : archiveUserMovement({
            status: movement,
            occurredAt,
            email: visit.owner?.email ?? "",
            displayName: visit.owner?.display_name ?? "",
            category: resolveArchiveCategory({
              visitCategory: visit.owner?.category,
              profileRole: visit.owner?.role,
            }),
            locationName: visit.locations?.name ?? "",
          });
    if (!payload) continue;

    await retryArchive(
      { visitId: row.visit_id, movement, updatedAt: row.updated_at },
      payload,
    );
  }

  revalidatePath("/admin");
}
