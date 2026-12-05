import {
  ago, Avatar, Bar, Button, Check, count, dayName, type Depth, DepthSwitch, Empty, ExamplesNote, fileSize, Gap, Icon, IconButton, Loading, Logo, Md, message, NeedTag, page, PickedBar,
  Problem, server, setExamples, Sheet, showingExamples, te, useData, useDo, useKept, usePicked, useQuery, when,
} from "@thirdeye/tool-ui";
import { useEffect, useMemo, useState } from "preact/hooks";
import type { Account, Brief, FullMail, Group, Mail, Methods, Person, Progress } from "../types.ts";
import { demo } from "./demo.ts";

const call = server<Methods>(demo);
const connect = async () => {
  await setExamples(false);
  await te.open("/tool/mail?setup=1");
};
const ICON: Record<Group["kind"], string> = { people: "people", work: "code", money: "money", orders: "bag", travel: "plane", security: "shield", news: "note", other: "inbox" };

/** A company has a logo, a person has a face. */
const Face = ({ who, size }: { who: Person; size?: number }) => (who.domain ? <Logo name={who.domain} size={size} /> : <Avatar name={who.name || who.address} size={size} />);

function Tags({ mail }: { mail: Mail }) {
  if (!mail.needs && !mail.day && !mail.code && !mail.todo_id) return null;
  return (
    <div class="te-who-tags">
      <NeedTag needs={mail.needs} />
      {mail.code && <span class="te-tag te-cool">Code {mail.code}</span>}
      {mail.day && <span class="te-tag">{dayName(mail.day)}</span>}
      {mail.todo_id && <span class="te-tag te-good">On your list</span>}
    </div>
  );
}

interface Use {
  open: (mail: Mail) => void;
  picked: ReadonlySet<string>;
  toggle: (...ids: string[]) => void;
  account: (id: string) => Account | undefined;
}

function Needs({ mails, use }: { mails: Mail[]; use: Use }) {
  return (
    <>
      {mails.map((mail, i) => (
        <div key={mail.id} role="button" tabIndex={0} class="te-who te-card te-rise" style={{ "--i": i + 1 }} onClick={() => use.open(mail)} onKeyDown={(event) => event.key === "Enter" && event.target === event.currentTarget && use.open(mail)}>
          <Face who={mail.from} />
          <div>
            <div class="te-who-top">
              <b>{mail.from.name || mail.from.address}</b>
              <time dateTime={mail.at}>{ago(mail.at)}</time>
            </div>
            <p>{mail.line}</p>
            <Tags mail={mail} />
          </div>
          <Check on={use.picked.has(mail.id)} label={`Choose the mail from ${mail.from.name}`} onChange={() => use.toggle(mail.id)} />
        </div>
      ))}
    </>
  );
}

function Row({ mail, use }: { mail: Mail; use: Use }) {
  const on = use.picked.has(mail.id);
  return (
    <div role="button" tabIndex={0} class="te-item" data-unread={mail.unread} data-on={on} onClick={() => use.open(mail)} onKeyDown={(event) => event.key === "Enter" && event.target === event.currentTarget && use.open(mail)}>
      <Face who={mail.from} size={2.25} />
      <div>
        <b>{mail.from.name || mail.from.address}</b>
        <p>{mail.line || mail.subject}</p>
      </div>
      <time dateTime={mail.at}>{ago(mail.at)}</time>
      <Check on={on} label={`Choose the mail from ${mail.from.name}`} onChange={() => use.toggle(mail.id)} />
    </div>
  );
}

function Faces({ mails }: { mails: Mail[] }) {
  const seen = new Map(mails.map((mail) => [mail.from.domain || mail.from.address, mail.from]));
  return (
    <span class="te-stacked">
      {[...seen.values()].slice(0, 4).map((who) => (
        <Face key={who.address} who={who} size={2.25} />
      ))}
    </span>
  );
}

