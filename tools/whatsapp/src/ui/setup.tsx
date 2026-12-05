import { Avatar, Button, page, Segmented, server, setExamples, SetupPage, Steps, te, useData, useDo } from "@thirdeye/tool-ui";
import { useEffect, useMemo, useState } from "preact/hooks";
import qrcode from "qrcode-generator";
import type { Link, Methods } from "../types.ts";

const call = server<Methods>();

/** Round dots, so it looks like WhatsApp's own. */
function Code({ text }: { text: string }) {
  const { size, dots } = useMemo(() => {
    const code = qrcode(0, "M");
    code.addData(text);
    code.make();
    const size = code.getModuleCount();
    const corner = (x: number, y: number) => (x < 7 || x >= size - 7) && y < 7 || x < 7 && y >= size - 7;
    let dots = "";
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (code.isDark(y, x) && !corner(x, y)) dots += `M${x + 0.5} ${y + 0.5}h0`;
    return { size, dots };
  }, [text]);
  const corners = [[0, 0], [size - 7, 0], [0, size - 7]] as const;
  return (
    <svg class="link-code" viewBox={`-2 -2 ${size + 4} ${size + 4}`} role="img" aria-label="Code to scan with your phone">
      <path d={dots} stroke="#06281a" stroke-width="0.94" stroke-linecap="round" />
      {corners.map(([x, y]) => (
        <g key={`${x}-${y}`}>
          <rect x={x + 0.5} y={y + 0.5} width="6" height="6" rx="1.9" fill="none" stroke="#06281a" />
          <rect x={x + 2} y={y + 2} width="3" height="3" rx="0.95" fill="#0a9155" />
        </g>
      ))}
    </svg>
  );
}

function Setup() {
  const accounts = useData(() => call("accounts"), [], { accounts: true });
  const [link, setLink] = useState<Link | null>(null);
  const { busy, run } = useDo();
  useEffect(() => te.on<Link & Record<string, never>>("link", (next) => {
    setLink((old) => (old && old.id === next.id ? next : old));
    if (next.state === "linked") void setExamples(false).then(accounts.load);
  }), []);
  // Leaving the page shouldn't keep a code open.
  useEffect(() => () => void (link && link.state === "waiting" && call("link.stop", { id: link.id }).catch(() => {})), [link?.id]);

  const start = () => run("link", async () => {
    const { id } = await call("link.start", {});
    setLink((old) => (old?.id === id ? old : { id, state: "waiting", qr: "", problem: "", account_id: "" }));
  }, "The code didn't load.");

  if (link && link.state !== "linked") {
    const over = link.state === "expired" || link.state === "failed";
    return (
      <SetupPage title={link.state === "scanned" ? "Got it. One moment" : over ? "That code is too old" : "Scan this with your phone"}>
        <div class="link">
          <div class="link-box" data-dim={link.state !== "waiting"}>
            {link.qr && !over ? <Code text={link.qr} /> : <span class="te-spin" hidden={over} />}
            {over && <Button kind="primary" onClick={() => void start()}>New code</Button>}
          </div>
          <div>
            {link.problem && <p role="alert" class="setup-problem">{link.problem}</p>}
            {link.state === "scanned" ? <p class="te-muted">Your phone sends the last chats over. Keep it on and near you.</p> : (
              <Steps steps={[<>Open <b>WhatsApp</b> on your phone</>, <>Go to <b>Settings</b>, then <b>Linked devices</b></>, <>Tap <b>Link a device</b> and point it here</>]} />
            )}
          </div>
        </div>
        <div class="setup-end"><Button onClick={() => { void call("link.stop", { id: link.id }).catch(() => {}); setLink(null); }}>Back</Button></div>
      </SetupPage>
    );
  }
  const have = accounts.data ?? [];
  return (
    <SetupPage title={have.length ? "Your phones" : "It reads for you."}>
      {!have.length && (
        <ul class="link-facts">
          <li>Nobody sees that you read their message here</li>
          <li>It never sends anything by itself. Your AIs only send if you allow it for a number, and ask you each time</li>
          <li>Any chat can be left out</li>
        </ul>
      )}
      {have.map((account) => (
        <div key={account.id} class="te-item te-tile setup-have">
          <Avatar name={account.name || account.phone} />
          <div><b>{account.name || account.phone}</b><p>{account.problem || account.phone}</p>
            <div class="setup-ai">
              <span>Your AIs may</span>
              <Segmented label={`What AIs may do with ${account.name || account.phone}`} value={account.ai ?? "read"} onChange={(ai) => void run(account.id, async () => { await call("accounts.update", { id: account.id, ai }); await accounts.load(); })}
                options={[{ value: "off", label: "Not use it" }, { value: "read", label: "Read" }, { value: "send", label: "Read and send" }]} />
            </div>
          </div>
          <Button onClick={() => void run(account.id, async () => {
            if (!(await te.confirm({ title: `Unlink ${account.name || account.phone}?`, body: "Its chats are forgotten here. Your phone keeps everything.", yes: "Unlink" }))) return;
            await call("accounts.remove", { id: account.id });
            await accounts.load();
          })}>Unlink</Button>
        </div>
      ))}
      <div class="setup-end">
        {have.length ? <Button onClick={() => void te.setupDone()}>I&apos;m done</Button> : <Button onClick={() => void run("demo", async () => { await setExamples(true); await te.setupDone(); })}>Look around first</Button>}
        <Button kind="primary" busy={busy === "link"} onClick={() => void start()}>{have.length ? "Link another" : "Link my phone"}</Button>
      </div>
      {!have.length && <p class="te-muted te-small link-note">WhatsApp has no official door for personal apps, so this links like WhatsApp Web does. Use it for your own chats only.</p>}
    </SetupPage>
  );
}

page(Setup);
