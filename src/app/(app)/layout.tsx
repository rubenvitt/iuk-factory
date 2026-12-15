import type { ReactNode } from "react";
import { requireUser } from "@/auth";
import { Shell, type NavItem } from "./_ui/Shell";

const USER_NAV: NavItem[] = [{ href: "/wuensche", label: "Meine Wünsche", icon: "idea" }];
const ADMIN_NAV: NavItem[] = [
  { href: "/admin", label: "Übersicht", icon: "factory", group: "Betrieb" },
  { href: "/admin/jobs", label: "Jobs", icon: "robot", group: "Betrieb" },
  { href: "/admin/vorfaelle", label: "Vorfälle", icon: "siren", group: "Betrieb" },
  { href: "/admin/wuensche", label: "Wünsche", icon: "wishlist", group: "Verwaltung" },
  { href: "/admin/nutzer", label: "Nutzer", icon: "users", group: "Verwaltung" },
  { href: "/admin/einstellungen", label: "Einstellungen", icon: "settings", group: "Verwaltung" },
];

export default async function AppLayout({ children }: { children: ReactNode }) {
  const { user, role } = await requireUser();
  return (
    <Shell nav={role === "admin" ? [...USER_NAV, ...ADMIN_NAV] : USER_NAV} userName={user.name}>
      {children}
    </Shell>
  );
}
