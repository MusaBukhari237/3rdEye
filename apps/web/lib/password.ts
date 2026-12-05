// Server only: used by the login action.
import bcrypt from "bcryptjs";
import { readFile } from "node:fs/promises";

export type PasswordResult = "ok" | "wrong" | "not-configured";

export async function checkPassword(password: string): Promise<PasswordResult> {
  if (!process.env.APP_PASSWORD_HASH && process.env.THIRDEYE_PASSWORD_FILE && Buffer.byteLength(password) > 72) return "wrong";
  const hash = process.env.APP_PASSWORD_HASH || await storedHash();
  if (!hash) {
    if (process.env.NODE_ENV === "production") return "not-configured";
    return password === "dev" ? "ok" : "wrong";
  }
  // A hash mangled by .env "$" expansion would otherwise just look like a wrong password.
  if (!/^\$2[aby]\$\d{2}\$.{53}$/.test(hash)) return "not-configured";
  return (await bcrypt.compare(password, hash)) ? "ok" : "wrong";
}

/** False on a fresh desktop install: the first password is then set without an old one. */
export async function passwordIsSet(): Promise<boolean> {
  return !!(process.env.APP_PASSWORD_HASH || await storedHash());
}

async function storedHash(): Promise<string | undefined> {
  const file = process.env.THIRDEYE_PASSWORD_FILE;
  if (!file) return;
  try {
    return (await readFile(file, "utf8")).trim();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
}

export function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, 12);
}
