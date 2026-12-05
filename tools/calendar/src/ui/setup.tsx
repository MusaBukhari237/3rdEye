import { Button, page, server, setExamples, SetupPage, te, useData } from "@thirdeye/tool-ui";
import type { Methods } from "../types.ts";
import { Connect } from "./connect.tsx";

const call = server<Methods>();

function Setup() {
  const { data } = useData(() => call("calendars"), [], { events: true });
  const any = data?.some((item) => item.kind !== "mine");
  return (
    <SetupPage title="Bring your calendar">
      <Connect call={call} />
      <div class="con-end con-last">
        {!any && <Button onClick={() => void setExamples(true).then(te.setupDone)}>Look around first</Button>}
        <Button onClick={() => void te.setupDone()}>{any ? "I'm done" : "Start with an empty one"}</Button>
      </div>
    </SetupPage>
  );
}

page(Setup);
