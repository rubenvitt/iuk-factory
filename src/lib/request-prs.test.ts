import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { getDb, openTestDb, setDbForTests } from "./db";
import { requests, users } from "./db/schema";
import { syncRequestPrs } from "./requests";

const gh = vi.hoisted(() => vi.fn());
vi.mock("./github/app", () => ({ gh }));

const status = (id: string) => getDb().select().from(requests).where(eq(requests.id, id)).get()!.status;

beforeEach(() => {
  setDbForTests(openTestDb());
  getDb().insert(users).values({ id: "u1", email: "u1@x", name: "u1" }).run();
  const mk = (id: string, n: number) =>
    getDb()
      .insert(requests)
      .values({ id, userId: "u1", title: "t", description: "d", status: "pr_open", prUrl: `https://github.com/o/r/pull/${n}`, createdAt: 0, weekKey: "w" })
      .run();
  mk("a", 1);
  mk("b", 2);
  mk("c", 3);
});
afterEach(() => {
  setDbForTests(undefined);
  gh.mockReset();
});

it("follows PRs a human merged or closed and leaves open ones alone", async () => {
  gh.mockImplementation(async (path: string) => {
    if (path.endsWith("/1")) return { state: "closed", merged: true };
    if (path.endsWith("/2")) return { state: "closed", merged: false };
    throw new Error("GitHub down");
  });
  await syncRequestPrs();
  expect(gh).toHaveBeenCalledWith("/repos/o/r/pulls/1");
  expect([status("a"), status("b"), status("c")]).toEqual(["merged", "declined", "pr_open"]);
});
