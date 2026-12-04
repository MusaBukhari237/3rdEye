/** A temporary id for something not saved yet. crypto.randomUUID is missing on plain http://ip:port pages. */
export function tempId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return `tmp-${Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")}`;
}
