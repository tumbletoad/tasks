// The desktop window's bridge (apps/desktop preload.ts), when the page runs in it: `signIn()` asks
// the window for a new sign-in, which the window's main process loads itself, and `onOpen` hears
// a route a second start of the window asked for. In a browser there is none.

export interface Desktop {
  readonly signIn: () => void;
  readonly onOpen: (listener: (route: string) => void) => void;
}

function bridge(): Desktop | undefined {
  const value: unknown = (globalThis as { ttasksDesktop?: unknown }).ttasksDesktop;
  if (typeof value !== "object" || value === null) return undefined;
  const v = value as Record<string, unknown>;
  if (typeof v["signIn"] !== "function" || typeof v["onOpen"] !== "function") return undefined;
  return value as Desktop;
}

export const desktop: Desktop | undefined = bridge();
