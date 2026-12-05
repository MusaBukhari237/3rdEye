import { page, server, te, useData } from "@thirdeye/tool-ui";
import type { Methods } from "../types.ts";
import { demo } from "./demo.ts";

const call = server<Methods>(demo);

function Widget() {
  const { data, error } = useData(() => call("recall"), [], { changed: true });
  if (error) return <p class="w-lib">{error}</p>;
  if (!data) return <div class="te-skeleton" />;
  const item = data[0];
  return (
    <button type="button" class="w-lib" onClick={() => void te.open("/tool/library")}>
      {item?.card ? (
        <>
          <b>{item.card.use || item.card.summary}</b>
          <span class="te-muted te-clip">{item.source?.title}</span>
        </>
      ) : (
        <b>Send it something to read</b>
      )}
    </button>
  );
}

page(Widget);
