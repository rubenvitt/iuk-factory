import { Badge } from "antd";
import type { StatusLabels } from "@/lib/labels";

/** Status dot plus German label; unknown values fall back to the raw code. */
export function StatusBadge({ labels, value }: { labels: StatusLabels; value: string }) {
  return <Badge status={labels[value]?.color ?? "default"} text={labels[value]?.label ?? value} />;
}
