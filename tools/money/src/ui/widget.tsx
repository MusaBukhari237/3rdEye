import { dayName, Logo, money, page, server, te, useData } from "@thirdeye/tool-ui";
import type { Methods, State } from "../types.ts";
import { demo } from "./demo.ts";

const call = server<Methods>(demo);

function Widget() {
  const { data, error } = useData(() => call("state"), [], { state: (next: State) => next });
  if (error) return <p>{error}</p>;
  if (!data) return <div class="te-skeleton" />;
  const next = data.bills.filter((bill) => bill.state === "active").sort((a, b) => a.next.localeCompare(b.next));
  return (
    <div class="w-next">
      {next.slice(0, 3).map((bill) => (
        <button key={bill.id} type="button" class="te-item w-item" onClick={() => void te.open("/tool/money")}>
          <Logo name={bill.domain || bill.name} size={2} />
          <div><b>{bill.name}</b><p>{dayName(bill.next)}</p></div>
          <strong>{money(bill.amount, bill.currency, 0)}</strong>
        </button>
      ))}
      {!next.length && <button type="button" class="te-item w-item" onClick={() => void te.open("/tool/money")}>Add your first bill</button>}
    </div>
  );
}

page(Widget);
