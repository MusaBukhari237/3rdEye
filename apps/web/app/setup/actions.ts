"use server";

import { randomUUID, timingSafeEqual } from "node:crypto";
import { link, stat, unlink, writeFile } from "node:fs/promises";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { clientAddress, sameOriginRequest, secureCookie, standaloneMode } from "@/app/api/proxy/request-security";
import { attemptLimiter } from "@/app/login/rate-limit";
import { hashPassword } from "@/lib/password";
import { isValidTimeZone } from "@/lib/time";
import { createSessionToken, SESSION_COOKIE, SESSION_MAX_AGE } from "@/lib/session";

const attempts = attemptLimiter(10);
const keyProviders = ["openai", "openrouter", "google"];
let settingUp = false;

function codeMatches(input: string, secret: string): boolean {
  const a = Buffer.from(input.trim());
  const b = Buffer.from(secret);
  return a.length === b.length && timingSafeEqual(a, b);
}

async function apiPut(route: string, data: Record<string, unknown>) {
  const response = await fetch(`${process.env.API_URL}${route}`, {
    method: "PUT",
    headers: { authorization: `Bearer ${process.env.API_TOKEN}`, "content-type": "application/json" },
    body: JSON.stringify(data),
    redirect: "error",
    signal: AbortSignal.timeout(10_000),
  });
  return response.ok;
}

export async function finishSetup(_previous: { error?: string }, form: FormData): Promise<{ error?: string }> {
  const list = await headers();
  const file = process.env.THIRDEYE_PASSWORD_FILE;
  if (!standaloneMode() || !file || list.get("x-thirdeye-setup") !== "required") {
    return { error: "Setup is already complete." };
  }
  if (!sameOriginRequest(list)) return { error: "Cross-site request refused." };

  const code = process.env.THIRDEYE_SETUP_CODE;
  const client = clientAddress(list);
  if (code) {
    if (!attempts.take(client)) return { error: "Too many tries. Wait 15 minutes." };
    if (!codeMatches(String(form.get("code") ?? ""), code)) return { error: "Enter the setup code from the server log." };
    attempts.clear(client);
  }

  const name = String(form.get("name") ?? "").trim();
  const password = String(form.get("password") ?? "");
  const provider = String(form.get("provider") ?? "");
  const value = String(form.get("value") ?? "").trim();
  if (!name || name.length > 100) return { error: "Enter a name of up to 100 characters." };
  if (password.length < 8 || Buffer.byteLength(password) > 72) {
    return { error: "Use at least 8 characters and up to 72 bytes for your password." };
  }
  if (provider && (!value || value.length > 4096)) return { error: "Enter your provider key or Ollama address." };

  let providerSettings: Record<string, string> | undefined;
  if (provider === "ollama") {
    try {
      const address = new URL(value);
      if (!["http:", "https:"].includes(address.protocol) || address.username || address.password || address.search || address.hash) {
        throw new Error("Invalid address");
      }
      providerSettings = { base_url: address.href.replace(/\/$/, "") };
    } catch {
      return { error: "Enter a full Ollama address, such as http://localhost:11434." };
    }
  } else if (keyProviders.includes(provider)) {
    providerSettings = { key: value };
  } else if (provider) {
    return { error: "Select a provider from the list." };
  }

  if (settingUp) return { error: "Setup is already in progress." };
  settingUp = true;
  const temporary = `${file}.${randomUUID()}.tmp`;
  try {
    const exists = await stat(file).then(() => true, (error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") throw error;
      return false;
    });
    if (exists) return { error: "Setup is already complete." };

    await writeFile(temporary, await hashPassword(password), { flag: "wx", mode: 0o600 });
    const token = await createSessionToken();
    if (providerSettings && !await apiPut(`/providers/${provider}/key`, providerSettings)) {
      return { error: "The server could not save this provider. Check the details or set it up later in Settings." };
    }
    const timezone = String(form.get("timezone") ?? "");
    if (!await apiPut("/settings", { "owner.name": name, ...(isValidTimeZone(timezone) ? { timezone } : {}) })) return { error: "The server could not save your name. Try again." };
    await link(temporary, file);
    (await cookies()).set(SESSION_COOKIE, token, {
      httpOnly: true, secure: secureCookie(list), sameSite: "lax", path: "/", maxAge: SESSION_MAX_AGE,
    });
  } catch {
    return { error: "Setup could not be saved. Check that the server is running and the data folder is writable." };
  } finally {
    await unlink(temporary).catch(() => {});
    settingUp = false;
  }
  redirect("/");
}
