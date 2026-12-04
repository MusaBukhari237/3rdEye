"use client";

import type { ProvidersResponse, Settings } from "@thirdeye/contract";
import { type ReactNode, useEffect, useState } from "react";
import useSWR from "swr";
import { logout } from "@/app/login/actions";
import { useToast } from "@/components/Toast";
import { Loading, LoadError, Page, Segmented, Spinner } from "@/components/ui";
import { api, errorMessage } from "@/lib/api";
import { KEYS, useSettings } from "@/lib/hooks";
import { MODEL_ROLES, modelGroups } from "@/lib/providers";
import { Accounts } from "./Accounts";
import { Appearance } from "./Appearance";
import { HeartbeatSettings } from "./HeartbeatSettings";
import { Mail } from "./Mail";
import { Notifications } from "./Notifications";

type Save = (patch: Partial<Settings>) => Promise<boolean>;

const CUSTOM = "__custom__";

function ModelPicker({
  label,
  value,
  groups,
  onSave,
}: {
  label: string;
  value: string;
  groups: ReturnType<typeof modelGroups>;
  onSave: (value: string) => void;
}) {
  const [custom, setCustom] = useState<string | null>(null);
  const id = `model-${label.toLowerCase()}`;
  const listed = groups.some((g) => g.models.some((m) => m.value === value));

  function saveCustom() {
    const next = custom?.trim();
    setCustom(null);
    if (next && next !== value) onSave(next);
  }

  return (
    <div>
      <label htmlFor={id} className="label">
        {label}
      </label>
      <select
        id={id}
        className="field"
        value={custom !== null ? CUSTOM : value}
        onChange={(event) => {
          if (event.target.value === CUSTOM) return setCustom(value);
          setCustom(null);
          onSave(event.target.value);
        }}
      >
        {!value && <option value="">Not set</option>}
        {value && !listed && <option value={value}>{value} (not in list)</option>}
        {groups.map((group) => (
          <optgroup key={group.id} label={group.name}>
            {group.models.map((model) => (
              <option key={model.value} value={model.value}>
                {model.name}
              </option>
            ))}
          </optgroup>
        ))}
        <option value={CUSTOM}>Type a model…</option>
      </select>
      {custom !== null && (
        <form
          className="mt-2 flex gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            saveCustom();
          }}
        >
          <input
            className="field"
            autoFocus
            aria-label={`${label} model id`}
            placeholder="provider/model"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            value={custom}
            onChange={(event) => setCustom(event.target.value)}
          />
          <button type="submit" className="btn btn-primary shrink-0">
            Save
          </button>
        </form>
      )}
    </div>
  );
}

