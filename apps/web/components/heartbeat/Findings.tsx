"use client";

import type { HeartbeatFinding, HeartbeatPart } from "@thirdeye/contract/live";
import type { Todo } from "@thirdeye/contract";
import { type CSSProperties } from "react";
import { useSWRConfig } from "swr";
import { api, errorMessage } from "@/lib/api";
import { guessArt, thumbOf } from "@/lib/cover";
import { useParts } from "@/lib/heartbeat";
import { useTodos } from "@/lib/hooks";
import { CloseIcon } from "../icons";
import { NavIcon } from "../NavIcon";
import { Thumb, tintOf, tintStyle } from "../Thumb";
import { useToast } from "../Toast";

const BRAIN: HeartbeatPart = { id: "brain", label: "3rdEye", detail: "", icon: "chat" };

export function usePart() {
  const { data } = useParts();
  return (id: string): HeartbeatPart =>
    data?.find((part) => part.id === id) ?? (id === "brain" ? BRAIN : { id, label: id.replace(/^tool:/, "").replaceAll("-", " "), detail: "", icon: "pulse" });
}

/** What the heartbeat found, each as a picture with a few words. */
export function Findings({ findings, onOpenTodo, className = "" }: { findings: HeartbeatFinding[]; onOpenTodo: (id: string) => void; className?: string }) {
  const part = usePart();
  const todos = useTodos();
  const toast = useToast();
  const { mutate } = useSWRConfig();

  const act = async (work: () => Promise<unknown>, problem: string) => {
    try {
      await work();
    } catch (error) {
      toast({ message: `${problem} ${errorMessage(error)}`, tone: "error" });
    } finally {
      void mutate((key) => typeof key === "string" && /^\/(heartbeat|todos|today)/.test(key));
    }
  };
  const path = (finding: HeartbeatFinding) => `/heartbeat/findings/${encodeURIComponent(finding.id)}`;
  const setState = (finding: HeartbeatFinding, state: HeartbeatFinding["state"]) =>
    act(() => api(path(finding), { method: "PATCH", body: { state } }), "Not changed.");

  return (
    <ul className={`space-y-2 ${className}`}>
      {findings.map((finding) => {
        const source = part(finding.source);
        const todo = finding.todo_id ? todos.data?.find((t) => t.id === finding.todo_id) : undefined;
        const thumb = finding.thumb ?? (todo ? thumbOf(todo) : { kind: "art" as const, name: guessArt(`${finding.title} ${finding.detail}`) ?? "idea" });
        return (
          <li key={finding.id} className="finding tile" data-state={finding.state}>
            <span className="finding-pic" style={tintStyle(tintOf(thumb))}>
              <Thumb thumb={thumb} />
              <span className="finding-source" title={source.label}>
                <NavIcon name={source.icon} width={13} height={13} />
              </span>
            </span>
            <div className="min-w-0 flex-1 py-0.5">
              <p className="leading-snug font-medium">{finding.title}</p>
              <p className="mt-0.5 line-clamp-3 text-sm leading-snug text-muted">{finding.detail}</p>
              <div className="mt-1 -ml-3 flex flex-wrap">
                {todo ? (
                  <button type="button" className="btn btn-quiet min-h-10 px-3 text-accent!" onClick={() => onOpenTodo(todo.id)}>
                    Open to-do
                  </button>
                ) : (
                  <button
                    type="button"
                    className="btn btn-quiet min-h-10 px-3 text-accent!"
                    onClick={() =>
                      void act(async () => {
                        const made = await api<Todo>(`${path(finding)}/todo`, { method: "POST" });
                        toast({ message: "Added to your to-dos.", actionLabel: "Open", onAction: () => onOpenTodo(made.id) });
                      }, "No to-do added.")
                    }
                  >
                    Make a to-do
                  </button>
                )}
                {finding.url && (
                  <a href={finding.url} {...(finding.url.startsWith("/") ? {} : { target: "_blank", rel: "noopener noreferrer" })} className="btn btn-quiet min-h-10 px-3 text-accent!">
                    Show me
                  </a>
                )}
              </div>
            </div>
            {finding.state === "new" && (
              <button
                type="button"
                className="icon-btn -mt-1 -mr-1 size-9"
                aria-label={`Clear “${finding.title}”`}
                title="Clear"
                onClick={() => {
                  void setState(finding, "dismissed");
                  toast({ message: "Cleared.", actionLabel: "Undo", onAction: () => void setState(finding, "new") });
                }}
              >
                <CloseIcon width={15} height={15} />
              </button>
            )}
          </li>
        );
      })}
    </ul>
  );
}
