// What the pages of our own tools share, on top of the kit (packages/tool-sdk/kit).
import type { ToolBrowser, Way, WaySignIn } from "@thirdeye/tool-sdk";
import { type ComponentChildren, type JSX, render } from "preact";
import { useCallback, useEffect, useRef, useState } from "preact/hooks";

export * from "./format.ts";
export { Md } from "./md.tsx";

export interface LogoInfo { name: string; color: string; src: string | null }
export const te = (globalThis as unknown as { te: ToolBrowser & { logo(name: string): Promise<LogoInfo> } }).te;

/** Draws a page once 3rdEye has answered. */
export function page(View: () => JSX.Element) {
  const root = document.getElementById("app")!;
  te.ready.then(loadExamples).then(
    () => render(<View />, root),
    (error: Error) => render(<Problem text={error.message} />, root),
  );
}

// ---------- Calling the server part ----------

type Fn = (...args: never[]) => unknown;
/** The server part's methods, typed. While showing examples, `demo` answers here in the page with invented data. */
export function server<M>(demo: Partial<{ [K in keyof M]: M[K] extends (...args: infer A) => infer R ? (...args: A) => R | Promise<R> : never }> = {}) {
  type In<K extends keyof M> = M[K] extends (...args: infer A) => unknown ? A : never;
  type Out<K extends keyof M> = M[K] extends (...args: never[]) => infer R ? Awaited<R> : never;
  return async <K extends keyof M & string>(method: K, ...input: In<K>): Promise<Out<K>> => {
    const pretend = examples ? (demo[method] as Fn | undefined) : undefined;
    return (pretend ? await pretend(input[0] as never) : await te.call(method, input[0])) as Out<K>;
  };
}
const EXAMPLES = "examples";
let examples = false;
/** Looking around with invented examples, before anything is connected. */
export const showingExamples = () => examples;
async function loadExamples() {
  examples = (await te.storage.get(EXAMPLES).catch(() => null)) === true;
}
export async function setExamples(on: boolean) {
  examples = on;
  await te.storage.set(EXAMPLES, on);
}

interface Loaded<T> {
  data: T | undefined;
  error: string;
  load: () => Promise<void>;
  set: (next: T | ((old: T | undefined) => T)) => void;
}
/** Loads something, and again whenever one of the events says it changed. An event that carries the new value is used as it is. */
export function useData<T>(get: () => Promise<T>, deps: unknown[] = [], events: Record<string, true | ((data: never) => T)> = {}): Loaded<T> {
  const [data, set] = useState<T>();
  const [error, setError] = useState("");
  const turn = useRef(0);
  const load = useCallback(async () => {
    const mine = ++turn.current;
    try {
      const next = await get();
      if (mine !== turn.current) return;
      set(() => next);
      setError("");
    } catch (cause) {
      if (mine === turn.current) setError(message(cause));
    }
  }, deps);
  useEffect(() => {
    void load();
    // While examples show, news from the real server would swap them for the real (often empty) state: ask the examples again instead.
    const off = Object.entries(events).map(([name, use]) => te.on(name, (value) => (use === true || examples ? void load() : set(() => use(value as never)))));
    return () => off.forEach((stop) => stop());
  }, [load]);
  return { data, error, load, set: set as Loaded<T>["set"] };
}
export const message = (error: unknown) => (error instanceof Error ? error.message : "Something went wrong.");

/** What 3rdEye's address asks the page to show (te.query), kept up to date. */
export function useQuery(): Record<string, string> {
  const [query, setQuery] = useState<Record<string, string>>(() => ({ ...(te as unknown as { query?: Record<string, string> }).query }));
  useEffect(() => te.on("environment", (next: { query?: Record<string, string> }) => setQuery((now) => (JSON.stringify(now) === JSON.stringify(next.query ?? {}) ? now : { ...next.query }))), []);
  return query;
}

