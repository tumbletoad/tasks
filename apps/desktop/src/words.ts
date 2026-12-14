// The window says what the page says, from the page's own catalogue: the status page and the page's
// bar cannot tell a person two things. The window uses only messages with plain `{name}` values.
import { CLI_NAME, PRODUCT_NAME } from "@ttasks/brand";
import catalogue from "@ttasks/web/messages" with { type: "json" };

/** The messages the window shows. */
export const WINDOW_WORDS = [
  "app.windowUpdated",
  "app.startAgain",
  "app.installed",
  "window.copyLink",
] as const;
export type WindowWord = (typeof WINDOW_WORDS)[number];

const BRAND: Readonly<Record<string, string>> = { product: PRODUCT_NAME, cli: CLI_NAME };

export function say(id: WindowWord, values: Readonly<Record<string, string>> = {}): string {
  const all = { ...BRAND, ...values };
  return catalogue[id].replace(/\{(\w+)\}/g, (_, name: string) => all[name] ?? "");
}
