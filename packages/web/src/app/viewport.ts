// The browser window's width, for what gives way to it: the side menu and the floating windows
// each keep the person's width and show it within the room the window has now.
import { useSyncExternalStore } from "react";

function subscribe(onChange: () => void): () => void {
  window.addEventListener("resize", onChange);
  return () => {
    window.removeEventListener("resize", onChange);
  };
}

const width = () => window.innerWidth;

/** The window's width in CSS pixels, again on every resize. */
export const useViewportWidth = (): number => useSyncExternalStore(subscribe, width);
