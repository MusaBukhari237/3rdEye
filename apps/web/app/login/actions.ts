"use server";

import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { checkPassword } from "@/lib/password";
import { createSessionToken, safeNextPath, SESSION_COOKIE, SESSION_MAX_AGE } from "@/lib/session";
import { clientAddress, sameOriginRequest, secureCookie } from "@/app/api/proxy/request-security";
import { loginAttempts } from "./rate-limit";

export interface LoginState {
  error?: string;
}

export async function login(_previous: LoginState, form: FormData): Promise<LoginState> {
  const list = await headers();
  if (!sameOriginRequest(list)) return { error: "Cross-site request refused." };
  const client = clientAddress(list);
  if (!loginAttempts.take(client)) {
    return { error: "Too many tries. Wait 15 minutes." };
  }

  const result = await checkPassword(String(form.get("password") ?? ""));
  if (result === "not-configured") return { error: "Login is not set up. Check APP_PASSWORD_HASH." };
  if (result === "wrong") return { error: "Wrong password." };
  loginAttempts.clear(client);

  let token: string;
  try {
    token = await createSessionToken();
  } catch {
    return { error: "Login is not set up. Check SESSION_SECRET." };
  }
  (await cookies()).set(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: secureCookie(list),
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_MAX_AGE,
  });
  redirect(safeNextPath(form.get("next")));
}

export async function logout(): Promise<void> {
  if (!sameOriginRequest(await headers())) return;
  (await cookies()).delete(SESSION_COOKIE);
  redirect("/login");
}
