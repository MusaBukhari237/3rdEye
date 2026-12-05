import { Button, Icon, Logo, message, page, server, setExamples, SetupPage, Steps, te, useData, useDo, Ways } from "@thirdeye/tool-ui";
import { useState } from "preact/hooks";
import type { Methods, Provider } from "../types.ts";

const call = server<Methods>();

function Setup() {
  const accounts = useData(() => call("accounts"), [], { accounts: true });
  const [address, setAddress] = useState("");
  const [provider, setProvider] = useState<Provider | null>(null);
  const [password, setPassword] = useState("");
  const [host, setHost] = useState("");
  const [port, setPort] = useState("993");
  const [own, setOwn] = useState(false);
  const [problem, setProblem] = useState("");
  const { busy, run } = useDo();

  async function look(event: Event) {
    event.preventDefault();
    setProblem("");
    const next = await run("guess", () => call("accounts.guess", { address: address.trim() }));
    if (!next) return;
    setProvider(next);
    setHost(next.host);
    setPort(String(next.port || 993));
    setOwn(!next.host);
  }
  async function add(event: Event) {
    event.preventDefault();
    setProblem("");
    await run("add", async () => {
      try {
        await call("accounts.add", { address: address.trim(), password: password.trim(), ...(own ? { host: host.trim(), port: Number(port) } : {}) });
        await setExamples(false);
        setProvider(null);
        setAddress("");
        setPassword("");
        await accounts.load();
      } catch (error) {
        setProblem(message(error));
      }
    });
  }
  const have = accounts.data ?? [];

  if (provider) {
    return (
      <SetupPage title={provider.sign_in === "app-password" ? `${provider.name} gives you a password just for this` : `Sign in to ${provider.name}`}>
        {provider.sign_in === "not-possible" ? (
          <>
            <p class="te-muted setup-p">{provider.note}</p>
            <div class="setup-end">
              <Button kind="primary" onClick={() => setProvider(null)}>Use another address</Button>
            </div>
          </>
        ) : (
          <form onSubmit={add}>
            {provider.steps.length > 0 && <Steps steps={provider.steps} />}
            {provider.link && (
              <a class="te-btn setup-link" href={provider.link} target="_blank" rel="noreferrer">Open that page <Icon name="open" size={16} /></a>
            )}
            <label class="setup-field">
              {provider.sign_in === "app-password" ? "Paste the password it gave you" : `Password for ${address}`}
              <input class="te-field" type="password" autoComplete="off" required value={password} onInput={(event) => setPassword(event.currentTarget.value)} />
            </label>
            {own ? (
              <div class="setup-server">
                <label class="setup-field">Mail server (IMAP)<input class="te-field" required placeholder="imap.example.com" value={host} onInput={(event) => setHost(event.currentTarget.value)} /></label>
                <label class="setup-field">Port<input class="te-field" inputMode="numeric" required value={port} onInput={(event) => setPort(event.currentTarget.value)} /></label>
              </div>
            ) : (
              <button type="button" class="setup-quiet" onClick={() => setOwn(true)}>Use another mail server</button>
            )}
            {problem && <p role="alert" class="setup-problem">{problem}</p>}
            <div class="setup-end">
              <Button onClick={() => setProvider(null)}>Back</Button>
              <Button kind="primary" type="submit" busy={busy === "add"}>{busy === "add" ? "Signing in" : "Connect"}</Button>
            </div>
            <p class="te-muted te-small setup-safe"><Icon name="shield" size={16} /> The password stays locked on this computer. Mail is only read.</p>
          </form>
        )}
      </SetupPage>
    );
  }
  return (
    <SetupPage title={have.length ? "Add another, or have a look" : "Which mailbox should it read?"}>
      {have.map((account) => (
        <div key={account.id} class="te-item te-tile setup-have">
          <Logo name={account.address} />
          <div><b>{account.name || account.address}</b><p>{account.problem || [account.address, account.through].filter(Boolean).join(", through ")}</p></div>
          <Button onClick={() => void run(account.id, async () => {
            if (await te.confirm({ title: `Disconnect ${account.address}?`, body: "Your mail stays where it is.", yes: "Disconnect" })) { await call("accounts.remove", { id: account.id }); await accounts.load(); }
          })}>Disconnect</Button>
        </div>
      ))}
      <Ways get={() => call("ways")} use={(way) => call("accounts.addWay", { way })} onUsed={() => void setExamples(false).then(accounts.load)} />
      <p class="te-muted te-small">To use Gmail or Outlook through Composio, connect it in <button type="button" class="setup-quiet" onClick={() => void te.open("/settings#apps")}>Settings → Apps</button>, then choose the mailbox here.</p>
      <form onSubmit={look}>
        <label class="setup-field">
          {have.length ? "Another address" : "Your email address"}
          <input class="te-field" type="email" autoComplete="off" autoFocus required placeholder="you@example.com" value={address} onInput={(event) => setAddress(event.currentTarget.value)} />
        </label>
        <div class="setup-logos" aria-hidden="true">{["gmail.com", "icloud.com", "yahoo.com", "fastmail.com", "zoho.com"].map((name) => <Logo key={name} name={name} size={2.25} />)}<span>and your own domain</span></div>
        <div class="setup-end">
          {have.length ? (
            <Button onClick={() => void te.setupDone()}>I&apos;m done</Button>
          ) : (
            <Button onClick={() => void run("demo", async () => { await setExamples(true); await te.setupDone(); })}>Look around first</Button>
          )}
          <Button kind="primary" type="submit" busy={busy === "guess"}>Next</Button>
        </div>
      </form>
    </SetupPage>
  );
}

page(Setup);
