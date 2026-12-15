export type Role = "admin" | "user";

export function roleFor(groups: string[]): Role | null {
  if (groups.includes("server-admin")) return "admin";
  if (groups.includes("factory")) return "user";
  return null;
}