function Cookies({ saved, onSave }: { saved: string; onSave: Save }) {
  const [draft, setDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const value = draft ?? saved;
  return (
    <form
      onSubmit={async (event) => {
        event.preventDefault();
        setSaving(true);
        if (await onSave({ "instagram.cookies": value })) setDraft(null);
        setSaving(false);
      }}
    >
      <p className="mb-2 text-sm text-muted">Paste cookies.txt if Instagram downloads fail.</p>
      <textarea
        className="field h-28 resize-y font-mono text-xs!"
        aria-label="Instagram cookies"
        placeholder="# Netscape HTTP Cookie File"
        autoCapitalize="off"
        autoCorrect="off"
        spellCheck={false}
        wrap="off"
        value={value}
        onChange={(event) => setDraft(event.target.value)}
      />
      <button type="submit" className="btn mt-2 w-full sm:w-auto" disabled={saving || value === saved}>
        {saving && <Spinner />}
        Save
      </button>
    </form>
  );
}

function Panel({ title, id, children }: { title: string; id?: string; children: ReactNode }) {
  return (
    <section id={id} className="card mb-3 break-inside-avoid p-5 @4xl:mb-4 @4xl:p-6">
      <h2 className="mb-4 text-xl font-medium">{title}</h2>
      {children}
    </section>
  );
}

export function SettingsView() {
  const { data, error, mutate, timezone } = useSettings();
  const providers = useSWR<ProvidersResponse>(KEYS.providers);
  const toast = useToast();
  const [zones, setZones] = useState<string[]>([]);

  useEffect(() => {
    setZones(Intl.supportedValuesOf("timeZone"));
  }, []);

  const save: Save = async (patch) => {
    try {
      await mutate(api<Settings>("/settings", { method: "PUT", body: patch }), {
        optimisticData: (current) => ({ ...current, ...patch }) as Settings,
        rollbackOnError: true,
        revalidate: true,
      });
      toast({ message: "Saved" });
      return true;
    } catch (cause) {
      toast({ message: `Not saved. ${errorMessage(cause)}`, tone: "error" });
      return false;
    }
  };

  const groups = modelGroups(providers.data?.providers ?? []);

  // Links such as /settings#heartbeat arrive before the panel exists.
  const ready = !!data;
  useEffect(() => {
    if (ready && window.location.hash) document.getElementById(window.location.hash.slice(1))?.scrollIntoView({ block: "center" });
  }, [ready]);

  return (
    <Page title="Settings">
      {error && <LoadError message={errorMessage(error)} onRetry={() => void mutate()} />}
      {!data && !error && <Loading rows={6} />}

      <div className="@container">
        <div className="mx-auto max-w-[88rem] gap-4 @4xl:columns-2">
          <Panel title="Look">
            <Appearance />
          </Panel>

          {data && (
            <Panel title="Heartbeat" id="heartbeat">
              <HeartbeatSettings settings={data} save={save} />
            </Panel>
          )}

          <Panel title="Email" id="email">
            <Mail />
          </Panel>

          {data && (
            <Panel title="Models">
              <div className="space-y-4">
                {MODEL_ROLES.map((role) => (
                  <ModelPicker
                    key={role.key}
                    label={role.label}
                    value={String(data[role.key] ?? "")}
                    groups={groups}
                    onSave={(value) => void save({ [role.key]: value })}
                  />
                ))}
                {providers.data && groups.length === 0 && <p className="text-sm text-warn">Connect an account to list models.</p>}
                {providers.data?.runtime !== "builtin" && (
                <div>
                  <span className="label">How videos are watched</span>
                  <Segmented
                    label="How videos are watched"
                    value={data["media.route"] ?? "antigravity"}
                    options={[
                      { value: "antigravity", label: "Antigravity" },
                      { value: "gemini_api", label: "Gemini API key" },
                    ]}
                    onChange={(value) => void save({ "media.route": value })}
                  />
                  {data["media.route"] === "gemini_api" && (
                    <label className="mt-3 block">
                      <span className="label">Gemini model</span>
                      <input
                        className="field"
                        defaultValue={String(data["models.media_api"] ?? "gemini-3.5-flash-lite")}
                        onBlur={(e) => {
                          const value = e.target.value.trim();
                          if (value && value !== data["models.media_api"]) void save({ "models.media_api": value });
                        }}
                      />
                    </label>
                  )}
                </div>
                )}
              </div>
            </Panel>
          )}

          {(data || error) && (
            <>
              <Panel title="Accounts">
                <Accounts />
              </Panel>
              <Panel title="Notifications">
                <Notifications />
              </Panel>
            </>
          )}

          {data && (
            <>
              <Panel title="You">
                <label className="mb-4 block">
                  <span className="label">Your name</span>
                  <input
                    className="field"
                    maxLength={60}
                    defaultValue={String(data["owner.name"] ?? "")}
                    onBlur={(event) => {
                      const value = event.target.value.trim();
                      if (value !== String(data["owner.name"] ?? "")) void save({ "owner.name": value });
                    }}
                  />
                </label>
                <span className="label">Time zone</span>
                <select
                  className="field"
                  aria-label="Time zone"
                  value={timezone}
                  onChange={(event) => void save({ timezone: event.target.value })}
                >
                  {(zones.includes(timezone) ? zones : [timezone, ...zones]).map((zone) => (
                    <option key={zone} value={zone}>
                      {zone.replace(/_/g, " ")}
                    </option>
                  ))}
                </select>
              </Panel>
              <Panel title="Instagram cookies">
                <Cookies saved={String(data["instagram.cookies"] ?? "")} onSave={save} />
              </Panel>
            </>
          )}

          <form action={logout} className="break-inside-avoid">
            <button type="submit" className="btn btn-danger card min-h-13 w-full">
              Log out
            </button>
          </form>
        </div>
      </div>
    </Page>
  );
}
