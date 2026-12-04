import type { Metadata } from "next";
import { CaptureView } from "./CaptureView";

export const metadata: Metadata = { title: "Capture" };

export default function CapturePage() {
  return <CaptureView />;
}
