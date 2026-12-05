import type { Metadata } from "next";
import { Dock } from "@/components/dock/Dock";
import "./dock.css";

export const metadata: Metadata = { title: "Dock" };

export default function DockPage() {
  return <Dock />;
}