/** Something kept for next time, like the view you chose. */
export function useKept<T extends string | boolean | number>(key: string, start: T): [T, (next: T) => void] {
  const [value, set] = useState<T>(start);
  useEffect(() => void te.storage.get<T>(`view.${key}`).then((kept) => kept !== null && set(() => kept)).catch(() => {}), [key]);
  const keep = useCallback((next: T) => {
    set(() => next);
    void te.storage.set(`view.${key}`, next).catch(() => {});
  }, [key]);
  return [value, keep];
}

/** Does one thing at a time and says so when it fails. */
export function useDo() {
  const [busy, setBusy] = useState("");
  return {
    busy,
    async run<T>(key: string, work: () => Promise<T>, problem = "That didn't work."): Promise<T | undefined> {
      setBusy(key);
      try {
        return await work();
      } catch (error) {
        void te.toast(`${problem} ${message(error)}`);
        return undefined;
      } finally {
        setBusy("");
      }
    },
  };
}

// ---------- Small parts ----------

const asked = new Map<string, Promise<string>>();
const drawn = new Map<string, string>();
/** One of the app's icons. */
export function Icon({ name, size = 20 }: { name: string; size?: number }) {
  const [, redraw] = useState("");
  useEffect(() => {
    if (!asked.has(name)) asked.set(name, te.icon(name));
    void asked.get(name)!.then((svg) => {
      drawn.set(name, svg);
      redraw(svg);
    }).catch(() => {});
  }, [name]);
  // The app draws its own icons, so this is never outside text.
  return <span class="te-icon" style={{ "--s": `${size / 16}rem` }} aria-hidden="true" dangerouslySetInnerHTML={{ __html: drawn.get(name) ?? "" }} />;
}

const logos = new Map<string, Promise<LogoInfo>>();
/** A company's logo, or the first letter on a colour. Takes a name or an address. */
export function Logo({ name, size = 2.75 }: { name: string; size?: number }) {
  const [logo, set] = useState<LogoInfo | null>(null);
  useEffect(() => {
    if (!logos.has(name)) logos.set(name, te.logo(name));
    void logos.get(name)!.then(set).catch(() => {});
  }, [name]);
  return (
    <span class="te-logo" style={{ "--s": `${size}rem`, "--c": logo?.color ?? "#64748b" }} aria-hidden="true">
      {logo?.src ? <img src={logo.src} alt="" /> : <b>{(logo?.name ?? name).trim().slice(0, 1).toUpperCase()}</b>}
    </span>
  );
}

const HUES = [264, 200, 160, 25, 350, 305, 70, 232];
export const hueOf = (name: string) => HUES[[...name].reduce((sum, c) => (sum * 31 + c.codePointAt(0)!) >>> 0, 7) % HUES.length]!;
export function Avatar({ name, src, size = 2.75 }: { name: string; src?: string; size?: number }) {
  const words = name.replace(/[^\p{L}\p{N} ]/gu, "").split(" ").filter(Boolean);
  return (
    <span class="te-avatar" style={{ "--s": `${size}rem`, "--h": hueOf(name) }} aria-hidden="true">
      {src ? <img src={src} alt="" /> : ((words[0]?.[0] ?? "?") + (words.length > 1 ? words.at(-1)![0] : "")).toUpperCase()}
    </span>
  );
}

export const Spin = () => <span class="te-spin" aria-hidden="true" />;

type ButtonProps = Omit<JSX.IntrinsicElements["button"], "icon" | "class"> & { class?: string };
export function Button({ busy, icon, children, kind = "", ...props }: { busy?: boolean; icon?: string; kind?: "" | "primary" | "float" | "pic" | "danger" } & ButtonProps) {
  return (
    <button type="button" {...props} disabled={busy || props.disabled} class={`te-btn ${kind && `te-btn-${kind}`} ${props.class ?? ""}`}>
      {busy ? <Spin /> : icon && <Icon name={icon} size={18} />}
      {children}
    </button>
  );
}
export function IconButton({ name, label, ...props }: { name: string; label: string } & ButtonProps) {
  return (
    <button type="button" aria-label={label} title={label} {...props} class={`te-icon-btn ${props.class ?? ""}`}>
      <Icon name={name} />
    </button>
  );
}

