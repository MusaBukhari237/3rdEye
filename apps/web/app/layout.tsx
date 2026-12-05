import type { Metadata, Viewport } from "next";
import { Outfit } from "next/font/google";
import type { ReactNode } from "react";
import { PREFS_SCRIPT } from "@/lib/prefs-script";
import "./globals.css";

const outfit = Outfit({ subsets: ["latin"], variable: "--font-outfit", display: "swap" });

export const metadata: Metadata = {
  title: { default: "3rdEye", template: "%s · 3rdEye" },
  description: "Your to-dos, memory and AI agents in one place",
  applicationName: "3rdEye",
  robots: { index: false, follow: false },
  appleWebApp: { capable: true, title: "3rdEye", statusBarStyle: "black-translucent" },
  icons: {
    icon: [
      { url: "/icon.svg", type: "image/svg+xml", media: "(prefers-color-scheme: dark)" },
      { url: "/icon-light.svg", type: "image/svg+xml", media: "(prefers-color-scheme: light)" },
    ],
    apple: "/apple-touch-icon.png",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  // Shrink the page above the Android keyboard so the composer stays visible.
  interactiveWidget: "resizes-content",
  themeColor: "#070a16",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    // The script below sets theme attributes on <html> before React loads.
    <html lang="en" className={outfit.variable} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: PREFS_SCRIPT }} />
      </head>
      <body>
        <div className="wall" style={{ backgroundImage: "var(--wall)" }} aria-hidden="true" />
        {children}
      </body>
    </html>
  );
}
