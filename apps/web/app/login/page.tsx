import type { Metadata } from "next";
import { Door } from "@/components/Door";
import { safeNextPath } from "@/lib/session";
import { LoginForm } from "./LoginForm";

export const metadata: Metadata = { title: "Log in" };
export const dynamic = "force-dynamic";

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const { next } = await searchParams;
  const devPassword = process.env.NODE_ENV !== "production" && !process.env.APP_PASSWORD_HASH;
  return (
    <Door title="Good to see you">
      <LoginForm next={safeNextPath(next)} />
      {devPassword && <p className="mt-2 text-xs text-muted">Dev password: dev</p>}
    </Door>
  );
}
