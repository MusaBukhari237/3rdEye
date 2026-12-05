"use client";

import { useSearchParams } from "next/navigation";

import type { InstalledTool, ToolFrame as FrameAddress } from "@thirdeye/contract/tools";
import { useRouter } from "next/navigation";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { renderToStaticMarkup } from "react-dom/server.browser";
import { api, errorMessage } from "@/lib/api";
import { type Visible, useVisible } from "@/lib/chat";
import { useSettings } from "@/lib/hooks";
import { tempId } from "@/lib/id";
import { useLive } from "@/lib/live";
import { brandOf, logoOf } from "@/lib/logo";
import { ownWallpaper, resolveTheme, usePrefs } from "@/lib/prefs";
import { uploadFile } from "@/lib/upload";
import { askAgent } from "../agent/Composer";
import { NavIcon } from "../NavIcon";
import { Sheet } from "../Sheet";
import { useToast } from "../Toast";

const PROTOCOL = "thirdeye-tool/v1";
const SLOW_MS = 15_000;

interface Question {
  title: string;
  body?: string;
  yes?: string;
  answer: (yes: boolean) => void;
}
interface FromTool {
  protocol: string;
  type: "hello" | "connected" | "request" | "visible" | "height" | "key" | "focus";
  channel?: string;
  id?: number;
  method?: string;
  params?: unknown[] | { method: string; params: unknown };
  items?: Visible;
  height?: number;
  key?: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  shiftKey?: boolean;
  altKey?: boolean;
}

const local = (href: unknown) => (typeof href === "string" && /^\/(?![\\/])/.test(href) ? href : null);

/**
 * A tool's page. It runs in a frame without our cookies or address, and can only ask through messages.
 * What it may do is checked on the server; this end does what needs the screen: toasts, questions, files, going places.
 */
