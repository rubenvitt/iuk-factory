import { describe, expect, it } from "vitest";
import { weekKey } from "./time";

describe("weekKey", () => {
  it("Montag 00:30 Berlin gehört zur neuen Woche", () => {
    expect(weekKey(new Date("2026-12-20T23:30:00Z"))).toBe("2026-W52");
  });
  it("Sonntag 23:30 Berlin gehört noch zur alten Woche", () => {
    expect(weekKey(new Date("2026-12-20T22:30:00Z"))).toBe("2026-W51");
  });
  it("Jahreswechsel: 1.1.2027 liegt in 2026-W53", () => {
    expect(weekKey(new Date("2027-01-01T12:00:00Z"))).toBe("2026-W53");
  });
});
