// Pure (no node imports): the transcript viewer runs it in the browser over all lines loaded so far.

/** key = line index : block index, stable while lines are appended. */
export type ViewItem = { key: string; kind: "text" | "tool_use" | "tool_result" | "result" | "system"; title: string; body: string; at?: string };

type Obj = Record<string, unknown>;
type Block = Obj & { type?: string };

const json = (v: unknown) => JSON.stringify(v, null, 2);

function resultText(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content))
    return content.map((c: Block) => (c?.type === "text" && typeof c.text === "string" ? c.text : json(c))).join("\n");
  return json(content);
}

function contentOf(line: Obj): Block[] | null {
  if (line.type !== "assistant" && line.type !== "user") return null;
  const content = (line.message as Obj | undefined)?.content;
  if (typeof content === "string") return [{ type: "text", text: content }];
  return Array.isArray(content) ? (content as Block[]) : null;
}

/** stream-json lines to display items; each tool result follows its tool call, nothing is dropped. */
export function toViewItems(lines: object[]): ViewItem[] {
  const groups: ViewItem[][] = [];
  const toolCalls = new Map<string, ViewItem[]>();
  for (const [li, raw] of lines.entries()) {
    const line = raw as Obj;
    const at = typeof line.timestamp === "string" ? line.timestamp : undefined;
    let bi = 0;
    const add = (item: Omit<ViewItem, "at" | "key">) => {
      const full = { ...item, key: `${li}:${bi++}` };
      const group = [at ? { ...full, at } : full];
      groups.push(group);
      return group;
    };
    if (line.type === "result") {
      const meta = [
        typeof line.total_cost_usd === "number" && `Kosten (Schätzung): ${line.total_cost_usd} USD`,
        typeof line.num_turns === "number" && `Züge: ${line.num_turns}`,
      ].filter(Boolean);
      add({ kind: "result", title: line.is_error ? "Ergebnis (Fehler)" : "Ergebnis", body: [String(line.result ?? ""), meta.join(" · ")].filter(Boolean).join("\n\n") });
      continue;
    }
    const blocks = contentOf(line);
    if (!blocks) {
      add({ kind: "system", title: line.type === "system" ? `System: ${String(line.subtype ?? "")}` : `Ereignis: ${String(line.type ?? "unbekannt")}`, body: json(line) });
      continue;
    }
    for (const b of blocks) {
      if (b.type === "text") add({ kind: "text", title: line.type === "user" ? "Eingabe" : "Claude", body: String(b.text ?? "") });
      else if (b.type === "thinking") add({ kind: "text", title: "Überlegung", body: String(b.thinking ?? "") });
      else if (b.type === "tool_use") toolCalls.set(String(b.id), add({ kind: "tool_use", title: String(b.name ?? "Werkzeug"), body: json(b.input) }));
      else if (b.type === "tool_result") {
        const call = toolCalls.get(String(b.tool_use_id));
        const item: Omit<ViewItem, "key"> = { kind: "tool_result", title: `${b.is_error ? "Fehler" : "Ergebnis"}: ${call?.[0].title ?? "Werkzeug"}`, body: resultText(b.content) };
        if (call) call.push({ ...item, key: `${li}:${bi++}`, ...(at && { at }) });
        else add(item);
      } else add({ kind: "system", title: `Block: ${String(b.type ?? "unbekannt")}`, body: json(b) });
    }
  }
  return groups.flat();
}
