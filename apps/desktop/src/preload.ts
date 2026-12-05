// What the page may ask of the window, and nothing more: `signIn()`, `restart()`, `onOpen(route)`,
// `onSettings()` and the scale, and what it may know: the window's build. It tells the window the page's theme
// (the root element's `data-theme`), so the title bar is in it too.
// The main process decides whether a sign-in is allowed and loads it itself, and takes only a scale
// of its own list; what reaches the page is a string or a number, without Electron's event.
import { contextBridge, ipcRenderer, webFrame } from "electron";
import { buildOf, OPEN, RESTART, SCALE, SCALED, SETTINGS, SIGN_IN, THEME } from "./channels.ts";
import { nearestScale, SCALES } from "./scale.ts";

addEventListener("DOMContentLoaded", () => {
  const root = document.documentElement;
  const tell = () => {
    ipcRenderer.send(THEME, root.dataset["theme"]);
  };
  tell();
  new MutationObserver(tell).observe(root, { attributes: true, attributeFilter: ["data-theme"] });
});

contextBridge.exposeInMainWorld("ttasksDesktop", {
  build: buildOf(process.argv),
  signIn: () => {
    ipcRenderer.send(SIGN_IN);
  },
  restart: () => {
    ipcRenderer.send(RESTART);
  },
  onOpen: (listener: (route: string) => void) => {
    ipcRenderer.on(OPEN, (_event, route: unknown) => {
      if (typeof route === "string") listener(route);
    });
  },
  onSettings: (listener: () => void) => {
    ipcRenderer.on(SETTINGS, () => {
      listener();
    });
  },
  scale: {
    steps: SCALES,
    now: () => nearestScale(webFrame.getZoomFactor()),
    set: (scale: number) => {
      ipcRenderer.send(SCALE, scale);
    },
    onChange: (listener: (scale: number) => void) => {
      const heard = (_event: unknown, scale: unknown) => {
        if (typeof scale === "number") listener(scale);
      };
      ipcRenderer.on(SCALED, heard);
      return () => {
        ipcRenderer.removeListener(SCALED, heard);
      };
    },
  },
});
