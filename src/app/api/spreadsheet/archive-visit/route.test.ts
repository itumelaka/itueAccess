import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  single: vi.fn(),
  deliverArchive: vi.fn().mockResolvedValue({ ok: true }),
}));

vi.mock("@opennextjs/cloudflare", () => ({
  getCloudflareContext: () => {
    throw new Error("no context");
  },
}));
vi.mock("@/features/auth/require-profile", () => ({
  requireProfile: async () => ({
    profile: { id: "user-1", email: "a@example.com", display_name: "A", category: "STAFF", role: "USER" },
  }),
}));
vi.mock("@/features/spreadsheet/archive-delivery", () => ({ deliverArchive: mocks.deliverArchive }));
vi.mock("@/lib/supabase/server", () => {
  const query = { select: () => query, eq: () => query, single: mocks.single };
  return { createSupabaseServerClient: async () => ({ from: () => query }) };
});

import { POST } from "./route";

const visit = {
  id: "visit-1",
  profile_id: "user-1",
  check_in_at: "2026-07-15T00:00:00Z",
  check_out_at: null as string | null,
  locations: { name: "Bilik Server" },
  profiles: { email: "a@example.com", display_name: "A", category: "STAFF" },
};

function send(status: string) {
  return POST(new Request("https://x.example/api", {
    method: "POST",
    body: JSON.stringify({ visitId: "visit-1", status }),
  }));
}

beforeEach(() => mocks.deliverArchive.mockClear());

describe("POST /api/spreadsheet/archive-visit", () => {
  it("refuses KELUAR while the visit is still open", async () => {
    mocks.single.mockResolvedValue({ data: visit, error: null });
    expect((await send("KELUAR")).status).toBe(409);
    expect(mocks.deliverArchive).not.toHaveBeenCalled();
  });

  it("archives KELUAR with the real checkout time", async () => {
    mocks.single.mockResolvedValue({
      data: { ...visit, check_out_at: "2026-07-15T01:00:00Z" },
      error: null,
    });
    expect((await send("KELUAR")).status).toBe(200);
    expect(mocks.deliverArchive).toHaveBeenCalledWith("visit-1", "KELUAR", expect.objectContaining({
      values: expect.arrayContaining(["15-07-2026 09:00:00", "KELUAR"]),
    }));
  });
});
