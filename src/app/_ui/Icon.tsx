export type IconName = "idea" | "factory" | "robot" | "siren" | "wishlist" | "users" | "settings";

/** Icons8 line icon as a CSS mask, so it takes the current text color in both modes. */
export function Icon({ name, size = 18, className }: { name: IconName; size?: number; className?: string }) {
  const mask = `url(/icons/${name}.svg)`;
  return (
    <span
      aria-hidden
      className={className ? `icon ${className}` : "icon"}
      style={{ width: size, height: size, maskImage: mask, WebkitMaskImage: mask }}
    />
  );
}
