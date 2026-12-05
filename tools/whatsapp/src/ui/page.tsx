import {
  ago, Avatar, Bar, Button, Check, clock, dayName, dayOf, duration, Empty, ExamplesNote, Gap, Icon, IconButton, Loading, Md, message as words, NeedTag, page, PickedBar, Problem, Segmented,
  server, setExamples, showingExamples, te, useData, useDo, useKept, usePicked, useQuery, when,
} from "@thirdeye/tool-ui";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { Account, Brief, Chat, Message, Methods, Progress, Talk } from "../types.ts";
import { demo } from "./demo.ts";

const call = server<Methods>(demo);
const connect = async () => {
  await setExamples(false);
  await te.open("/tool/whatsapp?setup=1");
};
type View = "glance" | "brief" | "detail" | "chats";

interface Use {
  open: (chat: Chat) => void;
  picked: ReadonlySet<string>;
  toggle: (id: string) => void;
  accounts: Account[];
}

function Bubble({ from, text, at, mine, voice }: Talk["quotes"][number]) {
  return (
    <p class="wa-bubble" data-mine={mine}>
      {!mine && <b>{from}</b>}
      {voice && <Icon name="mic" size={14} />}
      {text}
      <time dateTime={at}>{clock(at)}</time>
    </p>
  );
}

/** One conversation. The deeper you look, the more of it you see. */
function TalkCard({ talk, view, use, index }: { talk: Talk; view: View; use: Use; index: number }) {
  const { chat } = talk;
  const account = use.accounts.length > 1 ? use.accounts.find((item) => item.id === chat.account_id) : undefined;
  const open = () => use.open(chat);
  return (
    <article class="te-card te-rise wa-talk" style={{ "--i": index }}>
      <div role="button" tabIndex={0} class="te-who" onClick={open} onKeyDown={(event) => event.key === "Enter" && event.target === event.currentTarget && open()}>
        <span class="wa-face">
          <Avatar name={chat.name} src={chat.picture} />
          {account && <i style={{ "--c": account.color }} title={account.name} />}
        </span>
        <div>
          <div class="te-who-top">
            <b>{chat.name}</b>
            <time dateTime={chat.last_at}>{ago(chat.last_at)}</time>
          </div>
          {view !== "detail" && <p>{talk.line}</p>}
          {(talk.needs || talk.day || talk.todo_id || chat.mentioned) && (
            <div class="te-who-tags">
              <NeedTag needs={talk.needs} />
              {talk.day && <span class="te-tag">{dayName(talk.day)}</span>}
              {talk.todo_id && <span class="te-tag te-good">On your list</span>}
              {chat.mentioned && <span class="te-tag te-cool">Mentions you</span>}
            </div>
          )}
        </div>
        <Check on={use.picked.has(chat.id)} label={`Choose ${chat.name}`} onChange={() => use.toggle(chat.id)} />
      </div>
      {view === "detail" && (
        <div class="wa-more">
          <Md text={talk.detail} />
          {talk.quotes.map((quote) => (
            <Bubble key={quote.at} {...quote} />
          ))}
          {talk.known && <p class="wa-known"><Icon name="memory" size={17} /> {talk.known}</p>}
        </div>
      )}
      {view === "brief" && talk.quotes.length > 0 && talk.needs && <div class="wa-more"><Bubble {...talk.quotes.at(-1)!} /></div>}
    </article>
  );
}

function Glance({ brief, use, onAll }: { brief: Brief; use: Use; onAll: () => void }) {
  const rest = [...brief.talks, ...brief.groups];
  return (
    <div class="te-stack">
      <div class="te-board">
        <section class="te-hero te-rise" style={{ "--a": "#07784f", "--turn": 35 }}>
          <img src="../cover.webp" alt="" />
          <h2>{brief.headline}</h2>
          <p>{brief.text}</p>
          <div class="te-nums">
            <span><b>{brief.counts.people_waiting}</b> waiting</span>
            <span><b>{brief.counts.messages}</b> messages</span>
            {brief.counts.voice > 0 && <span><b>{brief.counts.voice}</b> voice notes heard</span>}
          </div>
        </section>
        <section class="te-col" aria-label="Waiting for you">
          {brief.needs.length ? brief.needs.slice(0, 4).map((talk, i) => <TalkCard key={talk.chat.id} talk={talk} view="glance" use={use} index={i + 1} />) : <Empty icon="check" title="Nobody is waiting for you" />}
        </section>
      </div>
      {rest.length > 0 && (
        <section class="te-card wa-quiet te-rise" style={{ "--i": 5 }}>
          <h3>Can wait</h3>
          <div class="te-grid" style={{ "--min": "20rem" }}>
            {rest.slice(0, 8).map((talk) => (
              <button key={talk.chat.id} type="button" class="te-item wa-plain" onClick={() => use.open(talk.chat)}>
                <Avatar name={talk.chat.name} src={talk.chat.picture} size={2.25} />
                <div><b>{talk.chat.name}</b><p>{talk.line}</p></div>
              </button>
            ))}
          </div>
          {rest.length > 8 && <Button onClick={onAll}>All of them</Button>}
        </section>
      )}
    </div>
  );
}

