import { clock, dayOf, page, server, te, useData } from "@thirdeye/tool-ui";
import type { Methods } from "../types.ts";
import { demo } from "./demo.ts";

const call = server<Methods>(demo);

function Widget() {
  const { data, error } = useData(() => call("events", { from: dayOf(), to: dayOf() }), [], { events: true });
  if (error) return <p>{error}</p>;
  if (!data) return <div class="te-skeleton" />;
  const list = data.filter((event) => event.all_day || Date.parse(event.end) > Date.now()).sort((a, b) => Number(b.all_day) - Number(a.all_day) || a.start.localeCompare(b.start));
  return (
    <div class="w-day cal-list">
      {list.slice(0, 7).map((event) => (
        <button key={event.id} type="button" class="te-item" onClick={() => void te.open("/tool/calendar")}>
          <i style={{ "--c": event.color }} />
          <div><b>{event.title}</b><p>{event.all_day ? "Today" : `${clock(event.start)}${event.ready ? `, ${event.ready}` : ""}`}</p></div>
        </button>
      ))}
      {!list.length && <p class="te-muted w-none">Nothing else planned today.</p>}
    </div>
  );
}

page(Widget);
