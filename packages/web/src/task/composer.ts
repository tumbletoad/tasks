// The seam between a task's composer and the rest of the page: "click-to-ask". The composer's draft
// and its note on their way are kept in the browser with the other unsent words (unsent.ts).
//
// An agent-only field asks through `askFor`: the request's stub ("Change the brief: ") goes into
// the task's draft after what the person had written there, on a line of its own, and the field
// takes focus. A run that ended with an error puts its request back the same way (`askAgain`), so
// the person sends it with another agent. Nothing is sent until the person acts.
import type { AskField } from "../row/actions.ts";

/** A request for the task's composer: a field's stub, or a run's words again. */
export type Ask = { readonly space: string; readonly task: string } & (
  { readonly field: AskField } | { readonly words: string }
);

const listeners = new Set<(ask: Ask) => void>();

/** The composer of a task listens for requests to ask an agent. */
export function onAsk(listener: (ask: Ask) => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** An agent-only field was clicked: the task's composer starts a request for an agent. */
export function askFor(space: string, task: string, field: AskField): void {
  for (const listener of listeners) listener({ space, task, field });
}

/** A run's request goes back into the task's composer, to send again. */
export function askAgain(space: string, task: string, words: string): void {
  for (const listener of listeners) listener({ space, task, words });
}
