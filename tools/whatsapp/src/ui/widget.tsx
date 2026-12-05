import { ago, Avatar, page, server, te, useData } from "@thirdeye/tool-ui";
import type { Methods } from "../types.ts";
import { demo } from "./demo.ts";

const call = server<Methods>(demo);

function Widget() {
  const { data: brief, error } = useData(() => call("brief"), [], { brief: true });
  if (error) return <p class="w-line">{error}</p>;
  if (brief === undefined) return <div class="te-skeleton w-line" />;
  if (!brief) return <p class="w-line">Nothing read yet.</p>;
  return (
    <>
      <p class="w-line">{brief.headline}</p>
      {brief.needs.slice(0, 2).map(({ chat, line }) => (
        <button key={chat.id} type="button" class="te-item w-item" onClick={() => void te.open("/tool/whatsapp")}>
          <Avatar name={chat.name} src={chat.picture} size={2} />
          <div><b>{chat.name}</b><p>{line}</p></div>
          <time>{ago(chat.last_at)}</time>
        </button>
      ))}
    </>
  );
}

page(Widget);
