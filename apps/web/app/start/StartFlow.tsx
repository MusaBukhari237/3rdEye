"use client";

import type { Onboarding } from "@thirdeye/contract/live";
import { useRouter } from "next/navigation";
import { type ComponentType, useCallback, useEffect, useState } from "react";
import { BackIcon, MoonIcon, SunIcon } from "@/components/icons";
import { Eye } from "@/components/Eye";
import { Build } from "@/components/start/Build";
import { Memory } from "@/components/start/Memory";
import { Ai, Pictures, Routines, type StepProps, Tools, Welcome } from "@/components/start/Steps";
import { api } from "@/lib/api";
import { useSettings } from "@/lib/hooks";
import { LiveRefresh } from "@/lib/live";
import { resolveTheme, setPrefs, usePrefs } from "@/lib/prefs";

type Step = Onboarding["step"];
/** `forward`: for steps without a button of their own that moves on. */
const STEPS: { id: Step; name: string; View: ComponentType<StepProps>; forward?: "Next" | "Skip" }[] = [
  { id: "welcome", name: "Hello", View: Welcome },
  { id: "ai", name: "Your AI", View: Ai, forward: "Next" },
  { id: "pictures", name: "Pictures", View: Pictures, forward: "Skip" },
  { id: "memory", name: "Memory", View: Memory, forward: "Skip" },
  { id: "routines", name: "Routines", View: Routines },
  { id: "tools", name: "Tools", View: Tools },
];

/** First run. Every step saves as it goes, so closing the window and coming back carries on where it was. */
export function StartFlow() {
  const { data: settings } = useSettings();
  const router = useRouter();
  const prefs = usePrefs();
  const [step, setStep] = useState<Step | null>(null);
  const saved = settings?.onboarding.step;

  // Left while it was being built: everything was chosen already, so it is done.
  useEffect(() => {
    if (saved && !step) setStep(saved);
  }, [saved, step]);

  const go = useCallback((to: Step) => {
    setStep(to);
    window.scrollTo(0, 0);
    void api("/onboarding", { method: "PATCH", body: { step: to } }).catch(() => {}); // only the place to come back to
  }, []);

  const finish = useCallback(async () => {
    await api("/onboarding", { method: "PATCH", body: { done: true } }).catch(() => {});
    router.replace("/");
  }, [router]);

  if (!step) {
    return (
      <main className="grid h-dvh place-items-center">
        <Eye className="size-24" />
      </main>
    );
  }
  if (step === "build") return <Build onDone={() => void finish()} />;


  const at = STEPS.findIndex((item) => item.id === step);
  const { View, forward } = STEPS[at]!;
  const next = () => go(STEPS[at + 1]?.id ?? "build");
  return (
    <div className="flex min-h-dvh flex-col">
      <LiveRefresh />
      <header className="flex items-center justify-between p-4 md:p-6">
        <div className="float flex items-center gap-2 rounded-full py-1.5 pr-5 pl-2">
          <Eye className="size-9" />
          <span className="text-lg font-medium">3rdEye</span>
        </div>
        <button
          type="button"
          className="float icon-btn"
          aria-label="Switch between dark and light"
          onClick={() => setPrefs({ theme: resolveTheme(prefs.theme) === "dark" ? "light" : "dark" })}
        >
          <SunIcon width={20} height={20} className="hidden dark:block" />
          <MoonIcon width={20} height={20} className="dark:hidden" />
        </button>
      </header>

      <main key={step} className="start-stage">
        <View next={next} />
      </main>

      <footer className="sticky bottom-0 z-20 flex items-center justify-between gap-3 p-4 md:p-6">
        <div className="w-28">
          {at > 0 && (
            <button type="button" className="float btn min-h-12" onClick={() => go(STEPS[at - 1]!.id)}>
              <BackIcon width={18} height={18} /> Back
            </button>
          )}
        </div>
        <ol className="float flex items-center gap-1 rounded-full p-2" aria-label="Steps">
          {STEPS.map((item, i) => (
            <li key={item.id}>
              <button
                type="button"
                className="start-dot"
                aria-label={item.name}
                title={item.name}
                aria-current={i === at ? "step" : undefined}
                data-done={i < at ? "" : undefined}
                disabled={i > at}
                onClick={() => go(item.id)}
              />
            </li>
          ))}
        </ol>
        <div className="flex w-28 justify-end">
          {forward && (
            <button type="button" className={`btn min-h-12 px-7 ${forward === "Next" ? "btn-primary" : "float"}`} onClick={next}>
              {forward}
            </button>
          )}
        </div>
      </footer>
    </div>
  );
}
