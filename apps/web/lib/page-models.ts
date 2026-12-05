"use client";

// A different model for the small box on some pages. Empty = the one from Settings.
import { useCallback } from "react";
import { useToast } from "@/components/Toast";
import { api, errorMessage } from "./api";
import { useSettings } from "./hooks";

export type PageModels = Record<string, { model: string; effort: string }>;

export function usePageModels() {
  const { data, mutate } = useSettings();
  const toast = useToast();
  const models = (data?.["page.models"] as PageModels | undefined) ?? {};
  const save = useCallback(
    async (page: string, choice: { model: string; effort: string }) => {
      const next = { ...((data?.["page.models"] as PageModels | undefined) ?? {}), [page]: choice };
      if (!choice.model && !choice.effort) delete next[page];
      try {
        await mutate(api("/settings", { method: "PUT", body: { "page.models": next } }), {
          optimisticData: (current) => ({ ...current!, "page.models": next }),
          populateCache: true,
          revalidate: false,
          rollbackOnError: true,
        });
      } catch (error) {
        toast({ message: `Not saved. ${errorMessage(error)}`, tone: "error" });
      }
    },
    [data, mutate, toast],
  );
  return { models, save };
}
