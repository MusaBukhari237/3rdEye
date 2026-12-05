import type { Metadata } from "next";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { standaloneMode } from "@/app/api/proxy/request-security";
import { Door } from "@/components/Door";
import { SetupForm } from "./SetupForm";

export const metadata: Metadata = { title: "Set up 3rdEye" };
export const dynamic = "force-dynamic";

export default async function SetupPage() {
  if (!standaloneMode() || (await headers()).get("x-thirdeye-setup") !== "required") redirect("/");
  return (
    <Door title="Choose a password">
      <SetupForm requireCode={Boolean(process.env.THIRDEYE_SETUP_CODE)} />
    </Door>
  );
}