// ---------- Reading a chat ----------

function MessageView({ chat, item }: { chat: Chat; item: Message }) {
  const [url, setUrl] = useState("");
  const [heard, setHeard] = useState(item.heard);
  const { busy, run } = useDo();
  const at = { chat_id: chat.id, message_id: item.id };
  const load = () => run("media", async () => setUrl((await call("media", at)).url), "It didn't open.");
  const label = { image: "Picture", video: "Video", file: item.file || "File", sticker: "Sticker", place: "Place", contact: "Contact", poll: "Poll", call: "Call" }[item.kind as string];
  if (item.kind === "note") return <p class="wa-system">{item.text}</p>;
  return (
    <div class="wa-bubble" data-mine={item.mine}>
      {!item.mine && chat.group && <b>{item.from}</b>}
      {item.quote && <blockquote><b>{item.quote.from}</b>{item.quote.text}</blockquote>}
      {item.deleted && <em>Deleted</em>}
      {item.kind === "voice" && (
        <>
          {url ? <audio controls autoPlay src={url} /> : <Button icon="play" busy={busy === "media"} onClick={() => void load()}>{duration(item.seconds)}</Button>}
          {heard ? <span class="wa-heard">{heard}</span> : <button type="button" class="wa-link" disabled={busy === "hear"} onClick={() => void run("hear", async () => setHeard((await call("hear", at)).text), "It couldn't be turned into text.")}>{busy === "hear" ? "Listening" : "Show the words"}</button>}
        </>
      )}
      {(item.kind === "image" || item.kind === "sticker") && (url ? <img src={url} alt="" /> : <Button icon="image" busy={busy === "media"} onClick={() => void load()}>{label}</Button>)}
      {item.kind === "video" && (url ? <video controls src={url} /> : <Button icon="play" busy={busy === "media"} onClick={() => void load()}>{label}</Button>)}
      {item.kind === "file" && (url ? <a class="te-btn" href={url} download={item.file}>{item.file}</a> : <Button icon="clip" busy={busy === "media"} onClick={() => void load()}>{label}</Button>)}
      {["place", "contact", "poll", "call"].includes(item.kind) && <em>{label}</em>}
      {item.text && <span>{item.text}</span>}
      <time dateTime={item.at}>{clock(item.at)}</time>
      {item.reactions.length > 0 && <i class="wa-react">{item.reactions.join("")}</i>}
    </div>
  );
}

function Conversation({ chat, onClose }: { chat: Chat; onClose: () => void }) {
  const [older, setOlder] = useState<Message[]>([]);
  const [more, setMore] = useState(false);
  const { data, error, load } = useData(() => call("messages", { chat_id: chat.id }), [chat.id]);
  const { busy, run } = useDo();
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => te.on<{ chat_id: string }>("message", (event) => event.chat_id === chat.id && void load()), [load]);
  useEffect(() => {
    if (data && !older.length) setMore(data.more);
  }, [data]);
  useLayoutEffect(() => end.current?.scrollIntoView({ block: "end" }), [data?.messages.at(-1)?.id]);
  const list = [...older, ...(data?.messages ?? [])];
  let day = "";
  return (
    <section class="te-card wa-chat" aria-label={chat.name}>
      <header class="te-row">
        <IconButton class="wa-back" name="back" label="All chats" onClick={onClose} />
        <Avatar name={chat.name} src={chat.picture} />
        <div class="te-clip"><b>{chat.name}</b><p class="te-muted te-small">They can&apos;t see that you read this</p></div>
        <Gap />
        <IconButton name="chat" label="Ask about this chat" onClick={() => void te.chat.open({ text: `About my WhatsApp chat with ${chat.name} [chat ${chat.id}]: ` })} />
      </header>
      <div class="wa-list">
        {error && <Problem text={error} onRetry={() => void load()} />}
        {!data && !error && <Loading rows={2} />}
        {more && (
          <Button class="wa-older" busy={busy === "older"} onClick={() => void run("older", async () => {
            const next = await call("messages", { chat_id: chat.id, before: list[0]!.id });
            setOlder([...next.messages, ...older]);
            setMore(next.more);
          })}>Earlier messages</Button>
        )}
        {list.map((item) => {
          const today = dayOf(item.at);
          const head = today !== day && <p class="wa-day">{dayName(today)}</p>;
          day = today;
          return [head, <MessageView key={item.id} chat={chat} item={item} />];
        })}
        <div ref={end} />
      </div>
    </section>
  );
}

