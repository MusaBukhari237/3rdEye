import type { Metadata } from "next";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { standaloneMode } from "@/app/api/proxy/request-security";
import { SetupForm } from "./SetupForm";

export const metadata: Metadata = { title: "Set up 3rdEye" };
export const dynamic = "force-dynamic";

export default async function SetupPage() {
  if (!standaloneMode() || (await headers()).get("x-thirdeye-setup") !== "required") redirect("/");
  return (
    <main className="grid min-h-dvh place-items-center p-6">
      <div className="card w-full max-w-md p-8">
        <div className="mb-6 flex flex-col items-center gap-3">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/icon-192.png" alt="" width={80} height={80} />
          <h1 className="text-3xl font-medium">Set up 3rdEye</h1>
        </div>
        <SetupForm requireCode={Boolean(process.env.THIRDEYE_SETUP_CODE)} />
      </div>
    </main>
  );
}
