import { Logo, page, server, te, useData } from "@thirdeye/tool-ui";
import type { Ends, Methods } from "../types.ts";
import { demo } from "./demo.ts";

const call = server<Methods>(demo);

function Widget() {
  const { data, error } = useData(() => call("ends"), [], { ends: (next: Ends) => next });
  if (error) return <p class="w-line">{error}</p>;
  if (!data) return <div class="te-skeleton w-line" />;
  const open = data.ends.filter((end) => end.state === "open");
  return (
    <>
      <p class="w-line">{open.length ? data.headline : "Everything is read and finished."}</p>
      {open.slice(0, 2).map((end) => (
        <button key={end.id} type="button" class="te-item w-item" onClick={() => void te.open("/tool/ai-chats")}>
          <Logo name={end.app} size={2} />
          <div><b>{end.title}</b><p>{end.line}</p></div>
        </button>
      ))}
    </>
  );
}

page(Widget);
