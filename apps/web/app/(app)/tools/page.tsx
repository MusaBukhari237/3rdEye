import type { Metadata } from "next";
import { StoreView } from "./StoreView";

export const metadata: Metadata = { title: "Tools" };

export default function ToolsPage() {
  return <StoreView />;
}