export function ToolFrame({ tool, entry, compact = false, title, onSetupDone }: { tool: InstalledTool; entry: string; compact?: boolean; title: string; onSetupDone?: () => void }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const channel = useRef("");
  const router = useRouter();
  const toast = useToast();
  const { data: settings, timezone } = useSettings();
  const prefs = usePrefs();
  const [address, setAddress] = useState("");
  const [state, setState] = useState<"loading" | "ready" | "slow">("loading");
  const [problem, setProblem] = useState("");
  const [question, setQuestion] = useState<Question | null>(null);
  const [visible, setVisible] = useState<Visible>([]);
  const [attempt, setAttempt] = useState(0);
  const path = `/tools/${encodeURIComponent(tool.id)}`;
  useVisible(compact ? "" : `tool:${tool.id}`, tool.manifest.name, visible);

  useEffect(() => {
    let here = true;
    setAddress("");
    setProblem("");
    setState("loading");
    channel.current = "";
    // The address is only good for a while, so every fresh look asks for a new one.
    api<FrameAddress>(`${path}/frame?entry=${encodeURIComponent(entry)}`).then(
      (next) => here && setAddress(`${next.url}${compact ? "?compact=1" : ""}`),
      (error) => here && setProblem(errorMessage(error)),
    );
    const slow = setTimeout(() => here && setState((now) => (now === "loading" ? "slow" : now)), SLOW_MS);
    return () => {
      here = false;
      clearTimeout(slow);
    };
    // A changed tool (update, switched on again) loads afresh.
  }, [path, entry, compact, attempt, tool.manifest.version, tool.enabled]);

  const theme = resolveThemeSafely(prefs.theme);
  const own = theme && ownWallpaper(theme);
  // What 3rdEye's address asks this tool to show, like ?open=<mail> from a to-do. The frame can't see the address itself.
  const params = useSearchParams();
  const search = compact ? "" : params.toString();
  const query = useMemo(() => Object.fromEntries([...new URLSearchParams(search)].filter(([key]) => key !== "setup")), [search]);
  // 3rdEye's title moved under the nav (big app size): the page leaves room for it.
  const [cramped, setCramped] = useState(false);
  useEffect(() => {
    const root = document.documentElement;
    const read = () => setCramped(root.hasAttribute("data-cramped"));
    read();
    const watch = new MutationObserver(read);
    watch.observe(root, { attributes: true, attributeFilter: ["data-cramped"] });
    return () => watch.disconnect();
  }, []);
  const environment = useMemo(
    () => ({
      theme,
      size: prefs.scale,
      wallpaper: own ? "" : `/wall/${prefs[theme]}.webp`,
      language: typeof navigator === "undefined" ? "en" : navigator.language,
      timezone,
      owner: settings?.["owner.name"] ?? "",
      settings: {},
      compact,
      cramped,
      query,
    }),
    [theme, prefs, own, timezone, settings, compact, cramped, query],
  );
  const toolSettings = useRef<Record<string, unknown>>({});

  const post = useCallback((message: object) => {
    // The frame has no address of its own, so "*" is the only target it can be named by. Nothing private is in here.
    frame.current?.contentWindow?.postMessage({ protocol: PROTOCOL, channel: channel.current, ...message }, "*");
  }, []);

  useEffect(() => {
    if (channel.current) post({ type: "environment", environment: { ...environment, settings: toolSettings.current } });
  }, [environment, post]);
  useLive("tool", (event) => event.tool_id === tool.id && channel.current && post({ type: "event", event: event.event, data: event.data }));

  const act = useCallback(
    async (method: string, args: unknown[]): Promise<unknown> => {
      const bridge = (action: string, given = args) => api<{ result: unknown }>(`${path}/rpc`, { method: "POST", body: { method: "$bridge", params: { action, args: given } } }).then((r) => r.result);
      const first = args[0] as Record<string, unknown> | string | undefined;
      switch (method) {
        case "open": {
          const href = local(args[0]);
          if (href) router.push(href);
          else if (typeof args[0] === "string" && /^https?:\/\//.test(args[0])) window.open(args[0], "_blank", "noopener,noreferrer");
          else throw new Error("That address can't be opened.");
          return null;
        }
        case "toast": {
          const undo = args[1] as number | undefined;
          toast({ message: String(args[0]).slice(0, 200), ...(undo === undefined ? {} : { actionLabel: "Undo", onAction: () => post({ type: "undo", id: undo }) }) });
          return null;
        }
        case "confirm": {
          const { title: ask = "Are you sure?", body, yes } = (typeof first === "object" ? first : {}) as { title?: string; body?: string; yes?: string };
          return new Promise<boolean>((resolve) => setQuestion({ title: String(ask).slice(0, 160), body: body && String(body).slice(0, 800), yes: yes && String(yes).slice(0, 40), answer: resolve }));
        }
        case "icon":
          return renderToStaticMarkup(<NavIcon name={String(args[0])} />);
        case "logo":
          // "mail.netflix.com" and "Netflix" are the same to people.
          return logoOf(brandOf(String(args[0]).slice(0, 120)));
        case "files.pick": {
          const options = (typeof first === "object" ? first : {}) as { accept?: string; multiple?: boolean };
          const files = await pickFiles(options.accept, options.multiple);
          return Promise.all(files.map((file) => uploadFile(file)));
        }
        case "files.upload": {
          if (!(args[0] instanceof Blob)) throw new Error("Give a file to upload.");
          return uploadFile(args[0], { name: typeof args[1] === "string" ? args[1] : undefined });
        }
        case "chat.open": {
          const input = (typeof first === "object" ? first : { text: first }) as { text?: string; send?: boolean; here?: boolean };
          if (input.here !== false && !compact) {
            askAgent({ text: String(input.text ?? ""), send: input.send });
            return null;
          }
          return bridge(method);
        }
        default:
          return bridge(method);
      }
    },
    [path, router, toast, post, compact],
  );

  const handlers = useRef({ act, environment, onSetupDone });
  handlers.current = { act, environment, onSetupDone };
  useEffect(() => {
    const receive = async (event: MessageEvent<FromTool>) => {
      const message = event.data;
      if (event.source !== frame.current?.contentWindow || message?.protocol !== PROTOCOL) return;
      if (message.type === "hello") {
        channel.current ||= tempId();
        toolSettings.current = await api<Record<string, unknown>>(`${path}/settings`).catch(() => ({}));
        post({ type: "init", environment: { ...handlers.current.environment, settings: toolSettings.current } });
        return;
      }
      if (!channel.current || message.channel !== channel.current) return;
      if (message.type === "connected") setState("ready");
      if (message.type === "visible" && Array.isArray(message.items)) {
        setVisible(message.items.slice(0, 40).map((item) => ({ kind: "item" as const, id: String(item.id).slice(0, 128), title: String(item.title).slice(0, 160) })));
      }
      if (message.type === "focus") document.dispatchEvent(new PointerEvent("pointerdown"));
      if (message.type === "key") {
        // Our shortcuts work while the tool has the focus.
        const { key = "", ctrlKey, metaKey, shiftKey, altKey } = message;
        document.body.dispatchEvent(new KeyboardEvent("keydown", { key: key.length === 1 && shiftKey ? key.toUpperCase() : key, ctrlKey, metaKey, shiftKey, altKey, bubbles: true, cancelable: true }));
      }
      if (message.type === "request" && typeof message.id === "number" && typeof message.method === "string") {
        const { id, method } = message;
        try {
          const result =
            method === "call"
              ? (await api<{ result: unknown }>(`${path}/rpc`, { method: "POST", body: message.params })).result
              : await handlers.current.act(method, Array.isArray(message.params) ? message.params : []);
          post({ type: "reply", id, result });
          if (method === "setupDone") handlers.current.onSetupDone?.();
        } catch (error) {
          post({ type: "reply", id, error: errorMessage(error) });
        }
      }
    };
    window.addEventListener("message", receive);
    return () => window.removeEventListener("message", receive);
  }, [path, post]);

  return (
    <>
      {address && !problem && (
        <iframe
          key={address}
          ref={frame}
          src={address}
          title={title}
          // No allow-same-origin: the tool never sees our cookies, storage or address.
          sandbox="allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox allow-downloads"
          allow="clipboard-write"
          className={`tool-frame ${state === "loading" ? "opacity-0" : ""}`}
        />
      )}
      {!problem && state === "loading" && !compact && (
        // Shaped like a tool page, so it looks ready before it is.
        <div className="tool-skeleton" role="status" aria-label={`Opening ${tool.manifest.name}`}>
          <div className="tool-skeleton-bar"><span /><span /><span /></div>
          <div className="tool-skeleton-hero" style={{ background: `linear-gradient(135deg, ${tool.manifest.tint}55, ${tool.manifest.tint}22)` }} />
          <div className="tool-skeleton-cols"><span /><span /><span /><span /></div>
        </div>
      )}
      {(problem || state === "slow" || (state === "loading" && compact)) && (
        <div className="absolute inset-0 grid place-items-center p-6 text-center" role={problem ? "alert" : "status"}>
          {problem || state === "slow" ? (
            <Trouble compact={compact} text={problem || `${tool.manifest.name} takes longer than usual.`} onRetry={() => setAttempt((n) => n + 1)} />
          ) : (
            <span className="tool-loading">
              <NavIcon name={tool.manifest.icon} width={compact ? 22 : 34} height={compact ? 22 : 34} />
            </span>
          )}
        </div>
      )}
      {question && (
        <Sheet
          label={question.title}
          width="26rem"
          onClose={() => {
            question.answer(false);
            setQuestion(null);
          }}
        >
          {question.body && <p className="mb-5 text-muted">{question.body}</p>}
          <p className="mb-4 text-sm text-muted">{tool.manifest.name} asks.</p>
          <div className="flex justify-end gap-2">
            <button type="button" className="btn" onClick={() => (question.answer(false), setQuestion(null))}>
              No
            </button>
            <button type="button" className="btn btn-primary" data-autofocus onClick={() => (question.answer(true), setQuestion(null))}>
              {question.yes ?? "Yes"}
            </button>
          </div>
        </Sheet>
      )}
    </>
  );
}

const resolveThemeSafely = (theme: Parameters<typeof resolveTheme>[0]) => (typeof window === "undefined" ? "dark" : resolveTheme(theme));

function Trouble({ text, compact, onRetry }: { text: string; compact: boolean; onRetry: () => void }): ReactNode {
  return (
    <div className={compact ? "" : "float rounded-[2rem] px-8 py-6"}>
      <p className="mb-3 text-balance">{text}</p>
      <button type="button" className="btn" onClick={onRetry}>
        Try again
      </button>
    </div>
  );
}

function pickFiles(accept = "", multiple = false): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = accept;
    input.multiple = multiple;
    input.onchange = () => resolve([...(input.files ?? [])]);
    input.oncancel = () => resolve([]);
    input.click();
  });
}
