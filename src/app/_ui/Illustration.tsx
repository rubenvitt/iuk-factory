export type IllustrationName = "ideas" | "factory" | "lock" | "calm" | "sent" | "monitor";

/** Decorative Icons8 line illustration; dimmed and inverted in dark mode via globals.css. */
export function Illustration({ name, size = 160, className }: { name: IllustrationName; size?: number; className?: string }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element -- small static SVGs, nothing for next/image to optimise
    <img
      src={`/illustrations/${name}.svg`}
      alt=""
      width={size}
      height={size}
      className={className ? `illustration ${className}` : "illustration"}
      style={{ objectFit: "contain" }}
    />
  );
}
