/** Bills and subscriptions. The owner adds them, or it finds them in Mail when that tool is there. */
export interface Methods {
  /** `rates`: to show a total in one currency. */
  state(): State;
  add(input: BillInput): Bill;
  update(input: { id: string } & Partial<BillInput> & { state?: Bill["state"] }): Bill;
  remove(input: { id: string }): Bill;
  /** Paid this time: moves to the next date. */
  paid(input: { id: string; day?: string }): Bill;
  /** Reads a picture or PDF of a bill, or words like "netflix 12 dollars every month". */
  read(input: { text?: string; file?: string }): BillInput;
  /** Suggestions from mail the owner hasn't decided about. */
  "found.answer"(input: { id: string; add: boolean }): State;
  look(): void;
}
/** ctx.emit: "state" (State) */
export interface BillInput { name: string; amount: number; currency: string; every: "once" | "week" | "month" | "quarter" | "year"; next: string; category: Bill["category"]; domain?: string; auto?: boolean; notes?: string }
export interface Bill extends BillInput {
  id: string; category: "home" | "apps" | "fun" | "work" | "insurance" | "phone" | "health" | "loans" | "other";
  state: "active" | "paused" | "ended"; domain: string; auto: boolean; notes: string;
  history: { day: string; amount: number }[];
  /** "Went up from 10 to 12", "Trial ends tomorrow", "You have two of these". */
  note: string;
}
export interface State {
  currency: string; bills: Bill[]; month: number; year: number; left_this_month: number; rates: Record<string, number>;
  months: { month: string; total: number }[]; by_category: { category: Bill["category"]; month: number }[];
  found: (BillInput & { id: string; why: string })[]; mail: boolean;
}
