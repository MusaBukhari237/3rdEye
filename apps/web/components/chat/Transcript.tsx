"use client";

import type { ChatMessage, ChatPart, FileRef } from "@thirdeye/contract/chat";
import hljs from "highlight.js/lib/core";
import bash from "highlight.js/lib/languages/bash";
import css from "highlight.js/lib/languages/css";
import javascript from "highlight.js/lib/languages/javascript";
import json from "highlight.js/lib/languages/json";
import python from "highlight.js/lib/languages/python";
import sql from "highlight.js/lib/languages/sql";
import typescript from "highlight.js/lib/languages/typescript";
import xml from "highlight.js/lib/languages/xml";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Children, isValidElement, memo, type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkBreaks from "remark-breaks";
import remarkGfm from "remark-gfm";
import { Change } from "@/components/agent/changes";
import { CheckIcon, ClipIcon, PencilIcon, RepeatIcon, SendIcon, ShieldIcon, SparkIcon } from "@/components/icons";
import { linkNotes } from "@/components/Markdown";
import { useToast } from "@/components/Toast";
import { Spinner } from "@/components/ui";
import { fileAddress, messageInput, workSummary } from "@/lib/chat";

for (const [name, language] of Object.entries({ bash, css, javascript, json, python, sql, typescript, xml })) {
  hljs.registerLanguage(name, language);
}

function CopyButton({ text, code }: { text: string; code?: boolean }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const toast = useToast();
  useEffect(() => () => clearTimeout(timer.current), []);
  return (
    <button type="button" className={code ? "btn btn-quiet" : "icon-btn"} title="Copy" aria-label={code ? "Copy code" : "Copy message"} onClick={async () => {
      try {
        if (!navigator.clipboard) throw new Error("Clipboard unavailable");
        await navigator.clipboard.writeText(text);
        setCopied(true);
        clearTimeout(timer.current);
        timer.current = setTimeout(() => setCopied(false), 1500);
      } catch {
        toast({ message: "Couldn’t copy. Select the text to copy it.", tone: "error" });
      }
    }}>
      {copied ? <CheckIcon width={16} height={16} /> : code ? "Copy" :
        <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
          <rect x="8" y="8" width="12" height="12" rx="2" /><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2" />
        </svg>}
    </button>
  );
}

function CodeBlock({ children }: { children?: ReactNode }) {
  const child = Children.toArray(children)[0];
  const props = isValidElement<{ className?: string; children?: ReactNode }>(child) ? child.props : undefined;
  const language = props?.className?.match(/\blanguage-([\w+-]+)/)?.[1] ?? "";
  const code = typeof props?.children === "string" ? props.children.replace(/\n$/, "") : "";
  const highlighted = code.length <= 24_000 && !!language && hljs.getLanguage(language)
    ? hljs.highlight(code, { language, ignoreIllegals: true }).value
    : null;

  return (
    <div className="chat-code">
      <div><span>{language || "Code"}</span><CopyButton code text={code} /></div>
      <pre>{highlighted === null ? <code>{code}</code> : <code dangerouslySetInnerHTML={{ __html: highlighted }} />}</pre>
    </div>
  );
}

const markdown: Components = {
  pre: CodeBlock,
  a: ({ href, children }) => href?.startsWith("/") && !href.startsWith("//")
    ? <Link href={href}>{children}</Link>
    : <a href={href} target="_blank" rel="noopener noreferrer">{children}</a>,
  // Remote images are links so text from outside cannot make the browser contact another site.
  img: ({ src, alt }) => typeof src === "string" && src
    ? <a href={src} target="_blank" rel="noopener noreferrer">{alt || "Open image"}</a>
    : null,
};

export function FilePart({ file }: { file: FileRef }) {
  const href = fileAddress(file);
  return (
    <a className="tile chat-file" href={href} target="_blank" rel="noopener noreferrer">
      {/^(image\/(?:png|jpeg|gif|webp|avif))$/i.test(file.mime) ? <img alt={file.name} src={href} loading="lazy" /> : <ClipIcon width={17} height={17} />}
      <span>{file.name}</span>
    </a>
  );
}

