"use client";

import type { Settings } from "@thirdeye/contract";
import { useEffect, useState } from "react";
import { BellIcon, BrainIcon, ChatIcon, FolderIcon, GridIcon, HeartIcon, ImageIcon, KeysIcon, PhoneIcon, RepeatIcon, SearchIcon, SparkIcon, StoreIcon, UserIcon } from "@/components/icons";
import { Apps } from "@/components/settings/Apps";
import { Accounts } from "@/components/settings/Accounts";
import { Automation, HeartbeatSettings, You } from "@/components/settings/General";
import { DataSettings, OtherApps, PhoneSettings } from "@/components/settings/Connections";
import { Models } from "@/components/settings/Models";
import { Notifications } from "@/components/settings/Notifications";
import { Shortcuts } from "@/components/settings/Shortcuts";
import { ToolsSettings } from "@/components/settings/ToolsSettings";
import { useToast } from "@/components/Toast";
import { Appearance } from "./Appearance";
import { LoadError, Loading, Page } from "@/components/ui";
import { api, errorMessage } from "@/lib/api";
import { useSettings } from "@/lib/hooks";
import { useCommand } from "@/lib/shortcuts";

const SECTIONS = [
  ["you", "You", "name time zone password language dates log out"],
  ["ai", "AI accounts", "add account connect install sign in Claude Codex Antigravity Gemini Grok OpenAI OpenRouter OpenCode Ollama key"],
  ["models", "Models", "chat background work quick reading pictures listening watching video making pictures backup"],
  ["apps", "Apps", "connect composio accounts gmail slack notion github mcp server integrations services"],
  ["look", "Look", "light dark system theme wallpaper app size upload"],
  ["heartbeat", "Heartbeat", "check times schedule parts"],
  ["automation", "What runs by itself", "automatic captures heartbeat thumbnails pictures tools"],
  ["notifications", "Notifications", "push desktop browser permission quiet hours test"],
  ["tools", "Tools", "add tools app store"],
  ["shortcuts", "Shortcuts", "keyboard keys commands"],
  ["connect", "3rdEye elsewhere", "use 3rdeye from other ai apps connect mcp secret address commands"],
  ["phone", "Phone", "remote private link qr install"],
  ["data", "Your data", "export download backup start over reset location vault"],
] as const;
const ICONS = {
  you: UserIcon, ai: SparkIcon, models: BrainIcon, apps: GridIcon, look: ImageIcon, heartbeat: HeartIcon, automation: RepeatIcon, notifications: BellIcon,
  tools: StoreIcon, shortcuts: KeysIcon, connect: ChatIcon, phone: PhoneIcon, data: FolderIcon,
} as const;
type Section = (typeof SECTIONS)[number][0];

function sectionFromHash(): Section {
  const hash = location.hash.slice(1);
  const alias = { accounts: "ai", appearance: "look", remote: "phone", export: "data" }[hash];
  return SECTIONS.find(([id]) => id === (alias ?? hash))?.[0] ?? "you";
}

function NavGlyph({ id }: { id: Section }) {
  const Icon = ICONS[id];
  return <Icon width={19} height={19} />;
}

export function SettingsView() {
  const { data, error, mutate, timezone } = useSettings();
  const [section, setSection] = useState<Section>("you");
  const [search, setSearch] = useState("");
  const toast = useToast();
  useEffect(() => {
    const fromHash = () => { setSection(sectionFromHash()); setSearch(""); };
    fromHash();
    window.addEventListener("hashchange", fromHash);
    return () => window.removeEventListener("hashchange", fromHash);
  }, []);
  useCommand({ id: "settings.search", title: "Search settings", keys: "", run: () => document.getElementById("settings-search")?.focus() });

  async function save(patch: Partial<Settings>) {
    try {
      await mutate(api<Settings>("/settings", { method: "PUT", body: patch }), { revalidate: true });
      return true;
    } catch (cause) {
      toast({ message: "Couldn’t save. " + errorMessage(cause), tone: "error" });
      return false;
    }
  }

  const sections = SECTIONS.filter(([, title, words]) => search.trim().toLowerCase().split(/\s+/).every((word) => (title + " " + words).toLowerCase().includes(word)));
  const current = sections.some(([id]) => id === section) ? section : sections[0]?.[0];
  const title = SECTIONS.find(([id]) => id === current)?.[1];
  const needsSettings = current === "you" || current === "heartbeat" || current === "automation" || current === "notifications" || current === "shortcuts";

  return <Page title="Settings" fill="full">
    <div className="settings-layout">
      <aside className="card settings-sidebar">
        <label className="settings-search"><SearchIcon width={18} height={18} /><input id="settings-search" value={search} placeholder="Search settings" aria-label="Search settings" onChange={(event) => setSearch(event.target.value)} /></label>
        <nav aria-label="Settings sections" className="settings-nav">
          {sections.map(([id, label]) => <a className="settings-nav-link" key={id} href={"#" + id} aria-current={current === id ? "page" : undefined} onClick={() => { setSection(id); setSearch(""); }}><NavGlyph id={id} />{label}</a>)}
        </nav>
      </aside>
      <section aria-label={title} className="card settings-content">
        {title && <h2 className="mb-4 text-2xl font-medium tracking-tight">{title}</h2>}
        {!title && <p className="text-muted">No settings match. Try a different word.</p>}
        {needsSettings && error && <LoadError message={errorMessage(error)} onRetry={() => void mutate()} />}
        {needsSettings && !data && !error && <Loading rows={3} />}
        <div key={current}>
          {current === "you" && data && <You settings={data} timezone={timezone} save={save} />}
          {current === "ai" && <Accounts />}
          {current === "models" && <Models />}
          {current === "apps" && <Apps />}
          {current === "look" && <Appearance />}
          {current === "heartbeat" && data && <HeartbeatSettings settings={data} save={save} />}
          {current === "automation" && data && <Automation settings={data} save={save} />}
          {current === "notifications" && data?.notices && <Notifications notices={data.notices} save={save} />}
          {current === "tools" && <ToolsSettings />}
          {current === "shortcuts" && data && <Shortcuts shortcuts={data.shortcuts ?? {}} save={save} />}
          {current === "connect" && <OtherApps />}
          {current === "phone" && <PhoneSettings />}
          {current === "data" && <DataSettings />}
        </div>
      </section>
    </div>
  </Page>;
}

