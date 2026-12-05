"use client";

import type { InstalledTool, ToolSetting } from "@thirdeye/contract/tools";
import { useId } from "react";
import useSWR from "swr";
import { api, errorMessage } from "@/lib/api";
import { useToast } from "../Toast";
import { Picker } from "../Picker";
import { Spinner } from "../ui";

type Values = Record<string, string | number | boolean>;

/** The settings a tool declares in tool.json, drawn by us and saved as you go. `main` shows only the few for our own page. */
export function ToolSettingsForm({ tool, main = false }: { tool: InstalledTool; main?: boolean }) {
  const path = `/tools/${encodeURIComponent(tool.id)}/settings`;
  const { data, error, mutate } = useSWR<Values>(path);
  const toast = useToast();
  const base = useId();
  const fields = (tool.manifest.settings ?? []).filter((field) => !main || field.main);
  if (error && !data) return (
    <p className="text-sm text-muted">
      These didn&apos;t load. <button type="button" className="font-medium text-accent" onClick={() => void mutate()}>Try again</button>
    </p>
  );
  if (!data) return <Spinner />;

  const save = async (key: string, value: Values[string]) => {
    if (data[key] === value) return;
    try {
      await mutate(api<Values>(path, { method: "PUT", body: { [key]: value } }), { optimisticData: { ...data, [key]: value }, populateCache: true, revalidate: false, rollbackOnError: true });
    } catch (error) {
      toast({ message: `Not saved. ${errorMessage(error)}`, tone: "error" });
    }
  };

  const control = (field: ToolSetting, id: string) => {
    const value = data[field.key] ?? field.default ?? "";
    if (field.type === "toggle") return <input id={id} type="checkbox" className="switch" checked={value === true} onChange={(event) => void save(field.key, event.target.checked)} />;
    if (field.type === "choice") {
      return <Picker label={field.label} value={String(value)} options={(field.options ?? []).map((option) => ({ value: String(option.value), label: option.label }))} onChange={(next) => void save(field.key, next)} />;
    }
    return (
      <input
        id={id}
        key={String(value)}
        className="field"
        type={field.type === "secret" ? "password" : field.type}
        autoComplete="off"
        placeholder={field.type === "secret" ? "Saved. Type to change it" : undefined}
        defaultValue={field.type === "secret" ? "" : String(value)}
        onBlur={(event) => event.target.value !== "" && void save(field.key, field.type === "number" ? Number(event.target.value) : event.target.value)}
      />
    );
  };

  return (
    <div>
      {fields.map((field) => {
        const id = `${base}-${field.key}`;
        const wide = !["toggle", "choice"].includes(field.type);
        return (
          <div key={field.key} className={`settings-row ${wide ? "flex-col items-stretch! gap-1.5!" : ""}`}>
            <label htmlFor={id} className="min-w-0">
              <span className="block font-medium">{field.label}</span>
              {field.help && <span className="block text-sm text-muted">{field.help}</span>}
            </label>
            {control(field, id)}
          </div>
        );
      })}
    </div>
  );
}
