"use client";

import type { ReactNode } from "react";
import type { Settings } from "@thirdeye/contract";

export type SaveSettings = (patch: Partial<Settings>) => Promise<boolean>;

export function SettingRow({ title, detail, children }: { title: string; detail?: string; children?: ReactNode }) {
  return <div className="settings-row"><div className="min-w-0"><div className="font-medium">{title}</div>{detail && <p className="text-sm text-muted wrap-anywhere">{detail}</p>}</div><div className="settings-row-control">{children}</div></div>;
}

export function Switch({ checked, label, onChange }: { checked: boolean; label: string; onChange: (value: boolean) => void }) {
  return <button type="button" role="switch" aria-checked={checked} aria-label={label} className="settings-switch" onClick={() => onChange(!checked)}><span /></button>;
}

export function ToggleRow({ title, detail, checked, onChange }: { title: string; detail?: string; checked: boolean; onChange: (value: boolean) => void }) {
  return <SettingRow title={title} detail={detail}><Switch checked={checked} label={title} onChange={onChange} /></SettingRow>;
}