function Chats({ accounts, off, start }: { accounts: Account[]; off: readonly string[]; start: Chat | null }) {
  const [q, setQ] = useState("");
  const [unread, setUnread] = useState(false);
  // The chats kept private: only their names, to let them be read again.
  const [hidden, setHidden] = useState(false);
  const [open, setOpen] = useState<Chat | null>(start);
  const chosen = off.length ? { accounts: accounts.filter((account) => !off.includes(account.id)).map((account) => account.id) } : {};
  const { data, error, load, set } = useData(() => call("chats", { q, unread: unread && !hidden, hidden, ...chosen }), [q, unread, hidden, off.join()], { message: true });
  useEffect(() => setOpen(start), [start]);
  return (
    <div class="wa-two" data-open={!!open}>
      <section class="te-card wa-side" aria-label="Chats" data-private={hidden}>
        <div class="te-row">
          <label class="te-search te-tile"><Icon name="search" size={18} /><input placeholder="Find a chat" aria-label="Find a chat" value={q} onInput={(event) => setQ(event.currentTarget.value)} /></label>
          {hidden ? <Button icon="back" onClick={() => setHidden(false)}>Back</Button> : <Button aria-pressed={unread} kind={unread ? "primary" : ""} onClick={() => setUnread(!unread)}>New</Button>}
        </div>
        {hidden && <p class="wa-private-note"><Icon name="shield" size={16} /> Kept private. 3rdEye never reads these.</p>}
        <div class="wa-scroll">
          {error && <Problem text={error} onRetry={() => void load()} />}
          {data?.map((chat) => (
            <div key={chat.id} role="button" tabIndex={0} class="te-item" data-on={open?.id === chat.id} data-unread={chat.unread > 0 && !chat.hidden} onClick={() => !chat.hidden && setOpen(chat)} onKeyDown={(event) => event.key === "Enter" && event.target === event.currentTarget && !chat.hidden && setOpen(chat)}>
              <Avatar name={chat.name} src={chat.picture} />
              <div><b>{chat.name}</b><p>{chat.hidden ? "Kept private, never read" : chat.last}</p></div>
              <time dateTime={chat.last_at}>{ago(chat.last_at)}</time>
              <IconButton class="wa-hide" name="shield" label={chat.hidden ? `Read ${chat.name} again` : `Never read ${chat.name}`} onClick={(event) => {
                event.stopPropagation();
                void call("hide", { chat_id: chat.id, hidden: !chat.hidden }).then((next) => {
                  // It leaves this list: kept private, or read again.
                  set((all) => (all ?? []).filter((item) => item.id !== next.id));
                  if (open?.id === next.id) setOpen(null);
                  void te.toast(next.hidden ? `${next.name} is kept private` : `${next.name} is read again`, { undo: () => void call("hide", { chat_id: next.id, hidden: !next.hidden }).then(() => void load()) });
                }, (cause) => void te.toast(words(cause)));
              }} />
            </div>
          ))}
          {data?.length === 0 && <p class="te-muted wa-none">{hidden ? "Nothing kept private. Use the shield beside a chat." : "No chats here."}</p>}
          {!hidden && <button type="button" class="wa-private" onClick={() => { setHidden(true); setOpen(null); }}><Icon name="shield" size={16} /> Chats kept private</button>}
        </div>
      </section>
      {open ? <Conversation key={open.id} chat={open} onClose={() => setOpen(null)} /> : <section class="te-card wa-chat wa-empty"><span class="te-orb"><Icon name="message" size={34} /></span><p>Pick a chat. You read it here without them knowing.</p></section>}
    </div>
  );
}

// ---------- The page ----------

