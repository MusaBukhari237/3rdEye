export interface Methods {
  state(): State;
  start(input: { minutes: number; todo_id?: string; title?: string }): State;
  pause(): State;
  resume(): State;
  /** finished: the time was up or the owner was done. */
  stop(input: { finished: boolean; note?: string }): State;
}
/** ctx.emit: "state" (State) */
export interface Run { id: string; title: string; todo_id: string; minutes: number; started: string; /** Set while paused. */ paused_at: string; /** Milliseconds paused so far. */ paused_ms: number }
export interface State { run: Run | null; today: number; week: { day: string; minutes: number }[]; streak: number; recent: { id: string; title: string; minutes: number; at: string; finished: boolean; note: string }[]; last_minutes: number }
