import type { Metadata } from "next";
import { Suspense } from "react";
import { HeartbeatView } from "./HeartbeatView";

export const metadata: Metadata = { title: "Heartbeat" };

export default function HeartbeatPage() {
  return (
    <Suspense>
      <HeartbeatView />
    </Suspense>
  );
}
