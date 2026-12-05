import { Button, Logo, message, page, server, setExamples, SetupPage, Sheet, Steps, te, useData, useDo } from "@thirdeye/tool-ui";
import { useState } from "preact/hooks";
import type { Methods } from "../types.ts";

const call = server<Methods>();
const NAMES: Record<string, string> = { "x.com": "X", "reddit.com": "Reddit", "medium.com": "Medium", "substack.com": "Substack", "linkedin.com": "LinkedIn", "instagram.com": "Instagram", "facebook.com": "Facebook", "tiktok.com": "TikTok", "nytimes.com": "New York Times", "youtube.com": "YouTube" };
const nameOf = (site: string) => NAMES[site] ?? site;

/** Lending it your sign-in for one site, by way of a small file from your own browser. */
function SignIn({ site, active, onClose }: { site: string; active: boolean; onClose: () => void }) {
  const [cookies, setCookies] = useState("");
  const [url, setUrl] = useState("");
  const [problem, setProblem] = useState("");
  const { busy, run } = useDo();
  const name = nameOf(site);
  return (
    <Sheet label={`Read ${name} as you`} onClose={onClose}>
      <Steps
        steps={[
          <>Open <a href={`https://${site}`} target="_blank" rel="noreferrer">{name}</a> in your browser and make sure you are signed in</>,
          <>Add the free extension <a href="https://chromewebstore.google.com/detail/get-cookiestxt-locally/cclelndahbckbenkjhflpdbgdldlbecc" target="_blank" rel="noreferrer">Get cookies.txt LOCALLY</a>, click it on that page, then “Copy”</>,
          <>Paste it here</>,
        ]}
      />
      <form onSubmit={(event) => {
        event.preventDefault();
        setProblem("");
        void run("save", async () => {
          try {
            await call("setSession", { site, cookies, url: url.trim() });
            onClose();
          } catch (error) {
            setProblem(message(error));
          }
        });
      }}>
        <textarea class="te-field lib-cookies" rows={4} required spellcheck={false} aria-label="What you copied" placeholder="# Netscape HTTP Cookie File" value={cookies} onInput={(event) => setCookies(event.currentTarget.value)} />
        <label class="setup-field">A link there that only you can open, to try it<input class="te-field" type="url" required placeholder={`https://${site}/…`} value={url} onInput={(event) => setUrl(event.currentTarget.value)} /></label>
        {problem && <p role="alert" class="setup-problem">{problem}</p>}
        <div class="setup-end">
          {active && <Button onClick={() => void run("clear", () => call("clearSession", { site }).then(onClose))}>Forget it</Button>}
          <Button type="submit" kind="primary" busy={busy === "save"}>{busy === "save" ? "Trying it" : "Save"}</Button>
        </div>
      </form>
      <p class="te-muted te-small">It stays locked on this computer and is only sent to {name}. When it runs out, you get a to-do.</p>
    </Sheet>
  );
}

function Setup() {
  const { data, load } = useData(() => call("sessions"));
  const items = useData(() => call("list", {}));
  const [links, setLinks] = useState("");
  const [site, setSite] = useState("");
  const { busy, run } = useDo();
  const first = items.data && !items.data.rows.length;
  const done = () => run("done", async () => {
    if (links.trim()) await call("add", { links });
    await setExamples(false);
    await te.setupDone();
  });
  return (
    <SetupPage title={first ? "Send it something to read" : "Sites that know you"}>
      {first && (
        <>
          <p class="te-muted setup-p">Articles, videos, posts, papers, code. It reads them and keeps the ideas in your memory.</p>
          <textarea class="te-field lib-first" rows={4} autoFocus aria-label="Links" placeholder={"Paste a few links you always wanted to read"} value={links} onInput={(event) => setLinks(event.currentTarget.value)} />
        </>
      )}
      {data && data.length > 0 && (
        <>
          <h3 class="lib-sites-h">{first ? "Some sites only open when you are signed in" : "It reads these as you"}</h3>
          <div class="lib-sites">
            {data.map((item) => (
              <button key={item.site} type="button" class="te-tile" data-on={item.active} data-bad={item.problem} onClick={() => setSite(item.site)}>
                <Logo name={item.site} size={2} /> <span class="te-clip">{nameOf(item.site)}</span>
                <small>{item.problem ? "Ran out" : item.active ? "On" : ""}</small>
              </button>
            ))}
          </div>
        </>
      )}
      <div class="setup-end">
        {first && <Button onClick={() => void setExamples(true).then(te.setupDone)}>Look around first</Button>}
        <Button kind="primary" busy={busy === "done"} onClick={() => void done()}>{first && links.trim() ? "Start reading" : "Done"}</Button>
      </div>
      {site && <SignIn key={site} site={site} active={!!data?.find((item) => item.site === site)?.active} onClose={() => { setSite(""); void load(); }} />}
    </SetupPage>
  );
}

page(Setup);
