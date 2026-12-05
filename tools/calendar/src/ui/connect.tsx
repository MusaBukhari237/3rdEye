import { Button, Logo, message, Segmented, type server, setExamples, Steps, te, useData, useDo, Ways } from "@thirdeye/tool-ui";
import { useState } from "preact/hooks";
import type { Methods } from "../types.ts";

const HOW = {
  google: { name: "Google", logo: "googlecalendar", link: "https://calendar.google.com/calendar/u/0/r/settings", steps: ["Open Google Calendar's settings on a computer", "Click your calendar's name on the left", "Scroll to “Secret address in iCal format” and copy it"] },
  apple: { name: "Apple", logo: "apple", link: "https://www.icloud.com/calendar", steps: ["Open the Calendar app and click the share sign next to a calendar", "Turn on “Public calendar”", "Copy the link"] },
  outlook: { name: "Outlook", logo: "outlook", link: "https://outlook.live.com/calendar/0/options/calendar/SharedCalendars", steps: ["Open Outlook's calendar settings, then “Shared calendars”", "Under “Publish a calendar” choose yours and “Can view all details”", "Publish, then copy the ICS link"] },
};

/** Your calendars, and a new one by its private link. Used in set-up and from the page. */
export function Connect({ call }: { call: ReturnType<typeof server<Methods>> }) {
  const { data, load } = useData(() => call("calendars"), [], { events: true });
  const [from, setFrom] = useState<keyof typeof HOW>("google");
  const [url, setUrl] = useState("");
  const [problem, setProblem] = useState("");
  const { busy, run } = useDo();
  const how = HOW[from];
  const others = data?.filter((item) => item.kind !== "mine") ?? [];
  return (
    <div class="con">
      {others.map((item) => (
        <div key={item.id} class="te-item te-tile">
          <Logo name={item.kind === "other" ? item.name : HOW[item.kind as "google"].logo} size={2.5} />
          <div><b>{item.name}</b>{item.problem && <p>{item.problem}</p>}</div>
          <input type="color" aria-label={`Colour of ${item.name}`} value={item.color} onChange={(event) => void call("calendars.update", { id: item.id, color: event.currentTarget.value }).then(load)} />
          <Button onClick={() => void run(item.id, async () => { await call("calendars.remove", { id: item.id }); await load(); })}>Remove</Button>
        </div>
      ))}
      <Ways get={() => call("ways")} use={(way) => call("calendars.addWay", { way })} onUsed={() => void setExamples(false).then(load)} or="or with a private link" />
      <Segmented label="Where is it?" value={from} onChange={setFrom} options={Object.entries(HOW).map(([value, item]) => ({ value: value as keyof typeof HOW, label: item.name }))} />
      <Steps steps={how.steps} />
      <form
        onSubmit={(event) => {
          event.preventDefault();
          setProblem("");
          void run("add", async () => {
            try {
              await call("calendars.add", { url: url.trim() });
              await setExamples(false);
              setUrl("");
              await load();
              await te.toast("Connected");
            } catch (error) {
              setProblem(message(error));
            }
          });
        }}
      >
        <input class="te-field" required placeholder="Paste the link here" aria-label="The calendar's link" value={url} onInput={(event) => setUrl(event.currentTarget.value)} />
        {problem && <p role="alert" class="con-problem">{problem}</p>}
        <div class="con-end">
          <a class="te-btn" href={how.link} target="_blank" rel="noreferrer">Open {how.name}</a>
          <Button type="submit" kind="primary" busy={busy === "add"}>Connect</Button>
        </div>
      </form>
      <p class="te-muted te-small">The link can only be read with. Keep it to yourself, like a key.</p>
    </div>
  );
}
