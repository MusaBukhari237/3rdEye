import type { Metadata } from "next";
import { Providers } from "@/components/Providers";
import { StartFlow } from "./StartFlow";

export const metadata: Metadata = { title: "Welcome" };

export default function StartPage() {
  return (
    <Providers>
      <StartFlow />
    </Providers>
  );
}
