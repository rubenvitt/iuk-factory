import type { ReactNode } from "react";
import { Illustration, type IllustrationName } from "./Illustration";

export function EmptyState({
  illustration,
  title,
  text,
  action,
  boxed = true,
}: {
  illustration: IllustrationName;
  title: string;
  text: string;
  action?: ReactNode;
  boxed?: boolean;
}) {
  return (
    <div className={boxed ? "empty-state boxed" : "empty-state"}>
      <Illustration name={illustration} size={140} />
      <h2>{title}</h2>
      <p>{text}</p>
      {action}
    </div>
  );
}
