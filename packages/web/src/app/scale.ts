// The scale everything shows at, in TTasks's window: the window keeps it and its keys change it
// (apps/desktop scale.ts), and every part of the page that shows it reads it here, so Settings,
// its Restore and the keys agree. In a browser there is none: Ctrl + and Ctrl - are the browser's.
import { useSyncExternalStore } from "react";
import { desktop, type WindowScale } from "../desktop.ts";

const listeners = new Set<() => void>();
let current = desktop?.scale.now() ?? 1;

const tell = () => {
  for (const listener of listeners) listener();
};

desktop?.scale.onChange((scale) => {
  current = scale;
  tell();
});

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export interface Scale {
  readonly steps: WindowScale["steps"];
  readonly value: number;
  readonly set: (scale: number) => void;
}

function set(scale: number): void {
  if (desktop === undefined || scale === current) return;
  desktop.scale.set(scale);
  current = scale;
  tell();
}

/** The window's scale and its steps, or undefined in a browser. */
export function useScale(): Scale | undefined {
  const value = useSyncExternalStore(subscribe, () => current);
  return desktop === undefined ? undefined : { steps: desktop.scale.steps, value, set };
}
