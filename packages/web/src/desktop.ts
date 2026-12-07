// The desktop window's bridge (apps/desktop preload.ts), when the page runs in it: `signIn()` asks
// the window for a new sign-in, which the window's main process loads itself, `restart()` starts the
// window again as the installed version, `onOpen` hears a route a second start of the window asked
// for, `onSettings` hears the app menu's Settings… (Command-comma on a Mac), `onNotOpened` hears a
// link the system refused to open and the system's reason ("" when it gave none), `scale` is the
// size the window shows everything at, and `build` is the window's own build, which Settings >
// About names. In a browser there is none: there the browser's own zoom is the scale.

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
  readonly restart: () => void;
  readonly onOpen: (listener: (route: string) => void) => void;
  readonly onSettings: (listener: () => void) => void;
  /** Returns what stops it. */
  readonly onNotOpened: (listener: (address: string, why: string) => void) => () => void;
  readonly scale: WindowScale;
  /** Null when the window could not say. */
  readonly build: { readonly version: string; readonly build: string } | null;
}

function bridge(): Desktop | undefined {
  const value: unknown = (globalThis as { ttasksDesktop?: unknown }).ttasksDesktop;
  if (typeof value !== "object" || value === null) return undefined;
  const v = value as Record<string, unknown>;
  for (const name of ["signIn", "restart", "onOpen", "onSettings", "onNotOpened"]) {
    if (typeof v[name] !== "function") return undefined;
  }
  if (typeof v["scale"] !== "object" || v["scale"] === null) return undefined;
  const build = v["build"] as Record<string, unknown> | null | undefined;
  const known =
    typeof build === "object" &&
    build !== null &&
    typeof build["version"] === "string" &&
    typeof build["build"] === "string";
  return { ...(value as Desktop), build: known ? (build as unknown as Desktop["build"]) : null };
}

export const desktop: Desktop | undefined = bridge();
