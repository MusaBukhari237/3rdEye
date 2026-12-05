"use client";

import { useActionState } from "react";
import { Spinner } from "@/components/ui";
import { login, type LoginState } from "./actions";

export function LoginForm({ next }: { next: string }) {
  const [state, action, pending] = useActionState<LoginState, FormData>(login, {});
  return (
    <form action={action} className="space-y-3">
      <input type="hidden" name="next" value={next} />
      <input
        className="field min-h-14 rounded-full text-center text-lg"
        type="password"
        name="password"
        placeholder="Password"
        aria-label="Password"
        aria-describedby="login-error"
        autoComplete="current-password"
        autoFocus
        required
      />
      <button type="submit" className="btn btn-primary min-h-14 w-full text-base" disabled={pending}>
        {pending && <Spinner />}
        Come in
      </button>
      <p id="login-error" role="alert" className="text-center text-sm text-danger empty:hidden">
        {pending ? "" : state.error}
      </p>
    </form>
  );
}
