"use server";

import { randomUUID } from "node:crypto";
import { rename, unlink, writeFile } from "node:fs/promises";
import { cookies, headers } from "next/headers";
import { clientAddress, sameOriginRequest } from "@/app/api/proxy/request-security";
import { attemptLimiter } from "@/app/login/rate-limit";
import { checkPassword, hashPassword, passwordIsSet } from "@/lib/password";
import { SESSION_COOKIE, verifySessionToken } from "@/lib/session";

const attempts = attemptLimiter(10);
let updating = false;

/** Whether there is a password yet, so the form knows to ask for the old one. */
export async function hasPassword(): Promise<boolean> {
  if (!await verifySessionToken((await cookies()).get(SESSION_COOKIE)?.value)) return true;
  return passwordIsSet();
}

export async function updatePassword(_: { message?: string; ok?: boolean }, form: FormData): Promise<{ message?: string; ok?: boolean }> {
  const list = await headers();
  const session = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!sameOriginRequest(list) || !await verifySessionToken(session)) return { message: "Sign in again to change your password." };
  const file = process.env.THIRDEYE_PASSWORD_FILE;
  if (!file || process.env.APP_PASSWORD_HASH) return { message: "This password is managed on the computer that runs 3rdEye." };
  const next = String(form.get("next") || "");
  const previous = String(form.get("current") || "");
  if (next.length < 8 || Buffer.byteLength(next) > 72) return { message: "Use at least 8 characters and up to 72 bytes." };
  if (next !== form.get("confirm")) return { message: "The new passwords don’t match." };
  const client = clientAddress(list);
  if (!attempts.take(client)) return { message: "Too many tries. Wait 15 minutes." };
  if (updating) return { message: "A password change is already in progress." };
  updating = true;
  const temporary = file + "." + randomUUID() + ".tmp";
  try {
    // The first one, on a computer that never had one, needs no old password.
    if (await passwordIsSet() && await checkPassword(previous) !== "ok") return { message: "The current password is incorrect." };
    await writeFile(temporary, await hashPassword(next), { flag: "wx", mode: 0o600 });
    await rename(temporary, file);
    attempts.clear(client);
    return { ok: true, message: "Saved. Use it to open 3rdEye on other devices." };
  } catch {
    return { message: "Couldn’t save the password. Check that the data folder is writable." };
  } finally {
    await unlink(temporary).catch(() => {});
    updating = false;
  }
}

