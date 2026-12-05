import type { ReactNode } from "react";
import { Eye } from "./Eye";

/** Before you are in: the mark looks at you, and asks for one thing. */
export function Door({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main className="grid min-h-dvh place-items-center px-5 py-10">
      <div className="w-full max-w-sm text-center">
        <div className="float mx-auto grid size-44 place-items-center rounded-full">
          <Eye className="size-32" />
        </div>
        <div className="float rise mt-4 rounded-[2.25rem] p-6 sm:p-7">
          <h1 className="mb-5 text-3xl font-medium tracking-tight text-balance">{title}</h1>
          {children}
        </div>
      </div>
    </main>
  );
}