export function Segmented<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: { value: T; label: string }[]; onChange: (value: T) => void }) {
  return (
    <div class="te-seg" role="group" aria-label={label}>
      {options.map((option) => (
        <button key={option.value} type="button" aria-pressed={option.value === value} onClick={() => onChange(option.value)}>
          {option.label}
        </button>
      ))}
    </div>
  );
}

export type Depth = "glance" | "brief" | "detail";
/** How much to tell: the whole picture, a line each, or the parts that matter. Keys 1, 2 and 3 switch too. */
export function DepthSwitch({ value, onChange }: { value: Depth; onChange: (value: Depth) => void }) {
  useEffect(() => {
    const keys = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey || (event.target as HTMLElement).closest("input,textarea,select,dialog")) return;
      const next = ({ 1: "glance", 2: "brief", 3: "detail" } as Record<string, Depth>)[event.key];
      if (next) onChange(next);
    };
    addEventListener("keydown", keys);
    return () => removeEventListener("keydown", keys);
  }, [onChange]);
  return (
    <Segmented
      label="How much to tell"
      value={value}
      onChange={onChange}
      options={[
        { value: "glance", label: "Glance" },
        { value: "brief", label: "Brief" },
        { value: "detail", label: "Detail" },
      ]}
    />
  );
}

/** The row above a tool's content: what to show on the left, what to do on the right. */
export const Bar = ({ children }: { children: ComponentChildren }) => <div class="te-bar">{children}</div>;
export const Gap = () => <span class="te-gap" />;

export function Sheet({ label, onClose, children, wide, foot }: { label: string; onClose: () => void; children: ComponentChildren; wide?: boolean; foot?: ComponentChildren }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => dialog.current?.showModal(), []);
  return (
    <dialog
      ref={dialog}
      class={`te-sheet ${wide ? "te-sheet-wide" : ""}`}
      aria-label={label}
      onClose={onClose}
      onClick={(event) => event.target === dialog.current && dialog.current?.close()}
    >
      <div class="te-sheet-in">
        <header>
          <h2>{label}</h2>
          <IconButton name="close" label="Close" onClick={() => dialog.current?.close()} />
        </header>
        <div class="te-sheet-body">{children}</div>
        {foot && <footer>{foot}</footer>}
      </div>
    </dialog>
  );
}

export function Switch({ label, help, value, onChange }: { label: string; help?: string; value: boolean; onChange: (value: boolean) => void }) {
  return (
    <label class="te-setting">
      <span>
        <b>{label}</b>
        {help && <small>{help}</small>}
      </span>
      <input type="checkbox" class="te-switch" checked={value} onChange={(event) => onChange(event.currentTarget.checked)} />
    </label>
  );
}

export const Loading = ({ rows = 3 }: { rows?: number }) => (
  <div class="te-stack" role="status" aria-label="Loading">
    {Array.from({ length: rows }, (_, i) => (
      <div key={i} class="te-card te-skeleton" style={{ minHeight: "8rem" }} />
    ))}
  </div>
);
export function Problem({ text, onRetry }: { text: string; onRetry?: () => void }) {
  return (
    <div class="te-card te-middle" role="alert">
      <p>{text}</p>
      {onRetry && <Button onClick={onRetry}>Try again</Button>}
    </div>
  );
}
export function Empty({ icon, title, children }: { icon: string; title: string; children?: ComponentChildren }) {
  return (
    <div class="te-card te-middle te-rise">
      <span class="te-orb">
        <Icon name={icon} size={34} />
      </span>
      <h2>{title}</h2>
      {children}
    </div>
  );
}
/** While looking around with invented examples. */
export function ExamplesNote({ onConnect }: { onConnect: () => void }) {
  return (
    <div class="te-note te-rise">
      <span>These are examples, so you can look around.</span>
      <Button kind="primary" onClick={onConnect}>
        Use my own
      </Button>
    </div>
  );
}

