import type { ReactNode } from "react";
import { requireUser } from "@/auth";
import { Shell } from "./_ui/Shell";

const USER_NAV = [{ href: "/wuensche", label: "Meine Wünsche" }];
const ADMIN_NAV = [
  { href: "/admin", label: "Übersicht" },
  { href: "/admin/jobs", label: "Jobs" },
  { href: "/admin/vorfaelle", label: "Vorfälle" },
  { href: "/admin/wuensche", label: "Wünsche" },
  { href: "/admin/nutzer", label: "Nutzer" },
  { href: "/admin/einstellungen", label: "Einstellungen" },
];

export default async function AppLayout({ children }: { children: ReactNode }) {
  const { user, role } = await requireUser();
  return (
    <Shell nav={role === "admin" ? [...USER_NAV, ...ADMIN_NAV] : USER_NAV} userName={user.name}>
      {children}
    </Shell>
  );
}
