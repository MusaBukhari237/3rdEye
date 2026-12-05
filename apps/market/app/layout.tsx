import { Outfit } from "next/font/google";
import type { ReactNode } from "react";
import "./globals.css";

const outfit = Outfit({ subsets: ["latin"], variable: "--font-outfit", display: "swap" });

export const metadata = {
  title: "Tools for 3rdEye",
  description: "Add something useful to 3rdEye: a page, cards for Today and work it does by itself.",
  icons: { icon: [{ url: "/icon-light.svg", media: "(prefers-color-scheme: light)" }, { url: "/icon.svg", media: "(prefers-color-scheme: dark)" }] },
};

export default function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={outfit.variable}>
      <body>
        <header className="wrap top">
          <a className="brand" href="/"><img src="/icon.svg" alt="" /> 3rdEye <span>Tools</span></a>
          <a className="btn" href={process.env.MARKET_APP_URL ?? "https://github.com/MusaBukhari237/3rdEye"}>Get 3rdEye</a>
        </header>
        <main className="wrap">{children}</main>
      </body>
    </html>
  );
}
