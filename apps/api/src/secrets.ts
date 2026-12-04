import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { closeSync, constants, linkSync, lstatSync, mkdirSync, openSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";

export function parseSecretsKey(value: string): Buffer {
  const hex = /^[a-f0-9]{64}$/i.test(value);
  const base64 = /^[A-Za-z0-9+/_-]{43}=?$/.test(value);
  if (!hex && !base64) throw new Error("SECRETS_KEY must encode 32 bytes in hex or base64");
  return Buffer.from(value, hex ? "hex" : "base64");
}

export class SecretStore {
  private key?: Buffer;

  constructor(private readonly dataDir: string, configuredKey?: string) {
    if (configuredKey) this.key = parseSecretsKey(configuredKey);
  }

  private encryptionKey(): Buffer {
    if (this.key) return this.key;
    const filename = path.join(this.dataDir, "secrets.key");
    mkdirSync(this.dataDir, { recursive: true, mode: 0o700 });
    if (!lstatSync(filename, { throwIfNoEntry: false })) {
      const temporary = path.join(this.dataDir, `.secrets-${randomBytes(12).toString("hex")}`);
      writeFileSync(temporary, randomBytes(32).toString("hex"), { mode: 0o600, flag: "wx" });
      try {
        linkSync(temporary, filename);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      } finally {
        unlinkSync(temporary);
      }
    }
    if (!lstatSync(filename).isFile()) throw new Error("The local secrets key is not a regular file");
    const fd = openSync(filename, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    try {
      this.key = parseSecretsKey(readFileSync(fd, "utf8").trim());
      return this.key;
    } finally {
      closeSync(fd);
    }
  }

  seal(value: string, binding: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.encryptionKey(), iv);
    cipher.setAAD(Buffer.from(binding));
    const data = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
    return ["v1", ...[iv, cipher.getAuthTag(), data].map((part) => part.toString("base64url"))].join(".");
  }

  open(value: string, binding: string): string {
    try {
      const parts = value.split(".");
      if (parts.length !== 4 || parts[0] !== "v1") throw new Error();
      const [iv, tag, data] = parts.slice(1).map((part) => Buffer.from(part, "base64url")) as [Buffer, Buffer, Buffer];
      const decipher = createDecipheriv("aes-256-gcm", this.encryptionKey(), iv, { authTagLength: 16 });
      decipher.setAAD(Buffer.from(binding));
      decipher.setAuthTag(tag);
      return Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
    } catch {
      throw new Error("Could not decrypt a saved credential. Restore the original secrets key or reconnect the account.");
    }
  }
}
