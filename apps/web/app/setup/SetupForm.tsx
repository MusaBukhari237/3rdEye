"use client";

import { useActionState, useState } from "react";
import { Spinner } from "@/components/ui";
import { finishSetup } from "./actions";

export function SetupForm({ requireCode }: { requireCode: boolean }) {
  const [provider, setProvider] = useState("");
  const [state, action, pending] = useActionState(finishSetup, {});
  return (
    <form action={action} className="space-y-4">
      <input type="hidden" name="timezone" value={Intl.DateTimeFormat().resolvedOptions().timeZone} suppressHydrationWarning />
      {requireCode && (
        <label className="block space-y-1">
          <span>Setup code from the server log</span>
          <input name="code" className="field" inputMode="numeric" autoComplete="off" required />
        </label>
      )}
      <label className="block space-y-1">
        <span>Your name</span>
        <input name="name" className="field" autoComplete="name" maxLength={100} required />
      </label>
      <label className="block space-y-1">
        <span>Password</span>
        <input name="password" className="field" type="password" autoComplete="new-password" minLength={8} required />
      </label>
      <label className="block space-y-1">
        <span>AI provider (optional)</span>
        <select name="provider" className="field" value={provider} onChange={(event) => setProvider(event.target.value)}>
          <option value="">Set up later</option>
          <option value="openai">OpenAI</option>
          <option value="openrouter">OpenRouter</option>
          <option value="google">Google</option>
          <option value="ollama">Ollama</option>
        </select>
      </label>
      {provider && (
        <label className="block space-y-1">
          <span>{provider === "ollama" ? "Ollama address" : "API key"}</span>
          <input
            name="value" className="field" type={provider === "ollama" ? "url" : "password"}
            placeholder={provider === "ollama" ? "http://localhost:11434" : undefined}
            autoComplete="off" spellCheck={false} required
          />
        </label>
      )}
      <button className="btn btn-primary min-h-13 w-full" disabled={pending}>
        {pending && <Spinner />}
        Finish setup
      </button>
      {state.error && <p className="text-sm text-danger" role="alert">{state.error}</p>}
    </form>
  );
}
