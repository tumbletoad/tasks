// The page's entry: before any request, the fragment is read and removed from the URL,
// so the one-time code never reaches the server, the history or a log. Then the code is redeemed
// for a token, the token is kept (and a stored one is read as untrusted), and the router takes the
// tab's route, which names its space. In the desktop window the token lives in memory only, and the
// window's second starts hand the page a route.
//
// The styles, in order: the bundled faces (fetched only from this origin), the theme
// tokens the build writes from the theme data, the global sheet. The components' CSS Modules follow
// with their components.
import "@fontsource-variable/inter/wght.css";
import "@fontsource-variable/fira-code/wght.css";
import "virtual:theme-tokens.css";
import "./theme/base.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { redeem } from "./api.ts";
import { App } from "./app/App.tsx";
import { focusOnPress } from "./app/focus.ts";
import { router } from "./app/router.tsx";
import { settingsFrom } from "./app/settings-address.tsx";
import { setWindowNotice } from "./app/WindowNotice.tsx";
import { desktop } from "./desktop.ts";
import { I18n } from "./i18n/intl.tsx";
import { pagePath, readFragment } from "./route.ts";
import { servedBuild } from "./served.ts";
import { browserStore, keepToken, memoryStore, readToken } from "./stored.ts";
import { keepBarRoom } from "./theme/bar.ts";

const store = desktop === undefined ? browserStore() : memoryStore();
focusOnPress();
keepBarRoom();

const fragment = readFragment(location.hash);
setWindowNotice(fragment.window);
const path = pagePath(location.pathname);
const target = fragment.to ?? (path === undefined ? "/" : `${path}${location.search}`);
// The fragment goes before anything else runs: the code is in no later URL, request or history.
// The entry keeps its state: a search's words live there (route.ts).
if (location.hash !== "" || target !== `${location.pathname}${location.search}`) {
  history.replaceState(history.state, "", target);
}

const container = document.getElementById("root");
if (container === null) throw new Error("The page has no root element");
const root = createRoot(container);

async function start(): Promise<void> {
  let token = readToken(store);
  if (fragment.code !== undefined) {
    const redeemed = await redeem(fragment.code).catch(() => null);
    if (redeemed !== null) {
      token = redeemed;
      keepToken(store, redeemed);
    }
  }
  root.render(
    <StrictMode>
      <I18n>
        <App token={token} build={servedBuild()} store={store} />
      </I18n>
    </StrictMode>,
  );
}

void start();

desktop?.onOpen((route) => {
  const path = pagePath(route);
  if (path !== undefined) router.history.push(path);
});
desktop?.onSettings(() => {
  const to = settingsFrom(router.state.location);
  if (to !== undefined) router.history.push(to);
});
