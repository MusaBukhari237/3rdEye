import { Button, hours, page, server, te, useData, useDo } from "@thirdeye/tool-ui";
import type { Methods, Run, State } from "../types.ts";
import { demo } from "./demo.ts";
import { clockText, useLeft } from "./timer.ts";

const call = server<Methods>(demo);

function Running({ run }: { run: Run }) {
  const left = useLeft(run);
  return (
    <button type="button" class="w-focus" onClick={() => void te.open("/tool/focus")}>
      <b class="fo-clock">{clockText(left)}</b>
      <span class="te-clip">{run.title || "Focus"}</span>
    </button>
  );
}

function Widget() {
  const { data, error, load } = useData(() => call("state"), [], { state: (next: State) => next });
  const { busy, run } = useDo();
  if (error) return <p>{error}</p>;
  if (!data) return <div class="te-skeleton" />;
  if (data.run) return <Running run={data.run} />;
  const minutes = data.last_minutes || 25;
  return (
    <div class="w-focus">
      <b class="fo-clock">{minutes}</b>
      <Button kind="primary" icon="play" busy={!!busy} onClick={() => void run("start", () => call("start", { minutes }).then(load))}>Start</Button>
      <span class="te-muted te-small">{hours(data.today)} today</span>
    </div>
  );
}

page(Widget);
