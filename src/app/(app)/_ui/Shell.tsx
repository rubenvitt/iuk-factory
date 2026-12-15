"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Avatar, Button, Drawer, Menu, theme, type MenuProps } from "antd";
import { Icon, type IconName } from "@/app/_ui/Icon";

export type NavItem = { href: string; label: string; icon: IconName; group?: "Betrieb" | "Verwaltung" };

const GROUPS = ["Betrieb", "Verwaltung"] as const;

function menuItems(nav: NavItem[]): MenuProps["items"] {
  const item = (i: NavItem) => ({ key: i.href, icon: <Icon name={i.icon} size={18} />, label: <Link href={i.href}>{i.label}</Link> });
  return [
    ...nav.filter((i) => !i.group).map(item),
    ...GROUPS.filter((g) => nav.some((i) => i.group === g)).map((g) => ({
      type: "group" as const,
      key: g,
      label: g,
      children: nav.filter((i) => i.group === g).map(item),
    })),
  ];
}

function activeKey(nav: NavItem[], path: string): string | undefined {
  // "/admin" is a prefix of every admin page, so it only matches exactly
  return nav.find((i) => (i.href === "/admin" ? path === i.href : path === i.href || path.startsWith(`${i.href}/`)))?.href;
}

function initials(name: string): string {
  return (
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((p) => p[0])
      .join("")
      .toUpperCase() || "?"
  );
}

const brand = (
  <div className="brand">
    <span className="brand-mark" aria-hidden />
    IUK Factory
  </div>
);

export function Shell({ nav, userName, children }: { nav: NavItem[]; userName: string; children: ReactNode }) {
  const { token } = theme.useToken();
  const [open, setOpen] = useState(false);
  const key = activeKey(nav, usePathname());
  const menu = (
    <Menu
      mode="inline"
      items={menuItems(nav)}
      selectedKeys={key ? [key] : []}
      onClick={() => setOpen(false)}
      style={{ borderInlineEnd: 0 }}
    />
  );

  return (
    <div className="app">
      <aside className="app-sidebar">
        {brand}
        <nav className="app-sidebar-nav" aria-label="Hauptnavigation">
          {menu}
        </nav>
        <div className="app-user">
          <Avatar size={28} style={{ background: token.colorPrimaryBg, color: token.colorPrimary, flex: "none", fontSize: 12, fontWeight: 600 }}>
            {initials(userName)}
          </Avatar>
          <span>{userName}</span>
        </div>
      </aside>
      <header className="app-topbar">
        <Button
          type="text"
          aria-label="Menü öffnen"
          onClick={() => setOpen(true)}
          icon={
            <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
              <path d="M3 5h12M3 9h12M3 13h12" />
            </svg>
          }
        />
        {brand}
      </header>
      <Drawer
        placement="left"
        size={280}
        open={open}
        onClose={() => setOpen(false)}
        title={<span className="brand" style={{ padding: 0 }}><span className="brand-mark" aria-hidden />IUK Factory</span>}
        styles={{ body: { padding: "4px 0" } }}
        footer={<span style={{ fontSize: 13, fontWeight: 500 }}>{userName}</span>}
      >
        <nav aria-label="Hauptnavigation">{menu}</nav>
      </Drawer>
      <main className="app-main">
        <div className="app-content">{children}</div>
      </main>
    </div>
  );
}
