import { describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const revalidatePath = vi.fn();
  const requireProfile = vi.fn().mockResolvedValue({
    profile: { id: "admin-1", email: "admin@example.com" },
  });
  const eq = vi.fn().mockResolvedValue({ error: null });
  const update = vi.fn(() => ({ eq }));
  const from = vi.fn(() => ({ update }));
  const createSupabaseServerClient = vi.fn().mockResolvedValue({ from });
  const deliverArchive = vi.fn().mockResolvedValue({ ok: true });
  const archiveUserMovement = vi.fn(() => ({ sheetName: "STAFF", values: [] }));
  const archiveGuestMovement = vi.fn(() => ({ sheetName: "TETAMU", values: [] }));

  return {
    archiveGuestMovement,
    archiveUserMovement,
    createSupabaseServerClient,
    eq,
    from,
    requireProfile,
    revalidatePath,
    deliverArchive,
    update,
  };
});

vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("@/features/auth/require-profile", () => ({ requireProfile: mocks.requireProfile }));
vi.mock("@/lib/supabase/server", () => ({ createSupabaseServerClient: mocks.createSupabaseServerClient }));
vi.mock("@/features/spreadsheet/archive-sync", () => ({
  archiveGuestMovement: mocks.archiveGuestMovement,
  archiveUserMovement: mocks.archiveUserMovement,
}));
vi.mock("@/features/spreadsheet/archive-delivery", () => ({
  deliverArchive: mocks.deliverArchive,
  retryArchive: vi.fn(),
}));

import {
  approveUser,
  checkOutGuest,
  checkOutUser,
  demoteAdmin,
  rejectUser,
  setUserStatus,
  updateUserCategory,
} from "./admin-actions";

describe("approveUser", () => {
  it("activates the profile with selected category and corrected full name", async () => {
    const formData = new FormData();
    formData.set("profileId", "profile-1");
    formData.set("category", "STAFF");
    formData.set("displayName", "Nama Penuh Betul");

    await approveUser(formData);

    expect(mocks.requireProfile).toHaveBeenCalledWith("ADMIN");
    expect(mocks.from).toHaveBeenCalledWith("profiles");
    expect(mocks.update).toHaveBeenCalledWith({
      category: "STAFF",
      display_name: "Nama Penuh Betul",
      status: "ACTIVE",
    });
    expect(mocks.eq).toHaveBeenCalledWith("id", "profile-1");
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/admin/users");
  });
});

describe("rejectUser", () => {
  it("suspends a pending profile and refreshes the users admin page", async () => {
    const formData = new FormData();
    formData.set("profileId", "profile-1");

    await rejectUser(formData);

    expect(mocks.requireProfile).toHaveBeenCalledWith("ADMIN");
    expect(mocks.from).toHaveBeenCalledWith("profiles");
    expect(mocks.update).toHaveBeenCalledWith({ status: "SUSPENDED" });
    expect(mocks.eq).toHaveBeenCalledWith("id", "profile-1");
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/admin/users");
  });
});

describe("updateUserCategory", () => {
  it("updates a registered profile category and refreshes the users admin page", async () => {
    const formData = new FormData();
    formData.set("profileId", "profile-2");
    formData.set("category", "PELATIH");

    await updateUserCategory(formData);

    expect(mocks.requireProfile).toHaveBeenCalledWith("ADMIN");
    expect(mocks.from).toHaveBeenCalledWith("profiles");
    expect(mocks.update).toHaveBeenCalledWith({ category: "PELATIH" });
    expect(mocks.eq).toHaveBeenCalledWith("id", "profile-2");
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/admin/users");
  });

  it("clears a registered profile category when no category is selected", async () => {
    const formData = new FormData();
    formData.set("profileId", "profile-3");
    formData.set("category", "");

    await updateUserCategory(formData);

    expect(mocks.update).toHaveBeenCalledWith({ category: null });
    expect(mocks.eq).toHaveBeenCalledWith("id", "profile-3");
  });
});

