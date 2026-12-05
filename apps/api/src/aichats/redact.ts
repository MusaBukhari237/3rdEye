const SECRET = /-----BEGIN [^-\r\n]*PRIVATE KEY-----[\s\S]*?(?:-----END [^-\r\n]*PRIVATE KEY-----|$)|\b(?:sk[-_]|gh[pousr]_|github_pat_|xox[baprs]-|AIza|AKIA|ASIA|ya29\.|glpat-)[A-Za-z0-9_./=-]{8,}|\beyJ[\w-]+\.[\w-]+\.[\w-]+|\bbearer\s+[\w.+/=~-]+|https?:\/\/[^\s/@]+:[^\s/@]+@|\b(?:[\w.-]*[_-])?(?:password|passwd|passphrase|secret|token|authorization|api[_-]?key)\b["']?\s*[:=]\s*(?:"[^"\r\n]*"|'[^'\r\n]*'|[^\s"',;]+)|\b(?:password|passphrase|passcode|setup code)\s+(?:is\s+)[^\r\n,;]+/gi;

export function cleanChatText(text: string, max: number) {
  return text.replace(SECRET, "[hidden]").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "").trim().slice(0, max);
}
