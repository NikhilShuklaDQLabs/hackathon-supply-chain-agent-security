import type { Metadata, Viewport } from "next";
import Script from "next/script";
import "../src/index.css";
import { appearanceScript } from "../src/theme";

export const metadata: Metadata = {
  title: "MeriGuard",
  description: "Agent security scanner for AI supply chains",
  icons: {
    icon: "/favicon.png",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#f4f6fb",
  colorScheme: "light dark",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" data-theme="meriguard" data-appearance="light" suppressHydrationWarning>
      <head>
        <Script id="meriguard-appearance" strategy="beforeInteractive">
          {appearanceScript}
        </Script>
      </head>
      <body>{children}</body>
    </html>
  );
}