function Glance({ brief, use, onGroup }: { brief: Brief; use: Use; onGroup: (id: string) => void }) {
  return (
    <div class="te-stack">
      <div class="te-board">
        <section class="te-hero te-rise" style={{ "--a": "#0a5fe0" }}>
          <img src="../cover.webp" alt="" />
          <h2>{brief.headline}</h2>
          <p>{brief.text}</p>
          <div class="te-nums">
            <span><b>{brief.counts.new}</b> new</span>
            <span><b>{brief.needs.length}</b> for you</span>
            <span><b>{brief.counts.noise}</b> you can ignore</span>
          </div>
        </section>
        <section class="te-col" aria-label="Wants something from you">
          {brief.needs.length ? <Needs mails={brief.needs.slice(0, 4)} use={use} /> : <Empty icon="check" title="Nobody is waiting for you" />}
        </section>
      </div>
      <div class="te-grid" style={{ "--min": "14.5rem" }}>
        {brief.groups.map((group, i) => (
          <button key={group.id} type="button" class="te-card te-who mail-tile te-rise" style={{ "--i": i + 4 }} onClick={() => onGroup(group.id)}>
            <div>
              <div class="te-who-top">
                <b>{group.title}</b>
                <time>{group.mails.length}</time>
              </div>
              <p class="te-muted">{group.line}</p>
            </div>
            <Faces mails={group.mails} />
          </button>
        ))}
      </div>
    </div>
  );
}

function GroupCard({ group, use, detail, start, index }: { group: Group; use: Use; detail: boolean; start: boolean; index: number }) {
  const [all, setAll] = useState(start);
  const ids = group.mails.map((mail) => mail.id);
  const shown = all ? group.mails : group.mails.slice(0, detail ? 4 : 0);
  return (
    <section id={`group-${group.id}`} class="te-card te-rise mail-group" style={{ "--i": index }}>
      <header class="te-row">
        <span class="mail-kind"><Icon name={ICON[group.kind]} /></span>
        <h3>{group.title}</h3>
        <span class="te-muted">{group.mails.length}</span>
        <Gap />
        <Check on={ids.every((id) => use.picked.has(id))} label={`Choose everything in ${group.title}`} onChange={() => use.toggle(...ids)} />
      </header>
      {detail ? <Md text={group.detail} /> : <p class="mail-line">{group.line}</p>}
      {shown.length > 0 && (
        <div class="mail-rows">
          {shown.map((mail) => (
            <Row key={mail.id} mail={mail} use={use} />
          ))}
        </div>
      )}
      {(group.mails.length > shown.length || all) && (
        <button type="button" class="mail-more" aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? "Show less" : detail ? `${group.mails.length - shown.length} more` : "Show the mail"}
        </button>
      )}
    </section>
  );
}

/** The mail itself, quietly: its own pictures only, no scripts, and the sender can't tell unless you ask for pictures. */
function Reader({ mail, onClose, onRead }: { mail: Mail; onClose: () => void; onRead: (ids: string[], unread?: boolean) => Promise<void> }) {
  const [pictures, setPictures] = useState(te.environment?.settings.pictures === true);
  const { data, error, load } = useData<FullMail>(() => call("mail", { id: mail.id, pictures }), [mail.id, pictures]);
  const { busy, run } = useDo();
  const [todo, setTodo] = useState(mail.todo_id);
  return (
    <Sheet
      wide
      label={mail.subject || "No subject"}
      onClose={onClose}
      foot={
        <>
          <Button icon="chat" onClick={() => void talk([mail]).then(onClose)}>Ask about it</Button>
          {todo ? (
            <Button icon="check" onClick={() => void te.open(`/todos?id=${encodeURIComponent(todo)}`)}>On your list</Button>
          ) : (
            <Button icon="todos" busy={busy === "todo"} onClick={() => void run("todo", async () => setTodo((await makeTodo(mail)) ?? ""), "It wasn't added.")}>Make a to-do</Button>
          )}
          <Button icon={mail.unread ? "check" : "mail"} onClick={() => void onRead([mail.id], !mail.unread)}>{mail.unread ? "Mark as read" : "Mark as unread"}</Button>
        </>
      }
    >
      <div class="te-row mail-from">
        <Face who={mail.from} />
        <div class="te-clip">
          <b>{mail.from.name || mail.from.address}</b>
          <p class="te-muted te-small te-clip">{mail.from.address}, {ago(mail.at)}</p>
        </div>
      </div>
      <div class="te-tile mail-sum">
        <p>{mail.line}</p>
        <Tags mail={mail} />
      </div>
      {error && <Problem text={error} onRetry={() => void load()} />}
      {!data && !error && <div class="te-skeleton" style={{ minHeight: "14rem" }} />}
      {data && (
        <>
          {data.html ? (
            <iframe class="mail-body" sandbox="allow-popups allow-popups-to-escape-sandbox" title="The mail" srcdoc={data.html} />
          ) : (
            <p class="mail-text">{data.text}</p>
          )}
          {data.remote_pictures && !pictures && <Button icon="image" onClick={() => setPictures(true)}>Show pictures</Button>}
          {data.attachments.length > 0 && (
            <ul class="mail-files">
              {data.attachments.map((file) => (
                <li key={file.name} class="te-tile"><Icon name="clip" size={18} /> {file.name} <span class="te-muted">{fileSize(file.size)}</span></li>
              ))}
            </ul>
          )}
        </>
      )}
    </Sheet>
  );
}