function App() {
  const accounts = useData(() => call("accounts"), [], { accounts: (next: Account[]) => next });
  const [off, setOff] = useState<readonly string[]>([]);
  const brief = useData(() => call("brief", off.length ? { accounts: (accounts.data ?? []).filter((account) => !off.includes(account.id)).map((account) => account.id) } : undefined), [off.join()], { brief: true });
  const [view, setView] = useKept<View>("depth", "glance");
  // From a to-do or a finding: /tool/whatsapp?chat=<id>.
  const { chat: asked } = useQuery();
  useEffect(() => {
    if (asked) void call("messages", { chat_id: asked }).then(({ chat }) => { setStart(chat); setView("chats"); }, () => void te.toast("That chat isn't here any more."));
  }, [asked]);
  const [looking, setLooking] = useState<Progress | null>(null);
  const [start, setStart] = useState<Chat | null>(null);
  const { picked, toggle, clear } = usePicked();
  const { run } = useDo();
  useEffect(() => te.on<Progress & Record<string, never>>("progress", (next) => setLooking(next.step === "done" ? null : next)), []);
  const now = brief.data;
  const talks = now ? [...now.needs, ...now.talks, ...now.groups] : [];
  useEffect(() => te.visible(talks.slice(0, 40).map((talk) => ({ kind: "item", id: talk.chat.id, title: `${talk.chat.name}: ${talk.line}` }))), [now]);

  if (accounts.error) return <main class="te-page"><Problem text={accounts.error} onRetry={() => void accounts.load()} /></main>;
  if (accounts.data && !accounts.data.length) {
    return (
      <main class="te-page">
        <Empty icon="message" title="Link your WhatsApp">
          <p>It reads your chats and tells you who is waiting. It can&apos;t send anything.</p>
          <Button kind="primary" onClick={() => void connect()}>Link a phone</Button>
        </Empty>
      </main>
    );
  }
  async function refresh() {
    setLooking({ step: "reading", done: 0, total: 0, text: "Reading" });
    await run("refresh", () => call("refresh"), "Your chats weren't read.");
    setLooking(null);
    void brief.load();
  }
  const use: Use = { open: (chat) => { setStart(chat); setView("chats"); }, picked, toggle, accounts: accounts.data ?? [] };
  const chosen = talks.filter((talk) => picked.has(talk.chat.id));
  const trouble = (accounts.data ?? []).filter((account) => account.state === "signed-out" || account.state === "problem");

  return (
    <main class="te-page" data-view={view}>
      <Bar>
        <Segmented label="What to show" value={view} onChange={(next) => { setStart(null); setView(next); }} options={[{ value: "glance", label: "Glance" }, { value: "brief", label: "Brief" }, { value: "detail", label: "Detail" }, { value: "chats", label: "Chats" }]} />
        {(accounts.data?.length ?? 0) > 1 && (
          <div class="te-chips">
            {accounts.data!.map((account) => (
              <button key={account.id} type="button" class="te-float" aria-pressed={!off.includes(account.id)} title={account.phone} onClick={() => setOff(off.includes(account.id) ? off.filter((id) => id !== account.id) : [...off, account.id])}>
                <i style={{ "--c": account.color }} /> {account.name}
              </button>
            ))}
          </div>
        )}
        <Gap />
        <Button kind="float" icon="repeat" aria-label="Catch up now" busy={!!looking} onClick={() => void refresh()}>
          <span class="te-wide">{looking ? looking.text : now ? `Caught up ${when(now.at)}` : "Catch up"}</span>
        </Button>
        <IconButton class="te-float te-round" name="add" label="Link another phone" onClick={() => void connect()} />
      </Bar>
      {showingExamples() && <ExamplesNote onConnect={() => void connect()} />}
      {trouble.map((account) => (
        <div key={account.id} class="te-note" role="alert"><span><b>{account.name}</b>: {account.problem}</span><Button onClick={() => void connect()}>Link it again</Button></div>
      ))}
      {view === "chats" ? (
        <Chats accounts={accounts.data ?? []} off={off} start={start} />
      ) : brief.error ? (
        <Problem text={brief.error} onRetry={() => void brief.load()} />
      ) : now === undefined ? (
        <Loading />
      ) : now === null ? (
        <Empty icon="message" title={looking ? looking.text : "Ready to catch up"}>
          <p>{looking?.total ? `${looking.done} of ${looking.total}` : "The first time takes a few minutes. You can leave this page."}</p>
          {!looking && <Button kind="primary" onClick={() => void refresh()}>Catch up now</Button>}
        </Empty>
      ) : view === "glance" ? (
        <Glance brief={now} use={use} onAll={() => setView("brief")} />
      ) : (
        <div class="te-stack">
          <section class="te-card te-head te-rise"><h2 class="te-title">{now.headline}</h2>{view === "detail" && <p>{now.text}</p>}</section>
          <div class="te-flow" style={{ "--min": view === "detail" ? "27rem" : "23rem" }}>
            {talks.map((talk, i) => <TalkCard key={talk.chat.id} talk={talk} view={view} use={use} index={i} />)}
          </div>
        </div>
      )}
      <PickedBar count={chosen.length} onClear={clear}>
        <Button icon="chat" onClick={() => void te.chat.open({ text: `About these WhatsApp chats:\n${chosen.map((talk) => `- ${talk.chat.name}: ${talk.line} [chat ${talk.chat.id}]`).join("\n")}\n\n` }).then(clear)}>Ask about them</Button>
        <Button icon="check" onClick={() => void run("read", async () => { await call("read", { chat_ids: chosen.map((talk) => talk.chat.id) }); await te.toast("Marked as read in WhatsApp"); clear(); })}>Mark as read</Button>
      </PickedBar>
    </main>
  );
}

page(App);
