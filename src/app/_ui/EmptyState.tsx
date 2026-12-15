import type { ReactNode } from "react";
import { Illustration, type IllustrationName } from "./Illustration";

export function EmptyState({
  illustration,
  title,
  text,
  action,
  boxed = true,
  size = 140,
}: {
  illustration: IllustrationName;
  title: string;
  text: string;
  action?: ReactNode;
  boxed?: boolean;
  size?: number;
}) {
  return (
    <div className={boxed ? "empty-state boxed" : "empty-state"}>
      <Illustration name={illustration} size={size} />
      <h2>{title}</h2>
      <p>{text}</p>
      {action}
    </div>
  );
}
