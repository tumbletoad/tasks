// What the page may ask of the window, and nothing more: `signIn()` and `onOpen(route)`. The main
// process decides whether a sign-in is allowed and loads it itself; a route arrives as a string,
// without Electron's event.
import { contextBridge, ipcRenderer } from "electron";
import { OPEN, SIGN_IN } from "./channels.ts";

contextBridge.exposeInMainWorld("ttasksDesktop", {
  signIn: () => {
    ipcRenderer.send(SIGN_IN);
  },
  onOpen: (listener: (route: string) => void) => {
    ipcRenderer.on(OPEN, (_event, route: unknown) => {
      if (typeof route === "string") listener(route);
    });
  },
});
