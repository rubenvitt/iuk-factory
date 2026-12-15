import type { ReactNode } from "react";
import { ConfigProvider, Layout } from "antd";
import deDE from "antd/locale/de_DE";
import { requireUser } from "@/auth";
import { Nav } from "./nav";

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
  const { role } = await requireUser();
  return (
    <ConfigProvider locale={deDE}>
      <Layout style={{ minHeight: "100vh" }}>
        <Layout.Header style={{ display: "flex", alignItems: "center", gap: 16, lineHeight: "normal" }}>
          <strong style={{ color: "#fff" }}>IUK Factory</strong>
          <Nav items={role === "admin" ? [...USER_NAV, ...ADMIN_NAV] : USER_NAV} />
        </Layout.Header>
        <Layout.Content style={{ padding: 24 }}>{children}</Layout.Content>
      </Layout>
    </ConfigProvider>
  );
}
