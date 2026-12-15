import type { ReactNode } from "react";

export const metadata = { title: "IUK Factory" };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="de">
      <body>{children}</body>
    </html>
  );
}
