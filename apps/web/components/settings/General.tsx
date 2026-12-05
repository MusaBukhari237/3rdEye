"use client";

import type { Settings } from "@thirdeye/contract";
import { useActionState, useEffect, useRef, useState } from "react";
import { hasPassword, updatePassword } from "@/app/(app)/settings/password";
import { logout } from "@/app/login/actions";
import { Picker } from "../Picker";
import { Sheet } from "../Sheet";
import { SettingRow, type SaveSettings, ToggleRow } from "./Controls";
import { HeartbeatDialog } from "./HeartbeatDialog";

const zones = Intl.supportedValuesOf("timeZone");

/** Change the password, or set the first one on a computer that has none. */
export function PasswordForm({ onDone }: { onDone?: () => void }) {
  const [state, action, pending] = useActionState(updatePassword, {});
  const [first, setFirst] = useState(false);
  useEffect(() => { void hasPassword().then((set) => setFirst(!set), () => {}); }, []);
  // Once for each save, even when the parent draws again.
  const done = useRef(onDone);
  done.current = onDone;
  useEffect(() => { if (state.ok) { setFirst(false); done.current?.(); } }, [state]);
  return <form action={action} className="space-y-3">
    {first && <p className="text-sm text-muted">Your phone and other computers ask for it. This computer doesn&apos;t.</p>}
    {!first && <label className="block"><span className="label">Current password</span><input className="field" type="password" name="current" autoComplete="current-password" required /></label>}
    <label className="block"><span className="label">{first ? "Password" : "New password"}</span><input className="field" type="password" name="next" autoComplete="new-password" minLength={8} required /></label>
    <label className="block"><span className="label">Once more</span><input className="field" type="password" name="confirm" autoComplete="new-password" minLength={8} required /></label>
    {state.message && <p role="status" className={state.ok ? "text-done" : "text-danger"}>{state.message}</p>}
    <button className="btn btn-primary" disabled={pending}>{first ? "Set password" : "Change password"}</button>
  </form>;
}

export function You({ settings, timezone, save }: { settings: Settings; timezone: string; save: SaveSettings }) {
  const [set, setSet] = useState(true);
  const [changing, setChanging] = useState(false);
  useEffect(() => { void hasPassword().then(setSet, () => {}); }, []);
  return <div className="space-y-2">
    <SettingRow title="Your name"><input aria-label="Your name" className="field" key={settings["owner.name"]} defaultValue={settings["owner.name"]} maxLength={120} onBlur={(event) => {
      const name = event.target.value.trim();
      if (name !== settings["owner.name"]) void save({ "owner.name": name });
    }} /></SettingRow>
    <SettingRow title="Time zone" detail="Used for due dates, reminders and scheduled checks."><Picker label="Time zone" value={timezone} onChange={(zone) => void save({ timezone: zone })}
      options={(zones.includes(timezone) ? zones : [timezone, ...zones]).map((zone) => ({ value: zone, label: zone.replace(/_/g, " ").replace("/", ", ") }))} /></SettingRow>
    <SettingRow title="Language of dates"><Picker label="Language of dates" value={String(settings["dates.language"] ?? "")} onChange={(language) => void save({ "dates.language": language })} options={[
      { value: "", label: "Like this device" }, { value: "en-GB", label: "English (UK)" }, { value: "en-US", label: "English (US)" }, { value: "ur-PK", label: "Urdu" },
      { value: "ar", label: "Arabic" }, { value: "es", label: "Spanish" }, { value: "fr", label: "French" }, { value: "de", label: "German" },
    ]} /></SettingRow>
    <SettingRow title="Password" detail={set ? "Your phone and other computers ask for it." : "Not set yet. Your phone will ask for one."}>
      <button type="button" className="btn" onClick={() => setChanging(true)}>{set ? "Change" : "Set a password"}</button>
    </SettingRow>
    {changing && (
      <Sheet label={set ? "Change your password" : "Choose a password"} onClose={() => setChanging(false)} width="28rem">
        <PasswordForm onDone={() => { setSet(true); setTimeout(() => setChanging(false), 900); }} />
      </Sheet>
    )}
    <SettingRow title="This device">
      <form action={logout}><button className="btn" type="submit">Log out</button></form>
    </SettingRow>
  </div>;
}

export function HeartbeatSettings({ settings, save }: { settings: Settings; save: SaveSettings }) {
  const [more, setMore] = useState(false);
  const slots = settings["heartbeat.slots"] ?? [];
  return <div className="space-y-2">
    <ToggleRow title="Look around by itself" detail="Every day it checks what you might have missed." checked={settings["heartbeat.enabled"]} onChange={(value) => void save({ "heartbeat.enabled": value })} />
    <SettingRow title="When" detail={slots.length ? slots.map((slot) => slot.time).join(", ") : "No times yet"}><button className="btn" type="button" onClick={() => setMore(true)}>Change times and parts</button></SettingRow>
    {more && <HeartbeatDialog onClose={() => setMore(false)} />}
  </div>;
}

export function Automation({ settings, save }: { settings: Settings; save: SaveSettings }) {
  const rows = [
    ["auto.captures", "Work out what you capture", "Off: what you throw in stays as it is until you ask."],
    ["auto.heartbeat", "Let the heartbeat add and change things", "Off: it only tells you what it found."],
    ["auto.thumbs", "Choose a picture for each to-do", "Off: a simple one that fits the words."],
    ["auto.tools", "Let tools work in the background", "Off: tools only do something while you use them."],
  ] as const;
  return <div className="space-y-2">
    {rows.map(([key, title, detail]) => <ToggleRow key={key} title={title} detail={detail} checked={settings[key] !== false} onChange={(value) => void save({ [key]: value })} />)}
    <SettingRow title="Draw new pictures" detail="When one of its own would help you remember. Uses a little of your AI plan."><Picker label="Draw new pictures" value={settings["auto.images"] ?? "ask"} onChange={(choice) => void save({ "auto.images": choice as Settings["auto.images"] })}
      options={[{ value: "off", label: "Never" }, { value: "ask", label: "Ask me" }, { value: "on", label: "Whenever it helps" }]} /></SettingRow>
  </div>;
}

