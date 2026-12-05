/** One stream of events for the whole app. Anything that changes data says so here. */
import { EventEmitter } from "node:events";
import type { LiveEvent } from "@thirdeye/contract/live";

export class Live {
  private readonly emitter = new EventEmitter().setMaxListeners(0);

  emit(event: LiveEvent): void {
    this.emitter.emit("event", event);
  }

  changed(what: Extract<LiveEvent, { type: "changed" }>["what"]): void {
    this.emit({ type: "changed", what });
  }

  subscribe(listener: (event: LiveEvent) => void): () => void {
    this.emitter.on("event", listener);
    return () => this.emitter.off("event", listener);
  }
}
