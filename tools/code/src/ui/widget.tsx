import { count, page, server, te, useData, when } from "@thirdeye/tool-ui";
import type { Methods, State } from "../types.ts";
import { demo } from "./demo.ts";

const call = server<Methods>(demo);

function Widget() {
  const { data, error } = useData(() => call("state"), [], { state: (next: State) => next });
  if (error) return <p>{error}</p>;
  if (!data) return <div class="te-skeleton" />;
  const first = data.needs[0];
  return (
    <button type="button" class="w-code" onClick={() => void te.open("/tool/code")}>
      <i class="cw-dot" data-up={!data.needs.some((need) => need.kind === "down" || need.kind === "failed")} />
      <b>{first ? first.title : "All good"}</b>
      <span class="te-muted te-small">{data.needs.length > 1 ? `And ${count(data.needs.length - 1, "more thing", "more things")}` : `${count(data.sites.length, "site")}, checked ${when(data.at)}`}</span>
    </button>
  );
}

page(Widget);
