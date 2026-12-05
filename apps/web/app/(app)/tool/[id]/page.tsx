import type { Metadata } from "next";
import { Suspense } from "react";
import { ToolPage } from "./ToolPage";

export const metadata: Metadata = { title: "Tool" };

export default async function Tool({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <Suspense>
      <ToolPage id={id} />
    </Suspense>
  );
}
