import type { Metadata } from "next";
import { safeNextPath } from "@/lib/session";
import { LoginForm } from "./LoginForm";

export const metadata: Metadata = { title: "Log in" };
export const dynamic = "force-dynamic";

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const { next } = await searchParams;
  const devPassword = process.env.NODE_ENV !== "production" && !process.env.APP_PASSWORD_HASH;
  return (
    <main className="grid min-h-dvh place-items-center p-6">
      <div className="card w-full max-w-sm p-8">
        <div className="mb-6 flex flex-col items-center gap-3">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/icon-192.png" alt="" width={96} height={96} />
          <h1 className="text-3xl font-medium">3rdEye</h1>
        </div>
        <LoginForm next={safeNextPath(next)} />
        {devPassword && <p className="mt-2 text-center text-xs text-muted">Dev password: dev</p>}
      </div>
    </main>
  );
}
