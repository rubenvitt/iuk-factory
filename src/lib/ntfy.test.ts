import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openTestDb, setDbForTests } from "./db";
import { sendNtfy } from "./ntfy";

describe("sendNtfy", () => {
  beforeEach(() => {
    setDbForTests(openTestDb());
    vi.stubEnv("FACTORY_NTFY_URL", "https://ntfy.test/topic");
  });
  afterEach(() => {
    setDbForTests(undefined);
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("sends headers and encodes non-ASCII titles", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response("ok"));
    vi.stubGlobal("fetch", fetchMock);
    await sendNtfy({ title: "Störung", body: "text", click: "https://x/y", priority: 4 }, 0);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://ntfy.test/topic");
    expect(init.headers.Click).toBe("https://x/y");
    expect(init.headers.Priority).toBe("4");
    expect(init.headers.Title).toMatch(/^=\?UTF-8\?B\?/);
  });

  it("gives up on a hanging ntfy after 10 s", async () => {
    const timeout = vi.spyOn(AbortSignal, "timeout");
    const fetchMock = vi.fn().mockResolvedValue(new Response("ok"));
    vi.stubGlobal("fetch", fetchMock);
    await sendNtfy({ title: "t", body: "b" }, 0);
    expect(timeout).toHaveBeenCalledWith(10_000);
    expect(fetchMock.mock.calls[0][1].signal).toBeInstanceOf(AbortSignal);
    timeout.mockRestore();
  });

  it("retries 3 times then throws", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response("no", { status: 500 }));
    vi.stubGlobal("fetch", fetchMock);
    await expect(sendNtfy({ title: "t", body: "b" }, 0)).rejects.toThrow("500");
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("succeeds after a transient failure", async () => {
    const fetchMock = vi.fn().mockRejectedValueOnce(new Error("down")).mockResolvedValue(new Response("ok"));
    vi.stubGlobal("fetch", fetchMock);
    await sendNtfy({ title: "t", body: "b" }, 0);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
