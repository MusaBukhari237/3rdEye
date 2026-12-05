"use client";

import { useEffect, useState } from "react";
import { CheckIcon } from "@/components/icons";
import { Segmented } from "@/components/ui";
import { errorMessage } from "@/lib/api";
import { ownWallpaper, resolveTheme, SCALE, setOwnWallpaper, setPrefs, usePrefs, WALLPAPERS } from "@/lib/prefs";
import { uploadFile } from "@/lib/upload";

export function Appearance() {
  const prefs = usePrefs();
  const [tone, setTone] = useState<"dark" | "light">("dark");
  const [scale, setScale] = useState<number | null>(null);
  const [wall, setWall] = useState("");
  const [progress, setProgress] = useState<number | null>(null);
  const [problem, setProblem] = useState("");
  const current = scale ?? prefs.scale;
  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: light)");
    const apply = () => {
      const resolved = resolveTheme(prefs.theme);
      setTone(resolved);
      setWall(ownWallpaper(resolved));
    };
    apply();
    media.addEventListener("change", apply);
    return () => media.removeEventListener("change", apply);
  }, [prefs]);
  function commit() {
    if (scale !== null) setPrefs({ scale });
    setScale(null);
  }
  return <div className="space-y-5">
    <Segmented label="Theme" value={prefs.theme} options={[{ value: "light", label: "Light" }, { value: "dark", label: "Dark" }, { value: "system", label: "System" }]} onChange={(theme) => setPrefs({ theme })} />
    <div>
      <label className="label flex justify-between" htmlFor="ui-size">App size <output>{current}%</output></label>
      <div className="flex gap-3">
        <input id="ui-size" type="range" min={SCALE.min} max={SCALE.max} step={SCALE.step} value={current} className="min-h-11 min-w-0 flex-1 accent-accent" onChange={(event) => setScale(Number(event.target.value))} onPointerUp={commit} onKeyUp={commit} onBlur={commit} />
        <button type="button" className="btn" disabled={current === 100} onClick={() => { setScale(null); setPrefs({ scale: 100 }); }}>Reset</button>
      </div>
    </div>
    <fieldset className="space-y-2">
      <legend className="label">Wallpaper</legend>
      <div className="settings-wallpapers">
        {WALLPAPERS.filter((item) => item.tone === tone).map((item) => <button key={item.id} type="button" className="tile settings-wall" aria-pressed={!wall && prefs[tone] === item.id} onClick={() => {
          setOwnWallpaper(tone, "");
          setPrefs({ [tone]: item.id });
        }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={"/wall/thumb/" + item.id + ".webp"} alt="" />
          <span>{item.name}{!wall && prefs[tone] === item.id && <CheckIcon width={16} height={16} />}</span>
        </button>)}
        {wall && <div className="tile settings-wall" aria-label="Uploaded wallpaper">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={"/api/proxy/files/" + wall} alt="" /><span>Your picture <CheckIcon width={16} height={16} /></span>
        </div>}
      </div>
      <label className="btn cursor-pointer focus-within:outline-2">
        {progress === null ? "Upload a picture" : "Uploading " + Math.round(progress * 100) + "%"}
        <input type="file" className="sr-only" aria-label="Upload a wallpaper picture" accept="image/png,image/jpeg,image/webp,image/avif" disabled={progress !== null} onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (!file) return;
          setProgress(0);
          setProblem("");
          void uploadFile(file, { onProgress: setProgress }).then((saved) => {
            setOwnWallpaper(tone, saved.id);
            setWall(saved.id);
          }).catch((cause: unknown) => setProblem(errorMessage(cause))).finally(() => setProgress(null));
        }} />
      </label>
      {problem && <p className="text-danger" role="alert">{problem}</p>}
    </fieldset>
  </div>;
}

