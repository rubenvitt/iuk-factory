"use client";
import type { ReactNode } from "react";
import Link from "next/link";
import { ConfigProvider, Layout, Menu } from "antd";
import deDE from "antd/locale/de_DE";

export function Shell({ nav, userName, children }: { nav: { href: string; label: string }[]; userName: string; children: ReactNode }) {
  return (
    <ConfigProvider locale={deDE}>
      <Layout style={{ minHeight: "100vh" }}>
        <Layout.Header style={{ display: "flex", alignItems: "center", gap: 16, lineHeight: "normal" }}>
          <strong style={{ color: "#fff" }}>IUK Factory</strong>
          <Menu theme="dark" mode="horizontal" selectable={false} items={nav.map((i) => ({ key: i.href, label: <Link href={i.href}>{i.label}</Link> }))} style={{ flex: 1, minWidth: 0 }} />
          <span style={{ color: "#fff" }}>{userName}</span>
        </Layout.Header>
        <Layout.Content style={{ padding: 24 }}>{children}</Layout.Content>
      </Layout>
    </ConfigProvider>
  );
}
