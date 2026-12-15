"use client";
import Link from "next/link";
import { Menu } from "antd";

export function Nav({ items }: { items: { href: string; label: string }[] }) {
  return <Menu theme="dark" mode="horizontal" selectable={false} items={items.map((i) => ({ key: i.href, label: <Link href={i.href}>{i.label}</Link> }))} style={{ flex: 1, minWidth: 0 }} />;
}
