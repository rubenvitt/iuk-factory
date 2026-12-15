import { describe, expect, it } from "vitest";
import { roleFor } from "./roles";

describe("roleFor", () => {
  it("maps groups to roles", () => {
    expect(roleFor(["server-admin"])).toBe("admin");
    expect(roleFor(["factory"])).toBe("user");
    expect(roleFor(["factory", "server-admin"])).toBe("admin");
    expect(roleFor([])).toBeNull();
  });
});