export function Steps({ steps }: { steps: ComponentChildren[] }) {
  return (
    <ol class="te-steps">
      {steps.map((step, i) => (
        <li key={i}>
          <div>{step}</div>
        </li>
      ))}
    </ol>
  );
}

/** Set-up pages: a picture on one side, one question on the other. */
export function SetupPage({ title, children }: { title: string; children: ComponentChildren }) {
  return (
    <main class="te-page te-setup">
      <div class="te-setup-pic te-pic te-rise">
        <img src="../cover.webp" alt="" />
      </div>
      <section class="te-card te-rise" style={{ "--i": 1 }}>
        <h2 class="te-title">{title}</h2>
        {children}
      </section>
    </main>
  );
}

/** "You already connected this": one click instead of signing in again. Shows nothing when there is nothing to offer. */
export function Ways({ get, use, onUsed, or }: { get: () => Promise<Way[]>; use: (way: string) => Promise<unknown>; onUsed: () => void; or?: string }) {
  const { data, error, load } = useData(get);
  const { busy, run } = useDo();
  const waiting = useRef("");
  const start = (way: Way, again = false) =>
    run(way.id, async () => {
      const answer = await use(way.id);
      const url = answer && typeof answer === "object" && "sign_in" in answer ? (answer as WaySignIn).sign_in : "";
      waiting.current = url && !again ? way.id : "";
      if (url) return again ? undefined : void (await te.open(url));
      onUsed();
      await load();
    }, "It wasn't connected.");
  // Coming back from the sign-in page finishes it.
  useEffect(() => {
    const back = () => {
      const way = data?.find((item) => item.id === waiting.current);
      if (way) void start(way, true);
    };
    addEventListener("focus", back);
    return () => removeEventListener("focus", back);
  }, [data]);
  if (error) return <Problem text={error} onRetry={() => void load()} />;
  if (!data?.length) return null;
  return (
    <section class="te-ways">
      {data.map((way) => (
        <button key={way.id} type="button" class="te-tile" disabled={!!busy} onClick={() => void start(way)}>
          <Logo name={way.logo} size={2.5} />
          <span>
            <b>{way.name}</b>
            <small>{way.account || way.through}</small>
          </span>
          {busy === way.id ? <Spin /> : <em>{way.ready ? "Use it" : "Sign in"}</em>}
        </button>
      ))}
      {or && <p>{or}</p>}
    </section>
  );
}

/** Choosing a few things, to do something with all of them. */
export function usePicked() {
  const [picked, set] = useState<ReadonlySet<string>>(new Set());
  return {
    picked,
    toggle: (...ids: string[]) =>
      set((old) => {
        const next = new Set(old);
        const all = ids.every((id) => next.has(id));
        for (const id of ids) {
          if (all) next.delete(id);
          else next.add(id);
        }
        return next;
      }),
    clear: () => set(new Set()),
  };
}
export function Check({ on, label, onChange }: { on: boolean; label: string; onChange: () => void }) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={on}
      aria-label={label}
      class="te-check"
      onClick={(event) => {
        event.stopPropagation();
        onChange();
      }}
    >
      <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="m5.5 12.5 4.5 4.5 8.5-9.5" />
      </svg>
    </button>
  );
}
/** Floats above the app's small box while something is chosen. */
export function PickedBar({ count, onClear, children }: { count: number; onClear: () => void; children: ComponentChildren }) {
  if (!count) return null;
  return (
    <div class="te-picked">
      <b>{count} chosen</b>
      {children}
      <Button onClick={onClear}>Never mind</Button>
    </div>
  );
}

export const NEEDS: Record<string, { label: string; tone: string }> = {
  reply: { label: "Waits for an answer", tone: "hot" },
  pay: { label: "To pay", tone: "hot" },
  decide: { label: "Your call", tone: "hot" },
  do: { label: "Something to do", tone: "warm" },
  know: { label: "Good to know", tone: "cool" },
};
export function NeedTag({ needs }: { needs: string }) {
  const need = NEEDS[needs];
  return need ? <span class={`te-tag te-${need.tone}`}>{need.label}</span> : null;
}
