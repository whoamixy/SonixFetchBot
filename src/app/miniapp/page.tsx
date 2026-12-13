import type { Metadata, Viewport } from "next";
import MiniApp from "./MiniApp";

export const metadata: Metadata = {
  title: "Music Mini App",
  description: "Search, play and download open-licensed music.",
  robots: { index: false },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  viewportFit: "cover",
  themeColor: "#0b0b14",
};

export default function Page() {
  return <MiniApp />;
}
