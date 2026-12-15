import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: "Melodia — Telegram Music Platform",
  description: "Telegram music bot, Mini App and admin dashboard for open-licensed and public-domain music.",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  viewportFit: "cover",
  themeColor: "#0b0b0d",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  // Fonts are self-hosted only via system stacks (see globals.css --font-sans/--font-mono).
  // External Google Fonts were removed: they add a third-party network dependency on every
  // page and fail silently offline; the design tokens fall back to system-ui / ui-monospace.
  return (
    <html lang="en">
      <body className="antialiased">{children}</body>
    </html>
  );
}
