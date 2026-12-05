import type { Metadata } from "next";
import { ToolDetails } from "./ToolDetails";

export const metadata: Metadata = { title: "Tool" };

export default async function ToolDetailsPage({ params }: { params: Promise<{ id: string }> }) {
  return <ToolDetails id={(await params).id} />;
}
