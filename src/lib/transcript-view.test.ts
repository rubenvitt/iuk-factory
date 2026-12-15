import { describe, expect, it } from "vitest";
import { toViewItems } from "./transcript-view";

describe("toViewItems", () => {
  it("toViewItems keeps unknown events", () => {
    const items = toViewItems([
      { type: "system", subtype: "init", model: "claude-opus-5-5" },
      { type: "mystery", foo: 1 },
      { type: "assistant", message: { content: [{ type: "image_ref", id: "x" }] } },
    ]);
    expect(items.map((i) => i.kind)).toEqual(["system", "system", "system"]);
    expect(items[1].body).toContain('"mystery"');
    expect(items[2].body).toContain('"image_ref"');
  });

  it("toViewItems pairs tool_use with tool_result", () => {
    const items = toViewItems([
      {
        type: "assistant",
        message: {
          content: [
            { type: "text", text: "Ich schaue nach." },
            { type: "tool_use", id: "t1", name: "Bash", input: { command: "ls" } },
            { type: "tool_use", id: "t2", name: "Read", input: { file_path: "/a" } },
          ],
        },
      },
      {
        type: "user",
        message: {
          content: [
            { type: "tool_result", tool_use_id: "t2", content: [{ type: "text", text: "Inhalt" }] },
            { type: "tool_result", tool_use_id: "t1", content: "a\nb", is_error: true },
          ],
        },
      },
      { type: "result", subtype: "success", is_error: false, result: "Fertig.", total_cost_usd: 0.1234, num_turns: 3 },
    ]);
    expect(items.map((i) => [i.kind, i.title])).toEqual([
      ["text", "Claude"],
      ["tool_use", "Bash"],
      ["tool_result", "Fehler: Bash"],
      ["tool_use", "Read"],
      ["tool_result", "Ergebnis: Read"],
      ["result", "Ergebnis"],
    ]);
    expect(items[1].body).toContain('"command": "ls"');
    expect(items[2].body).toBe("a\nb");
    expect(items[4].body).toBe("Inhalt");
    expect(items[5].body).toContain("Fertig.");
    expect(items[5].body).toContain("0.1234");
  });

  it("keeps a tool_result without its tool_use", () => {
    const items = toViewItems([{ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "zz", content: "x" }] } }]);
    expect(items).toEqual([{ key: "0:0", kind: "tool_result", title: "Ergebnis: Werkzeug", body: "x" }]);
  });
});
