// The words a person typed into the capture and has not sent yet, kept per pairing in the app's
// storage from the first key, so they outlast Android closing the app. Sending them clears them:
// by then the outbox holds them.
import type { Keep } from "./outbox.ts";

const DRAFTS = "drafts";

/** The pairing a draft belongs to: the computer's pin and the space. */
interface Pairing {
  readonly pin: string;
  readonly space: { readonly id: string };
}

const keyOf = (pairing: Pairing) => `${pairing.pin} ${pairing.space.id}`;

function drafts(keep: Keep): Record<string, unknown> {
  try {
    const value = JSON.parse(keep.read(DRAFTS) ?? "{}") as unknown;
    return typeof value === "object" && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

/** The pairing's unsent words, or none. */
export function keptDraft(keep: Keep, pairing: Pairing): string {
  const text = drafts(keep)[keyOf(pairing)];
  return typeof text === "string" ? text : "";
}

/** Keeps the pairing's unsent words; none clears them. */
export function keepDraft(keep: Keep, pairing: Pairing, text: string): void {
  const all = drafts(keep);
  if (text === "") Reflect.deleteProperty(all, keyOf(pairing));
  else all[keyOf(pairing)] = text;
  keep.write(DRAFTS, JSON.stringify(all));
}