const talk = (mails: Mail[]) =>
  te.chat.open({ text: `About ${mails.length === 1 ? "this mail" : "these mails"}:\n${mails.map((mail) => `- ${mail.from.name || mail.from.address}: ${mail.subject} (${mail.line}) [mail ${mail.id}]`).join("\n")}\n\n` });
async function makeTodo(mail: Mail) {
  if (showingExamples()) return void (await te.toast("With your own mail, this makes a to-do."));
  const todo = await te.todos.add({ title: mail.line, description: `From ${mail.from.name || mail.from.address}: ${mail.subject}`, ...(mail.day ? { due_at: mail.day } : {}) });
  await te.toast("On your list");
  return todo.id;
}

function App() {
  const accounts = useData(() => call("accounts"), [], { accounts: (next: Account[]) => next });
  const [off, setOff] = useState<readonly string[]>([]);
  const shown = accounts.data?.filter((account) => account.on && !off.includes(account.id)).map((account) => account.id);
  const brief = useData(() => call("brief", off.length ? { accounts: shown } : undefined), [off.join()], { brief: true });
  const [depth, setDepth] = useKept<Depth>("depth", "glance");
  const [looking, setLooking] = useState<Progress | null>(null);
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<Mail[] | null>(null);
  const [open, setOpen] = useState<Mail | null>(null);
  // From a to-do or a finding: /tool/mail?open=<id>.
  const { open: asked } = useQuery();
  useEffect(() => {
    if (asked) void call("mail", { id: asked }).then((mail) => setOpen(mail), () => void te.toast("That mail isn't here any more."));
  }, [asked]);
  const [start, setStart] = useState("");
  const { picked, toggle, clear } = usePicked();
  const { run } = useDo();

  useEffect(() => te.on<Progress & Record<string, never>>("progress", (next) => setLooking(next.step === "done" ? null : next)), []);
  useEffect(() => {
    if (!query.trim()) return setFound(null);
    const timer = setTimeout(() => void call("search", { q: query.trim() }).then(setFound, (error) => void te.toast(message(error))), 250);
    return () => clearTimeout(timer);
  }, [query]);
  const now = brief.data;
  const all = useMemo(() => new Map([...(now?.groups.flatMap((group) => group.mails) ?? []), ...(found ?? [])].map((mail) => [mail.id, mail])), [now, found]);
  useEffect(() => te.visible([...all.values()].slice(0, 40).map((mail) => ({ kind: "item", id: mail.id, title: `${mail.from.name}: ${mail.subject}` }))), [all]);
  useEffect(() => {
    if (start && depth === "brief") document.getElementById(`group-${start}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [start, depth]);

  if (accounts.error) return <main class="te-page"><Problem text={accounts.error} onRetry={() => void accounts.load()} /></main>;
  if (accounts.data && !accounts.data.length) {
    return (
      <main class="te-page">
        <Empty icon="mail" title="Connect a mailbox">
          <p>It reads your mail and tells you what matters. Nothing is sent or deleted.</p>
          <Button kind="primary" onClick={() => void connect()}>Connect</Button>
        </Empty>
      </main>
    );
  }

  async function read(ids: string[], unread = false) {
    const changed = await run("read", () => call(unread ? "unread" : "read", { ids }), "Nothing changed.");
    if (!changed) return;
    setOpen((mail) => (mail && changed.includes(mail.id) ? { ...mail, unread } : mail));
    void brief.load();
    if (!changed.length) return;
    await te.toast(`${count(changed.length, "mail")} marked as ${unread ? "unread" : "read"}`, { undo: () => void call(unread ? "read" : "unread", { ids: changed }).then(brief.load) });
  }
  async function refresh() {
    setLooking({ step: "connecting", done: 0, total: 0, text: "Looking for new mail" });
    await run("refresh", () => call("refresh"), "Your mail wasn't checked.");
    setLooking(null);
    void brief.load();
  }
  const chosen = [...picked].flatMap((id) => all.get(id) ?? []);
  const use: Use = { open: setOpen, picked, toggle, account: (id) => accounts.data?.find((account) => account.id === id) };
  const trouble = accounts.data?.filter((account) => account.state === "problem") ?? [];

  return (
    <main class="te-page">
      <Bar>
        <DepthSwitch value={depth} onChange={(next) => { setStart(""); setDepth(next); }} />
        {(accounts.data?.length ?? 0) > 1 && (
          <div class="te-chips">
            {accounts.data!.map((account) => (
              <button key={account.id} type="button" class="te-float" aria-pressed={!off.includes(account.id)} title={account.address} onClick={() => setOff(off.includes(account.id) ? off.filter((id) => id !== account.id) : [...off, account.id])}>
                <i style={{ "--c": account.color }} /> {account.name}
              </button>
            ))}
          </div>
        )}
        <Gap />
        <label class="te-search te-float">
          <Icon name="search" size={18} />
          <input placeholder="Find a mail" aria-label="Find a mail" value={query} onInput={(event) => setQuery(event.currentTarget.value)} />
        </label>
        <Button kind="float" icon="repeat" aria-label="Check for new mail" busy={!!looking} onClick={() => void refresh()}><span class="te-wide">{looking ? looking.text : now ? `Checked ${when(now.at)}` : "Check now"}</span></Button>
        <IconButton class="te-float te-round" name="add" label="Add a mailbox" onClick={() => void connect()} />
      </Bar>
      {showingExamples() && <ExamplesNote onConnect={() => void connect()} />}
      {trouble.map((account) => (
        <div key={account.id} class="te-note" role="alert">
          <span><b>{account.name}</b>: {account.problem}</span>
          <Button onClick={() => void connect()}>Fix it</Button>
        </div>
      ))}

      {found ? (
        <section class="te-card mail-group">
          <header class="te-row"><h3>{found.length ? count(found.length, "mail") : "Nothing found"}</h3></header>
          <div class="mail-rows">{found.map((mail) => <Row key={mail.id} mail={mail} use={use} />)}</div>
        </section>
      ) : brief.error ? (
        <Problem text={brief.error} onRetry={() => void brief.load()} />
      ) : now === undefined ? (
        <Loading />
      ) : now === null ? (
        <Empty icon="mail" title={looking ? looking.text : "Ready for a first look"}>
          <p>{looking?.total ? `${looking.done} of ${looking.total}` : "It takes a minute or two. You can leave this page."}</p>
          {!looking && <Button kind="primary" onClick={() => void refresh()}>Look now</Button>}
        </Empty>
      ) : depth === "glance" ? (
        <Glance brief={now} use={use} onGroup={(id) => { setStart(id); setDepth("brief"); }} />
      ) : (
        <div class="te-stack">
          <section class="te-card te-head te-rise">
            <h2 class="te-title">{now.headline}</h2>
            {depth === "detail" && <p>{now.text}</p>}
          </section>
          {now.needs.length > 0 && (
            <div class="te-grid" style={{ "--min": "22rem" }}>
              <Needs mails={now.needs} use={use} />
            </div>
          )}
          <div class="te-flow">
            {now.groups.map((group, i) => (
              <GroupCard key={`${group.id}-${depth}`} group={group} use={use} detail={depth === "detail"} start={start === group.id} index={i + 3} />
            ))}
          </div>
        </div>
      )}

      <PickedBar count={chosen.length} onClear={clear}>
        <Button icon="chat" onClick={() => void talk(chosen).then(clear)}>Ask about them</Button>
        <Button icon="check" onClick={() => void read(chosen.map((mail) => mail.id)).then(clear)}>Mark as read</Button>
      </PickedBar>
      {open && <Reader key={open.id} mail={open} onClose={() => setOpen(null)} onRead={read} />}
    </main>
  );
}

page(App);
