import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDb, openTestDb, setDbForTests } from "@/lib/db";
import { requests, users } from "@/lib/db/schema";
import { cancelWish } from "../wuensche/actions";
import { setBlocked, setQuotaOverride } from "./actions";

const requireAdmin = vi.hoisted(() => vi.fn());
vi.mock("@/auth", () => ({ requireAdmin }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

const user = () => getDb().select().from(users).where(eq(users.id, "u1")).get()!;

beforeEach(() => {
  setDbForTests(openTestDb());
  getDb().insert(users).values([{ id: "u1", email: "u1@x", name: "u1" }, { id: "admin", email: "a@x", name: "a" }]).run();
  getDb().insert(requests).values({ id: "r1", userId: "u1", title: "t", description: "d", createdAt: 0, weekKey: "2026-W50" }).run();
  requireAdmin.mockReset().mockResolvedValue({ user: { id: "admin" }, role: "admin" });
});
afterEach(() => setDbForTests(undefined));

describe("admin user and wish actions", () => {
  it("refuse non-admins without changing anything", async () => {
    requireAdmin.mockRejectedValue(new Error("NEXT_HTTP_ERROR_FALLBACK;403"));
    await expect(setQuotaOverride("u1", 5)).rejects.toThrow();
    await expect(setBlocked("u1", true)).rejects.toThrow();
    await expect(cancelWish("r1")).rejects.toThrow();
    expect(user().quotaOverride).toBeNull();
    expect(user().blocked).toBe(0);
    expect(getDb().select().from(requests).get()!.status).not.toBe("cancelled");
  });

  it("does not let an admin block themselves", async () => {
    expect(await setBlocked("admin", true)).toEqual({ ok: false, error: expect.stringContaining("selbst") });
    expect(await setBlocked("u1", true)).toEqual({ ok: true });
    expect(user().blocked).toBe(1);
  });

  it("validates the quota override", async () => {
    expect(await setQuotaOverride("u1", 101)).toMatchObject({ ok: false });
    expect(await setQuotaOverride("u1", 3)).toEqual({ ok: true });
    expect(user().quotaOverride).toBe(3);
  });
});
