import { ago, Avatar, Logo, page, server, te, useData } from "@thirdeye/tool-ui";
import type { Methods } from "../types.ts";
import { demo } from "./demo.ts";

const call = server<Methods>(demo);

function Widget() {
  const { data: brief, error } = useData(() => call("brief"), [], { brief: true });
  if (error) return <p class="te-muted">{error}</p>;
  if (brief === undefined) return <div class="te-skeleton" />;
  if (!brief) return <p class="te-muted">Nothing read yet.</p>;
  return (
    <>
      <p class="w-line">{brief.headline}</p>
      {brief.needs.slice(0, 2).map((mail) => (
        <button key={mail.id} type="button" class="te-item w-item" onClick={() => void te.open("/tool/mail")}>
          {mail.from.domain ? <Logo name={mail.from.domain} size={2} /> : <Avatar name={mail.from.name} size={2} />}
          <div>
            <b>{mail.from.name}</b>
            <p>{mail.line}</p>
          </div>
          <time>{ago(mail.at)}</time>
        </button>
      ))}
    </>
  );
}

page(Widget);
