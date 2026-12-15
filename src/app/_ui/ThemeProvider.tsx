"use client";

import { useSyncExternalStore, type ReactNode } from "react";
import { ConfigProvider, theme, type MappingAlgorithm } from "antd";
import deDE from "antd/locale/de_DE";

function useMedia(query: string): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const mq = matchMedia(query);
      mq.addEventListener("change", onChange);
      return () => mq.removeEventListener("change", onChange);
    },
    () => matchMedia(query).matches,
    () => false,
  );
}

// Same hex values as globals.css.
const SHARED = {
  colorSuccess: "#12A57A",
  colorWarning: "#E09B13",
  colorError: "#E5484D",
  borderRadius: 10,
  borderRadiusSM: 8,
  borderRadiusLG: 14,
  fontFamily: "var(--font-geist), system-ui, sans-serif",
  fontFamilyCode: "var(--font-geist-mono), ui-monospace, monospace",
};

const LIGHT = {
  colorPrimary: "#4F46E5",
  colorBgLayout: "#F4F5F8",
  colorBgContainer: "#FFFFFF",
  colorBgElevated: "#FFFFFF",
  colorText: "#171B24",
  colorTextSecondary: "#5E6675",
  colorBorder: "#E4E7EC",
};

// Form fields get a slightly stronger edge than the 1px dividers, else inputs vanish on the surface.
const FIELD_BORDER = { light: "#CDD2DA", dark: "#3A4250" };

const DARK = {
  colorPrimary: "#7C74FF",
  colorBgLayout: "#0E1117",
  colorBgContainer: "#161A22",
  colorBgElevated: "#1C212B",
  colorText: "#E7E9EE",
  colorTextSecondary: "#9098A8",
  colorBorder: "#262C38",
};

// darkAlgorithm turns the seed #7C74FF into #6C66DC (too dark for links and buttons); keep the decided value.
const pinDarkPrimary: MappingAlgorithm = (seed, map) => ({ ...map!, colorPrimary: seed.colorPrimary, colorLink: seed.colorPrimary });

/** antd theme that follows the OS color scheme, no toggle. */
export function ThemeProvider({ children }: { children: ReactNode }) {
  const dark = useMedia("(prefers-color-scheme: dark)");
  const reducedMotion = useMedia("(prefers-reduced-motion: reduce)");
  const mode = dark ? DARK : LIGHT;
  const field = dark ? FIELD_BORDER.dark : FIELD_BORDER.light;
  return (
    <ConfigProvider
      locale={deDE}
      theme={{
        algorithm: dark ? [theme.darkAlgorithm, pinDarkPrimary] : theme.defaultAlgorithm,
        token: {
          ...SHARED,
          ...mode,
          colorInfo: mode.colorPrimary,
          colorLink: mode.colorPrimary,
          colorTextHeading: mode.colorText,
          colorBorderSecondary: mode.colorBorder,
          colorSplit: mode.colorBorder,
          motion: !reducedMotion,
        },
        components: {
          // dark: lighter tint so the active item stays above 4.5:1 on its tinted background
          Menu: { itemBg: "transparent", itemHeight: 36, itemMarginInline: 8, groupTitleFontSize: 12, ...(dark && { itemSelectedColor: "#A9A3FF" }) },
          Table: { headerBg: "transparent" },
          // white on #7C74FF is only 3.6:1; dark text reaches 5.2:1
          Button: dark ? { primaryColor: "#0E1117" } : {},
          Input: { colorBorder: field },
          InputNumber: { colorBorder: field },
          Select: { colorBorder: field },
        },
      }}
    >
      {children}
    </ConfigProvider>
  );
}