function ToolStep({ part }: { part: Extract<ChatPart, { type: "tool" }> }) {
  return (
    <details className="chat-work-step">
      <summary><span className="chat-step-dot" data-status={part.status} /><span>{part.title}</span><small>{part.status === "running" ? "Working" : part.status === "failed" ? "Failed" : ""}</small></summary>
      {part.input && <><p>Input</p><pre>{part.input}</pre></>}
      {part.output && <><p>Output</p><pre>{part.output}</pre></>}
      {part.diffs.map((diff, index) => (
        <details key={diff.path + index} className="chat-diff">
          <summary>{diff.path}</summary>
          <div><p>Before</p><pre>{diff.before || "Empty"}</pre></div>
          <div><p>After</p><pre>{diff.after || "Empty"}</pre></div>
        </details>
      ))}
      {!part.input && !part.output && !part.diffs.length && <p>No details for this step.</p>}
    </details>
  );
}

function Permission({ part, onPermission }: {
  part: Extract<ChatPart, { type: "permission" }>;
  onPermission: (part: string, option: string) => Promise<boolean>;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const answer = part.answer ?? picked;
  return (
    <section className="chat-permission" data-answered={answer ? "" : undefined} aria-label="Asks you first">
      <span className="chat-permission-mark" aria-hidden="true">
        <ShieldIcon width={22} height={22} />
      </span>
      <h3>{part.title}</h3>
      {part.detail && !answer && <p>{part.detail}</p>}
      {answer ? (
        <p>{answer === "gone" ? "Nobody answered in time" : part.options.find((option) => option.id === answer)?.label || "Answered"}</p>
      ) : (
        <div className="chat-card-actions">
          {part.options.map((option) => (
            <button type="button" key={option.id} className={"btn " + (option.kind === "allow_once" ? "btn-primary" : "")}
              disabled={!!busy} onClick={async () => {
                setBusy(option.id);
                if (await onPermission(part.id, option.id)) setPicked(option.id);
                setBusy(null);
              }}>{busy === option.id ? <Spinner /> : option.label}</button>
          ))}
        </div>
      )}
    </section>
  );
}

type Handlers = {
  onEdit: (message: ChatMessage) => void;
  onRetry: (message: ChatMessage) => void;
  onAnotherModel: (message: ChatMessage) => void;
  onPermission: (part: string, option: string) => Promise<boolean>;
};

const Message = memo(function Message({ message, working, queued, onEdit, onRetry, onAnotherModel, onPermission }: Handlers & {
  message: ChatMessage; working: boolean; queued: boolean;
}) {
  const router = useRouter();
  const user = message.role === "user";
  const work = message.parts.filter((part) => part.type === "tool" || part.type === "change");
  const showWork = work.some((part) => part.type === "tool");
  const firstWork = work[0]?.id;
  const textForCopy = messageInput(message).text;
  return (
    <article className="chat-message" data-role={message.role} id={"message-" + message.id}
      aria-label={user ? "Your message" : "Assistant message"}>
      {!user && <img src="/mark.svg" alt="" className="chat-assistant-mark" />}
      <div className="chat-message-body">
        {message.parts.map((part) => {
          switch (part.type) {
            case "text":
              return user
                ? <p className="chat-user-text" key={part.id}>{part.text}</p>
                : <div className="md" key={part.id}><ReactMarkdown remarkPlugins={[remarkGfm, remarkBreaks]} components={markdown}>{linkNotes(part.text)}</ReactMarkdown></div>;
            case "file":
              return <FilePart file={part.file} key={part.id} />;
            case "thinking":
              return <details className="chat-thinking" key={part.id}><summary>Thinking</summary><p>{part.text}</p></details>;
            case "plan":
              return (
                <section className="tile chat-plan" key={part.id}><h3>Plan</h3>
                  <ol>{part.steps.map((step, index) => (
                    <li key={index} data-status={step.status}>
                      <span aria-label={step.status === "done" ? "Done" : step.status === "doing" ? "In progress" : "To do"}>{step.status === "done" ? <CheckIcon width={14} height={14} /> : index + 1}</span>
                      <span>{step.text}</span>
                    </li>
                  ))}</ol>
                </section>
              );
            case "permission":
              return <Permission key={part.id} part={part} onPermission={onPermission} />;
            case "tool":
            case "change": {
              const activity = part.type === "change" ? part.activity : null;
              const path = activity?.kind === "todo" ? "/todos?id=" : activity?.kind === "memory" ? "/memory?note="
                : activity?.kind === "capture" ? "/capture?id=" : "";
              return (
                <div key={part.id} className="chat-work-entry">
                  {showWork && part.id === firstWork && (
                    <details className="chat-work"><summary>{workSummary(work)}</summary>
                      {work.map((item) => item.type === "tool" ? <ToolStep key={item.id} part={item} /> : null)}
                    </details>
                  )}
                  {activity && <ul className="chat-change"><Change activity={activity}
                    onOpen={path && activity.ref && activity.action !== "delete" ? () => router.push(path + encodeURIComponent(activity.ref)) : undefined} /></ul>}
                </div>
              );
            }
          }
        })}
        {working && !message.parts.length && <p className="chat-reply-status" role="status"><Spinner /> Starting a reply…</p>}
        {queued && <p className="chat-queued">Queued</p>}
        {message.error && (
          <div className="tile chat-turn-error" role="alert">
            <p>{message.error}</p>
            <div className="chat-card-actions">
              <button type="button" className="btn" onClick={() => onRetry(message)}>Try again</button>
              <button type="button" className="btn btn-quiet" onClick={() => onAnotherModel(message)}>Use another model</button>
            </div>
          </div>
        )}
        {!working && !queued && (
          <div className="chat-message-actions">
            {textForCopy && <CopyButton text={textForCopy} />}
            {user && <button type="button" className="icon-btn" title="Edit and resend" aria-label="Edit and resend" onClick={() => onEdit(message)}><PencilIcon width={16} height={16} /></button>}
            {!user && !message.error && <button type="button" className="icon-btn" title="Retry" aria-label="Retry reply" onClick={() => onRetry(message)}><RepeatIcon width={17} height={17} /></button>}
          </div>
        )}
      </div>
    </article>
  );
});

export function Transcript({
  messages, running, waiting, jump, children, ...handlers
}: Handlers & { messages: ChatMessage[]; running: boolean; waiting: boolean; jump?: string | null; children?: ReactNode }) {
  const scroller = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const [atEnd, setAtEnd] = useState(true);
  const jumped = useRef<string | null>(null);

  function reachEnd() {
    if (!scroller.current) return;
    stick.current = true;
    setAtEnd(true);
    scroller.current.scrollTop = scroller.current.scrollHeight;
  }

  useLayoutEffect(() => {
    if (jump && jumped.current !== jump) {
      const message = document.getElementById("message-" + jump);
      if (message && scroller.current?.contains(message)) {
        stick.current = false;
        jumped.current = jump;
        message.scrollIntoView({ block: "center" });
        setAtEnd(false);
        return;
      }
    }
    if (stick.current) reachEnd();
  }, [messages, jump, running]);

  useEffect(() => {
    if (!content.current) return;
    const observer = new ResizeObserver(() => { if (stick.current) reachEnd(); });
    observer.observe(content.current);
    return () => observer.disconnect();
  }, []);

  const lastAssistant = messages.findLastIndex((message) => message.role === "assistant");
  return (
    <div className="chat-transcript">
      <div ref={scroller} className="chat-scroll" aria-label="Conversation" tabIndex={0} onScroll={() => {
        const element = scroller.current;
        if (!element) return;
        const bottom = element.scrollHeight - element.clientHeight - element.scrollTop < 56;
        stick.current = bottom;
        setAtEnd(bottom);
      }}>
        <div ref={content} className="chat-message-list">
          {messages.map((message, index) => (
            <Message key={message.id} message={message} working={running && index === lastAssistant && !message.error}
              queued={running && lastAssistant >= 0 && index > lastAssistant && message.role === "user"} {...handlers} />
          ))}
          {running && !waiting && lastAssistant < 0 && <p className="chat-reply-status" role="status"><Spinner /> Starting a reply…</p>}
          {children}
        </div>
      </div>
      {!atEnd && <button type="button" className="float btn chat-jump" onClick={reachEnd}><SendIcon width={15} height={15} /> Jump to latest</button>}
    </div>
  );
}
