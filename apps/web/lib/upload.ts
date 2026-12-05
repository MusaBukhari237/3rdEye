// Uploads with progress. fetch can't report it, so this uses XMLHttpRequest.
import type { FileRef } from "@thirdeye/contract/chat";
import { ApiError, goToLogin } from "./api";

export function uploadFile(file: File | Blob, options: { name?: string; onProgress?: (share: number) => void; signal?: AbortSignal } = {}): Promise<FileRef> {
  return new Promise((resolve, reject) => {
    const form = new FormData();
    form.set("file", file, options.name ?? (file instanceof File ? file.name : "file"));
    const request = new XMLHttpRequest();
    request.open("POST", "/api/proxy/files");
    request.upload.onprogress = (event) => event.lengthComputable && options.onProgress?.(event.loaded / event.total);
    request.onerror = () => reject(new ApiError("No connection", 0));
    request.onabort = () => reject(new DOMException("Stopped", "AbortError"));
    request.onload = () => {
      if (request.status === 401) goToLogin();
      let body: FileRef & { error?: string };
      try {
        body = JSON.parse(request.responseText) as typeof body;
      } catch {
        return reject(new ApiError(`Upload failed (${request.status})`, request.status));
      }
      if (request.status >= 200 && request.status < 300) resolve(body);
      else reject(new ApiError(body.error ?? `Upload failed (${request.status})`, request.status));
    };
    options.signal?.addEventListener("abort", () => request.abort(), { once: true });
    request.send(form);
  });
}
