"use client";

import { useActionState, useState } from "react";
import { Spinner } from "@/components/ui";
import { finishSetup } from "./actions";

/** Only what keeps others out. Everything else is asked inside. */
export function SetupForm({ requireCode }: { requireCode: boolean }) {
  const [shown, setShown] = useState(false);
  const [state, action, pending] = useActionState(finishSetup, {});
  return (
    <form action={action} className="space-y-3">
      <input type="hidden" name="timezone" value={Intl.DateTimeFormat().resolvedOptions().timeZone} suppressHydrationWarning />
      {requireCode && (
        <label className="block">
          <span className="mb-1.5 block text-sm text-muted">The code your server printed when it started</span>
          <input name="code" className="field min-h-14 rounded-full text-center text-lg tracking-widest" inputMode="numeric" autoComplete="off" autoFocus required />
        </label>
      )}
      <label className="relative block">
        <span className="sr-only">Password</span>
        <input name="password" className="field min-h-14 rounded-full px-16 text-center text-lg" type={shown ? "text" : "password"} placeholder="At least 8 characters" autoComplete="new-password" minLength={8} autoFocus={!requireCode} required />
        <button type="button" className="absolute inset-y-0 right-5 text-sm text-muted hover:text-fg" onClick={() => setShown(!shown)}>
          {shown ? "Hide" : "Show"}
        </button>
      </label>
      <button className="btn btn-primary min-h-14 w-full text-base" disabled={pending}>
        {pending && <Spinner />}
        Open 3rdEye
      </button>
      {state.error && (
        <p className="text-sm text-danger" role="alert">
          {state.error}
        </p>
      )}
    </form>
  );
}
