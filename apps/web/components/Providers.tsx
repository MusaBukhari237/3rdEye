"use client";

import type { ReactNode } from "react";
import { SWRConfig } from "swr";
import { api, ApiError } from "@/lib/api";
import { ToastProvider } from "./Toast";

export function Providers({ children }: { children: ReactNode }) {
  return (
    <SWRConfig
      value={{
        fetcher: (path: string) => api(path),
        keepPreviousData: false,
        errorRetryCount: 3,
        shouldRetryOnError: (error: unknown) => !(error instanceof ApiError && error.status >= 400 && error.status < 500),
      }}
    >
      <ToastProvider>{children}</ToastProvider>
    </SWRConfig>
  );
}
