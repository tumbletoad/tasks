// The desktop window's bridge (apps/desktop preload.ts), when the page runs in it: `signIn()` asks
// the window for a new sign-in, which the window's main process loads itself, `onOpen` hears a
// route a second start of the window asked for, and `scale` is the size the window shows
// everything at. In a browser there is none: there the browser's own zoom is the scale.

export interface WindowScale {
  /** The scales the window offers, smallest first, 1 among them. */
  readonly steps: readonly number[];
  readonly now: () => number;
  readonly set: (scale: number) => void;
  /** Hears a scale the window's keys or Ctrl and the wheel set; returns what stops it. */
  readonly onChange: (listener: (scale: number) => void) => () => void;
}

export interface Desktop {
  readonly signIn: () => void;
  readonly onOpen: (listener: (route: string) => void) => void;
  readonly scale: WindowScale;
}

function bridge(): Desktop | undefined {
  const value: unknown = (globalThis as { ttasksDesktop?: unknown }).ttasksDesktop;
  if (typeof value !== "object" || value === null) return undefined;
  const v = value as Record<string, unknown>;
  if (typeof v["signIn"] !== "function" || typeof v["onOpen"] !== "function") return undefined;
  if (typeof v["scale"] !== "object" || v["scale"] === null) return undefined;
  return value as Desktop;
}

export const desktop: Desktop | undefined = bridge();
