"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Alert, Button, Pagination, Tag, theme } from "antd";
import { toViewItems, type ViewItem } from "@/lib/transcript-view";

const PAGE_SIZE = 50;
const POLL_MS = 3_000;
const BACKOFF_MIN_MS = 2_000;
const BACKOFF_MAX_MS = 30_000;

const KIND: Record<ViewItem["kind"], { label: string; color: string; open: boolean }> = {
  text: { label: "Text", color: "blue", open: true },
  tool_use: { label: "Werkzeug", color: "purple", open: false },
  tool_result: { label: "Ausgabe", color: "geekblue", open: false },
  result: { label: "Ergebnis", color: "green", open: true },
  system: { label: "System", color: "default", open: false },
};

type Chunk = { lines: object[]; next: number; size: number; status: string };

/** Loads the transcript in byte chunks from the admin API; follows a live job by polling. */
export function Transkript({ jobId }: { jobId: string }) {
  const { token } = theme.useToken();
  const [lines, setLines] = useState<object[]>([]);
  const [pos, setPos] = useState({ next: 0, size: 0, status: "" });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string>();
  const [failures, setFailures] = useState(0);
  const [page, setPage] = useState(1);
  const nextRef = useRef(0);
  const inflight = useRef(false);

  // state is only set after the first await, and a load never overlaps another (same offset = duplicate lines)
  const load = useCallback(async () => {
    if (inflight.current) return;
    inflight.current = true;
    try {
      const res = await fetch(`/api/admin/jobs/${jobId}/transcript?from=${nextRef.current}`, { cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const chunk = (await res.json()) as Chunk;
      nextRef.current = chunk.next;
      if (chunk.lines.length) setLines((prev) => prev.concat(chunk.lines));
      setPos({ next: chunk.next, size: chunk.size, status: chunk.status });
      setError(undefined);
      setFailures(0);
    } catch (e) {
      setFailures((n) => n + 1);
      setError(`Transkript konnte nicht geladen werden (${(e as Error).message}).`);
    } finally {
      inflight.current = false;
      setLoading(false);
    }
  }, [jobId]);

  useEffect(() => {
    void load();
  }, [load]);

  const live = pos.status === "queued" || pos.status === "running";
  const caughtUp = pos.next >= pos.size;
  // While live, keep polling even when caught up or bytes remain (a torn last line leaves next < size);
  // after an error (also before the first status is known) retry with backoff 2 s, 4 s … 30 s.
  useEffect(() => {
    if (!live && !error) return;
    const delay = error ? Math.min(BACKOFF_MIN_MS * 2 ** (failures - 1), BACKOFF_MAX_MS) : POLL_MS;
    const t = setTimeout(() => void load(), delay);
    return () => clearTimeout(t);
  }, [live, error, failures, load, pos]);

  const items = useMemo(() => toViewItems(lines), [lines]);
  const shown = items.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  return (
    <>
      {error && <Alert type="error" title={error} style={{ marginBottom: 16 }} />}
      {live && <Tag color="processing">live</Tag>}
      {items.length === 0 && <p>{pos.status ? "Noch kein Transkript." : "Lade …"}</p>}
      {shown.map((item) => (
        <details key={item.key} open={KIND[item.kind].open} style={{ borderBottom: `1px solid ${token.colorBorderSecondary}`, padding: "8px 0" }}>
          <summary style={{ cursor: "pointer" }}>
            <Tag color={KIND[item.kind].color}>{KIND[item.kind].label}</Tag>
            {item.title}
            {item.at && <span style={{ color: token.colorTextTertiary, marginLeft: 8 }}>{item.at}</span>}
          </summary>
          <pre style={{ whiteSpace: "pre-wrap", wordBreak: "break-word", maxHeight: 400, overflow: "auto", margin: "6px 0 0", fontSize: 12 }}>{item.body}</pre>
        </details>
      ))}
      {items.length > PAGE_SIZE && (
        <Pagination style={{ marginTop: 16 }} current={page} pageSize={PAGE_SIZE} total={items.length} onChange={setPage} showSizeChanger={false} />
      )}
      {!caughtUp && (
        <Button style={{ marginTop: 16 }} loading={loading} onClick={() => {
            setLoading(true);
            void load();
          }}>
          Weitere laden (noch {Math.ceil((pos.size - pos.next) / 1024)} KB)
        </Button>
      )}
    </>
  );
}
