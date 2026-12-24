import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  insert: vi.fn(),
  reclaim: vi.fn(),
  updates: [] as Array<Record<string, unknown>>,
  sync: vi.fn(),
}));

vi.mock("@/lib/supabase/admin", () => ({
  createSupabaseAdminClient: () => ({
    from: () => ({
      insert: mocks.insert,
      update: (values: Record<string, unknown>) => {
        mocks.updates.push(values);
        const query = {
          eq: () => query,
          neq: () => query,
          select: mocks.reclaim,
          then: (resolve: (value: unknown) => void) => resolve({ error: null }),
        };
        return query;
      },
    }),
  }),
}));
vi.mock("./archive-sync", () => ({ syncArchivePayload: mocks.sync }));

import { deliverArchive } from "./archive-delivery";

const payload = { sheetName: "STAFF" as const, values: ["x"] };

beforeEach(() => {
  mocks.updates.length = 0;
  mocks.sync.mockReset().mockResolvedValue({ ok: true });
  mocks.insert.mockReset().mockResolvedValue({ error: null });
  mocks.reclaim.mockReset().mockResolvedValue({ data: [], error: null });
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

describe("deliverArchive", () => {
  it("sends once and marks the movement as synced", async () => {
    await deliverArchive("v1", "MASUK", payload);
    expect(mocks.sync).toHaveBeenCalledOnce();
    expect(mocks.updates.at(-1)).toMatchObject({ state: "SYNCED" });
  });

  it("does not send a repeated request again", async () => {
    mocks.insert.mockResolvedValue({ error: { code: "23505" } });
    await expect(deliverArchive("v1", "MASUK", payload)).resolves.toMatchObject({ ok: true });
    expect(mocks.sync).not.toHaveBeenCalled();
  });

  it("records a failure and allows that movement to be sent again", async () => {
    mocks.sync.mockResolvedValueOnce({ ok: false, message: "down" });
    await deliverArchive("v1", "KELUAR", payload);
    expect(mocks.updates.at(-1)).toMatchObject({ state: "FAILED", last_error: "down" });

    mocks.insert.mockResolvedValue({ error: { code: "23505" } });
    mocks.reclaim.mockResolvedValue({ data: [{ visit_id: "v1" }], error: null });
    await deliverArchive("v1", "KELUAR", payload);
    expect(mocks.updates.at(-1)).toMatchObject({ state: "SYNCED" });
  });

  it("still archives when the tracking table is not available yet", async () => {
    mocks.insert.mockResolvedValue({ error: { code: "PGRST205" } });
    await deliverArchive("v1", "MASUK", payload);
    expect(mocks.sync).toHaveBeenCalledOnce();
    expect(mocks.updates).toHaveLength(0);
  });
});
