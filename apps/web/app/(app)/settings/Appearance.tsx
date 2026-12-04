"use client";

import { useState } from "react";
import { CheckIcon } from "@/components/icons";
import { Segmented } from "@/components/ui";
import { SCALE, setPrefs, usePrefs, WALLPAPERS } from "@/lib/prefs";

export function Appearance() {
  const prefs = usePrefs();
  const [draft, setDraft] = useState<number | null>(null);
  const scale = draft ?? prefs.scale;

  // Applied on release: resizing under the pointer would move the slider away from it.
  const commit = () => {
    if (draft !== null) setPrefs({ scale: draft });
    setDraft(null);
  };

  const row = (tone: "dark" | "light", label: string) => (
    <fieldset>
      <legend className="label">{label}</legend>
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        {WALLPAPERS.filter((w) => w.tone === tone).map((wall) => {
          const on = prefs[tone] === wall.id;
          return (
            <button
              key={wall.id}
              type="button"
              aria-pressed={on}
              // Picking a wallpaper also shows it, unless the system decides the theme.
              onClick={() => setPrefs({ [tone]: wall.id, ...(prefs.theme === "system" ? {} : { theme: tone }) })}
              className={`overflow-hidden rounded-2xl border-2 text-left ${on ? "border-accent" : "border-transparent"}`}
            >
              <span className="relative block">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={`/wall/thumb/${wall.id}.webp`} alt="" className="aspect-video w-full object-cover" />
                {on && (
                  <span className="absolute top-2 right-2 grid size-6 place-items-center rounded-full bg-lime text-black">
                    <CheckIcon width={14} height={14} strokeWidth={3.2} />
                  </span>
                )}
              </span>
              <span className="block bg-surface-2 px-3 py-2 text-sm">{wall.name}</span>
            </button>
          );
        })}
      </div>
    </fieldset>
  );

  return (
    <div className="space-y-5">
      <Segmented
        label="Theme"
        value={prefs.theme}
        options={[
          { value: "dark", label: "Dark" },
          { value: "light", label: "Light" },
          { value: "system", label: "Like my device" },
        ]}
        onChange={(theme) => setPrefs({ theme })}
      />
      {row("dark", "Background in dark")}
      {row("light", "Background in light")}
      <div>
        <div className="flex items-center justify-between">
          <label className="label" htmlFor="ui-size">
            Size of everything
          </label>
          <output htmlFor="ui-size" className="num mb-1.5 font-medium">
            {scale}%
          </output>
        </div>
        <div className="flex items-center gap-3">
          <span aria-hidden="true" className="text-sm">
            A
          </span>
          <input
            id="ui-size"
            type="range"
            min={SCALE.min}
            max={SCALE.max}
            step={SCALE.step}
            value={scale}
            onChange={(event) => setDraft(Number(event.target.value))}
            onPointerUp={commit}
            onKeyUp={commit}
            onBlur={commit}
            className="h-11 min-w-0 flex-1 accent-accent"
          />
          <span aria-hidden="true" className="text-2xl">
            A
          </span>
          <button type="button" className="btn px-4" disabled={scale === 100} onClick={() => setPrefs({ scale: 100 })}>
            Reset
          </button>
        </div>
      </div>
      <p className="text-sm text-muted">Saved on this device only, so your phone and PC can look different.</p>
    </div>
  );
}