describe("checkOutUser", () => {
  it("closes an open user visit with a reason and refreshes dashboard pages", async () => {
    const rpc = vi.fn().mockResolvedValue({
      data: { id: "visit-1", check_out_at: "2026-07-15T01:00:00Z" },
      error: null,
    });
    const single = vi.fn().mockResolvedValue({
      data: {
        person_type: "USER",
        check_in_at: "2026-07-15T00:00:00Z",
        check_out_at: "2026-07-15T01:00:00Z",
        guest_name: null,
        guest_organization: null,
        guest_purpose: null,
        locations: { name: "Bilik Server" },
        profiles: {
          email: "staff@example.com",
          display_name: "Staf Satu",
          category: "STAFF",
          role: "USER",
        },
      },
      error: null,
    });
    const eq = vi.fn(() => ({ single }));
    const select = vi.fn(() => ({ eq }));
    const from = vi.fn(() => ({ select }));
    mocks.createSupabaseServerClient.mockResolvedValueOnce({ rpc, from });
    const formData = new FormData();
    formData.set("visitId", "visit-1");
    formData.set("reason", "Terlupa daftar keluar");

    await checkOutUser(formData);

    expect(mocks.requireProfile).toHaveBeenCalledWith("ADMIN");
    expect(rpc).toHaveBeenCalledWith("admin_check_out_user", {
      p_visit_id: "visit-1",
      p_request_id: expect.any(String),
      p_reason: "Terlupa daftar keluar",
    });
    expect(from).toHaveBeenCalledWith("visits");
    expect(mocks.archiveUserMovement).toHaveBeenCalledWith({
      status: "KELUAR",
      occurredAt: "2026-07-15T01:00:00Z",
      email: "staff@example.com",
      displayName: "Staf Satu",
      category: "STAFF",
      locationName: "Bilik Server",
    });
    expect(mocks.deliverArchive).toHaveBeenCalledWith("visit-1", "KELUAR", {
      sheetName: "STAFF",
      values: [],
    });
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/admin");
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/admin/history");
  });
});

describe("checkOutGuest", () => {
  it("keeps admin checkout available as a fallback and archives the exit", async () => {
    const rpc = vi.fn().mockResolvedValue({
      data: {
        id: "guest-visit-1",
        check_in_at: "2026-07-29T00:00:00Z",
        check_out_at: "2026-07-29T01:00:00Z",
        guest_name: "Tetamu Kaunter",
        guest_organization: "Jabatan ITU",
        guest_purpose: "Mesyuarat",
      },
      error: null,
    });
    mocks.createSupabaseServerClient.mockResolvedValueOnce({ rpc });
    const formData = new FormData();
    formData.set("visitId", "guest-visit-1");

    await checkOutGuest(formData);

    expect(mocks.requireProfile).toHaveBeenCalledWith("ADMIN");
    expect(rpc).toHaveBeenCalledWith("admin_check_out_guest", {
      p_visit_id: "guest-visit-1",
      p_request_id: expect.any(String),
    });
    expect(mocks.archiveGuestMovement).toHaveBeenCalledWith({
      status: "KELUAR",
      occurredAt: "2026-07-29T01:00:00Z",
      recorderEmail: "admin@example.com",
      guestName: "Tetamu Kaunter",
      organization: "Jabatan ITU",
      purpose: "Mesyuarat",
    });
    expect(mocks.deliverArchive).toHaveBeenCalledWith("guest-visit-1", "KELUAR", {
      sheetName: "TETAMU",
      values: [],
    });
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/admin/guests");
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/admin");
  });
});

describe("admin role safety", () => {
  it("demotes another admin to a normal user", async () => {
    const formData = new FormData();
    formData.set("profileId", "admin-2");
    await demoteAdmin(formData);
    expect(mocks.update).toHaveBeenLastCalledWith({ role: "USER" });
    expect(mocks.eq).toHaveBeenLastCalledWith("id", "admin-2");
  });

  it("stops an admin from demoting or suspending themselves", async () => {
    mocks.update.mockClear();
    const formData = new FormData();
    formData.set("profileId", "admin-1");
    formData.set("status", "SUSPENDED");
    await expect(demoteAdmin(formData)).rejects.toThrow("sendiri");
    await expect(setUserStatus(formData)).rejects.toThrow("sendiri");
    await expect(rejectUser(formData)).rejects.toThrow("sendiri");
    expect(mocks.update).not.toHaveBeenCalled();
  });
});
