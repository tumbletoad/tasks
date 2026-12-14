// The desktop window: Electron around the service's own page. The window is a client of the
// service, which runs under the OS's service manager with or without it; closing the window quits
// the window only.
//
// A start:
//   1. takes the single-instance lock in `~/.ttasks/state/desktop` (the window's profile). A second
//      start hands the first its checked space ID and task reference, prints `handed` and quits;
//   2. shows the window on its own status page and prints `ready` (`ttasks open` waits for one of
//      the two words: without them it opens the browser instead, see packages/cli/src/window.ts);
//   3. runs this version's `ttasks open --print-url --json`, which starts the service if needed,
//      proves its listener and mints a one-time code, and loads that URL itself. The code passes
//      only through the command's stdout pipe and `loadURL`: never an argument, a log or a file.
//
// The window shows only a page of its own build. After an update the service runs another, and the
// window starts again through the install's own command, which starts the installed version's
// window (`restart`); a reload could only show the status page.
//
// On a Mac the daily install's window is its copy in ~/Applications (the service's mac-app.ts),
// which runs the command of the version `current` names. A copy of an older build, started from
// the Dock or Spotlight after an update, starts again the same way before it shows anything, and
// `ttasks open` puts the installed build's copy in its place.
//
// On a Mac the window is an app as a Mac user expects: the menu bar's TTasks, File, Edit, View and
// Window menus, and closing the window hides it while the app stays in the Dock, where a click shows
// it again as it was; Quit ends it. Elsewhere closing the window ends it.
//
// The page is the service's: the window shows that origin and its own status page only. Every other
// navigation, redirect, subframe, popup, webview and permission is refused; a link opens in the
// person's default app for it (rules.ts opensOutside), and when the system refuses it the page says
// why and offers its address to copy.
//
// A right click where the page opens no menu of its own opens the system's menu (text-menu.ts).
//
// The window reaches nothing beyond the computer unless the person asks, as with a link. Its spelling
// check needs no network: a Mac's own checker, and elsewhere American English, from Windows' own
// checker where it has the language and otherwise from the dictionary that ships beside main.cjs,
// put where Chromium looks before it would download one from Google.
//
// The window draws no title bar of its own: the page's top row is the bar, which moves the window,
// and the system's controls stand over it (title-bar.ts), in the page's theme and at its scale. The
// status page is dark, so they are light over it. A mouse's side buttons step through the page's
// history, as its Back and Forward buttons and keys do.
//
// The window shows everything at one scale of SCALES (scale.ts), kept in the window's profile, so
// it is the same after a restart, and the same on the status page and whatever port the service
// moves to. Ctrl + and Ctrl - (Cmd on a Mac) and Ctrl with the wheel step through it, Ctrl 0 puts it
// back to 100 %, and the page's Settings sets it.
import { spawn } from "node:child_process";
import { existsSync, readFileSync, readlinkSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import {
  app,
  BrowserWindow,
  ipcMain,
  Menu,
  type MenuItemConstructorOptions,
  nativeTheme,
  screen,
  session,
  shell,
} from "electron";
import { DESKTOP_APP_ID, envVar, PRODUCT_ID, PRODUCT_NAME } from "@ttasks/brand";
import { atomicWrite, makeDir, stageFile } from "@ttasks/files";
import { hostFacts, resolveLayout } from "@ttasks/service/paths";
import { commandFolder, readVersionManifest } from "@ttasks/service/version-folder";
import {
  buildArgument,
  NOT_OPENED,
  OPEN,
  RESTART,
  SCALE,
  SCALED,
  SETTINGS,
  SIGN_IN,
  THEME,
} from "./channels.ts";
import { appMenu } from "./menu.ts";
import {
  boundsToOpen,
  checkedTarget,
  copyIsStale,
  currentOf,
  DEFAULT_SIZE,
  DICTIONARY,
  MIN_SIZE,
  onOrigin,
  opensOutside,
  refusalOf,
  ownInstall,
  asksToQuit,
  QUIT_ARG,
  readPlace,
  readSignIn,
  restartArgs,
  routeOf,
  shortcutOf,
  SIGN_IN_AGAIN_MS,
  SPELLING,
  signInArgs,
  spaceOfPath,
  targetOf,
  themeSourceOf,
  versionFolderOf,
  type Build,
  type Place,
  type SignIn,
  type SignInError,
  type Target,
} from "./rules.ts";
import { readScale, scaleKeyOf, SCALES, scaleText, stepScale, type ScaleStep } from "./scale.ts";
import {
  commandStepOf,
  leastWidth,
  lightsAt,
  overlayOf,
  stepThrough,
  swipeStepOf,
  titleBarOf,
  type HistoryStep,
} from "./title-bar.ts";
import { textMenu } from "./text-menu.ts";
import { say } from "./words.ts";

/** The page's background (Sumi's), so the window shows no white flash before the page paints. */
const BACKGROUND = "#171614";
/** How long the command line may take to start the service and answer. */
const SIGN_IN_MS = 120_000;
const STDOUT_MAX = 64 * 1024;

const profile = join(resolveLayout(hostFacts()).state, "desktop");
const placeFile = join(profile, "window.json");
const scaleFile = join(profile, "scale.json");
const statusPage = join(__dirname, "status.html");
const STATUS_URL = pathToFileURL(statusPage).href;
/** This window's build, from its package.json (apps/desktop/build.ts writes both fields). */
const OWN = JSON.parse(readFileSync(join(__dirname, "package.json"), "utf8")) as Build;
/** The install this window is part of, and the version folder whose command line it runs. */
const OWN_INSTALL = app.isPackaged
  ? ownInstall(process.execPath, process.platform, resolveLayout(hostFacts()).root)
  : {
      versionFolder: versionFolderOf(process.execPath, process.platform),
      root: undefined,
      copy: false,
    };
const VERSION_FOLDER = OWN_INSTALL.versionFolder;
const ROOT = OWN_INSTALL.root;

let win: BrowserWindow | undefined;
/** The service's origin while the window shows its page; undefined on the status page. */
let origin: string | undefined;
let signingIn = false;
let lastSignIn = 0;
let scale = 1;
/** Whether the system's controls stand in Electron's overlay (Windows and Linux). */
let overlay = false;
/** Set once the app quits: a Mac window that closes then closes, instead of hiding. */
let quitting = false;
const MAC = process.platform === "darwin";

/** One word to `ttasks open`, which reads it from the pipe. Nothing else is ever printed. */
function announce(word: "ready" | "handed"): void {
  try {
    process.stdout.write(`${word}\n`);
  } catch {
    // The launcher let go already: nobody waits for the word.
  }
}
process.stdout.on("error", () => undefined);
process.stderr.on("error", () => undefined);

/** This version's command line, or the development one `pnpm desktop` names. */
function command(): { file: string; args: string[] } {
  const dev = app.isPackaged ? undefined : process.env[envVar("DESKTOP_CLI")];
  if (dev !== undefined) {
    const parsed = JSON.parse(dev) as unknown;
    if (Array.isArray(parsed) && parsed.length > 0 && parsed.every((a) => typeof a === "string")) {
      const [file, ...args] = parsed;
      return { file: file ?? "", args };
    }
  }
  const exe = process.platform === "win32" ? `${PRODUCT_ID}.exe` : PRODUCT_ID;
  return { file: join(VERSION_FOLDER, "bin", exe), args: [] };
}

const MISSING: SignIn = {
  error: {
    message: `${PRODUCT_NAME}'s command is missing from this install.`,
    hint: `Install ${PRODUCT_NAME} again.`,
  },
};

/** The version the install's `current` names, which its command starts. */
function installedVersion(): string | undefined {
  if (ROOT === undefined) return undefined;
  const current = join(ROOT, "current");
  try {
    const value =
      process.platform === "win32" ? readFileSync(current, "utf8") : readlinkSync(current);
    return currentOf(value, process.platform);
  } catch {
    return undefined;
  }
}

/** The install's own command, when it is there. */
function stableCommand(): string | undefined {
  const exe = process.platform === "win32" ? `${PRODUCT_ID}w.exe` : PRODUCT_ID;
  const stable = ROOT === undefined ? undefined : join(commandFolder(ROOT), exe);
  return stable !== undefined && existsSync(stable) ? stable : undefined;
}

/** The version and build `current` names, from its manifest; undefined without one. */
function currentBuild(): Build | undefined {
  if (ROOT === undefined) return undefined;
  try {
    const { version, build } = readVersionManifest(join(ROOT, "current"));
    return { version, build };
  } catch {
    return undefined;
  }
}

/**
 * Starts the window again, at the space it shows, through the install's own command (`ttasksw.exe`
 * on Windows, as the Start menu starts it): that starts the installed version's window, where this
 * window's own executable would only start this version again. Electron starts the command once this
 * process has ended, so the new window is the only one. What a person typed is kept by the page.
 */
function restart(): void {
  const stable = stableCommand();
  const space = spaceOfPath(currentPath()) ?? started.space;
  app.relaunch(stable === undefined ? undefined : { execPath: stable, args: restartArgs(space) });
  if (win !== undefined) savePlace(win);
  app.exit(0);
}

/** Runs `ttasks open --print-url --json` and reads its answer from the pipe. */
function askForSignIn(target: Target): Promise<SignIn> {
  const { file, args } = command();
  return new Promise((resolve) => {
    let out = "";
    let child;
    try {
      child = spawn(file, [...args, ...signInArgs(target)], {
        stdio: ["ignore", "pipe", "ignore"],
        shell: false,
        windowsHide: true,
      });
    } catch {
      resolve(MISSING);
      return;
    }
    const timer = setTimeout(() => {
      child.kill();
    }, SIGN_IN_MS);
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      if (out.length < STDOUT_MAX) out += chunk;
    });
    child.once("error", (error: NodeJS.ErrnoException) => {
      clearTimeout(timer);
      resolve(
        error.code === "ENOENT"
          ? MISSING
          : { error: { message: `${PRODUCT_NAME}'s command could not run.` } },
      );
    });
    child.once("close", () => {
      clearTimeout(timer);
      resolve(
        readSignIn(out, OWN, installedVersion()) ?? {
          error: {
            message: `${PRODUCT_NAME}'s command gave no sign-in.`,
            hint: `Run ${PRODUCT_ID} open in a terminal to see why.`,
          },
        },
      );
    });
  });
}

function showStatus(error?: SignInError): void {
  origin = undefined;
  const query: Record<string, string> =
    error === undefined
      ? {}
      : {
          m: error.message,
          h: error.hint ?? "",
          ...(error.restart === true ? { s: say("app.startAgain") } : {}),
        };
  win?.loadFile(statusPage, { query }).catch(() => undefined);
}

/** The page's own path, so a sign-in after a reload lands where the person was. */
function currentPath(): string | undefined {
  const url = win?.webContents.getURL() ?? "";
  if (!onOrigin(url, origin)) return undefined;
  const { pathname } = new URL(url);
  return /^\/[A-Za-z0-9_/-]{0,300}$/.test(pathname) ? pathname : undefined;
}

async function signIn(target: Target): Promise<void> {
  if (signingIn || win === undefined) return;
  signingIn = true;
  const keep = routeOf(target) ?? currentPath();
  try {
    const answer = await askForSignIn(target);
    if ("error" in answer) {
      showStatus(answer.error);
      return;
    }
    let url = answer.url;
    if (routeOf(target) === undefined && keep !== undefined && keep !== "/") {
      url = `${url.replace(/&to=.*$/, "")}&to=${encodeURIComponent(keep)}`;
    }
    origin = answer.origin;
    lastSignIn = Date.now();
    await win.loadURL(url).catch(() => undefined);
  } finally {
    signingIn = false;
  }
}

function readSavedPlace(): Place | undefined {
  try {
    return readPlace(JSON.parse(readFileSync(placeFile, "utf8")));
  } catch {
    return undefined;
  }
}

function savePlace(window: BrowserWindow): void {
  if (window.isDestroyed() || window.isMinimized() || window.isFullScreen()) return;
  const maximized = window.isMaximized();
  const b = maximized ? window.getNormalBounds() : window.getBounds();
  const place: Place = {
    bounds: { x: b.x, y: b.y, width: b.width, height: b.height },
    maximized,
  };
  try {
    atomicWrite(placeFile, `${JSON.stringify(place)}\n`, 0o600);
  } catch {
    // The window opens at its default place next time.
  }
}

function readSavedScale(): number {
  try {
    return readScale(readFileSync(scaleFile, "utf8"));
  } catch {
    return 1;
  }
}

/** Shows everything at `next` and keeps it; the page hears of it unless it asked for it itself. */
function setScale(next: number, tell: boolean): void {
  if (win === undefined || next === scale) return;
  scale = next;
  win.webContents.setZoomFactor(next);
  fitTitleBar();
  // The row keeps room for a title at the new scale: a narrower window widens to it.
  const least = leastWidth(next);
  win.setMinimumSize(least, MIN_SIZE.height);
  const [width = least, height = MIN_SIZE.height] = win.getSize();
  if (width < least && !win.isMaximized() && !win.isFullScreen()) win.setSize(least, height);
  if (tell) win.webContents.send(SCALED, next);
  try {
    atomicWrite(scaleFile, scaleText(next), 0o600);
  } catch {
    // The window opens at the scale it kept before.
  }
}

/** Whether the window shows the service's page, rather than its own status page. */
const showsPage = (): boolean => win !== undefined && onOrigin(win.webContents.getURL(), origin);

/** The controls over the row, to the scale and to what shows: the page's theme, or the dark status page. */
function fitTitleBar(): void {
  if (win === undefined || win.isDestroyed()) return;
  if (MAC) {
    // In full screen the lights are the system's, and come back to their place after it.
    if (!win.isFullScreen()) win.setWindowButtonPosition(lightsAt(scale));
  } else if (overlay) {
    win.setTitleBarOverlay(overlayOf(scale, !showsPage() || nativeTheme.shouldUseDarkColors));
  }
}

/** One step through the page's history, as a mouse's side button asks; none on the status page. */
function stepHistory(step: HistoryStep | undefined): void {
  if (win === undefined || step === undefined || !showsPage()) return;
  stepThrough(win.webContents.navigationHistory, step);
}

function openOutside(url: string): void {
  if (!opensOutside(url)) return;
  shell.openExternal(url).catch((error: unknown) => {
    if (win !== undefined && onOrigin(win.webContents.getURL(), origin)) {
      win.webContents.send(NOT_OPENED, url, refusalOf(error));
    }
  });
}

function createWindow(target: Target): void {
  const place = readSavedPlace();
  const bounds = boundsToOpen(
    place,
    screen.getAllDisplays().map((d) => d.bounds),
  );
  // The status page shows first, dark.
  const bar = titleBarOf(process.platform, scale, true);
  overlay = typeof bar.titleBarOverlay === "object";
  const window = new BrowserWindow({
    ...(bounds ?? DEFAULT_SIZE),
    ...bar,
    minWidth: leastWidth(scale),
    minHeight: MIN_SIZE.height,
    show: false,
    autoHideMenuBar: true,
    backgroundColor: BACKGROUND,
    title: PRODUCT_NAME,
    // Windows takes the executable's icon, drawn at each size (the 512 scaled down blurs), and a
    // Mac the app's.
    ...(process.platform === "linux" ? { icon: join(__dirname, "icon.png") } : {}),
    webPreferences: {
      // Per window, not per origin: the scale stays on the status page and on a new port.
      zoomMode: "isolated",
      zoomFactor: scale,
      preload: join(__dirname, "preload.cjs"),
      additionalArguments: [buildArgument(OWN)],
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: false,
      navigateOnDragDrop: false,
    },
  });
  win = window;
  if (bounds !== undefined && place?.maximized === true) window.maximize();
  window.once("ready-to-show", () => {
    window.show();
    announce("ready");
    void signIn(target);
  });
  let timer: NodeJS.Timeout | undefined;
  const later = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      savePlace(window);
    }, 500);
  };
  window.on("resize", later);
  window.on("move", later);
  window.on("close", (event) => {
    clearTimeout(timer);
    savePlace(window);
    if (MAC && !quitting) {
      event.preventDefault();
      // A full-screen window leaves its own space first, or the space stays behind, black.
      if (window.isFullScreen()) {
        window.once("leave-full-screen", () => {
          window.hide();
        });
        window.setFullScreen(false);
      } else window.hide();
    }
  });
  window.on("closed", () => {
    win = undefined;
  });
  window.on("leave-full-screen", fitTitleBar);
  // Windows and Linux report a side button as an app command, and a Mac's mouse drivers as a swipe.
  window.on("app-command", (_event, command) => {
    stepHistory(commandStepOf(command));
  });
  window.on("swipe", (_event, direction) => {
    stepHistory(swipeStepOf(direction));
  });
  const contents = window.webContents;
  contents.on("before-input-event", (event, input) => {
    const step = scaleKeyOf(input, process.platform === "darwin");
    if (step === undefined) return;
    event.preventDefault();
    setScale(stepScale(scale, step), true);
  });
  contents.on("context-menu", (_event, params) => {
    const items = textMenu(contents, params, origin);
    if (items.length > 0) Menu.buildFromTemplate(items).popup({ window });
  });
  // Ctrl and the wheel: Electron only reports it.
  contents.on("zoom-changed", (_event, direction) => {
    setScale(stepScale(scale, direction), true);
  });
  // Each document the window loads starts its history: the status page and the page before a
  // sign-in are gone, so Back moves only between the page's own screens, and at its first one does
  // nothing. A document that came back would hold no sign-in.
  contents.on("did-navigate", () => {
    contents.navigationHistory.clear();
    fitTitleBar();
  });
  contents.on("did-fail-load", (_event, code, _text, url, isMainFrame) => {
    // -3 is a load the window itself replaced (ERR_ABORTED).
    if (isMainFrame && code !== -3 && onOrigin(url, origin)) {
      showStatus({
        message: `${PRODUCT_NAME}'s service did not answer.`,
        hint: "It may have moved to another port or restarted.",
      });
    }
  });
  contents.on("render-process-gone", () => {
    showStatus({ message: "The page stopped." });
  });
  showStatus();
}

/** Every web contents the app makes: only the service's origin, nothing that opens more. */
app.on("web-contents-created", (_event, contents) => {
  contents.on("will-navigate", (event) => {
    if (!onOrigin(event.url, origin)) {
      event.preventDefault();
      openOutside(event.url);
    }
  });
  contents.on("will-frame-navigate", (event) => {
    if (!event.isMainFrame) event.preventDefault();
  });
  contents.on("will-redirect", (event) => {
    if (!onOrigin(event.url, origin)) event.preventDefault();
  });
  contents.on("will-attach-webview", (event) => {
    event.preventDefault();
  });
  contents.setWindowOpenHandler(({ url }) => {
    openOutside(url);
    return { action: "deny" };
  });
});

/** Who asked: the service's page, the window's status page, or neither (then nothing is done). */
function askedBy(frame: Electron.WebFrameMain | null): "page" | "status" | undefined {
  if (win === undefined || frame === null || frame !== win.webContents.mainFrame) return undefined;
  if (onOrigin(frame.url, origin)) return "page";
  return frame.url.split(/[?#]/)[0] === STATUS_URL ? "status" : undefined;
}

ipcMain.on(SIGN_IN, (event) => {
  const by = askedBy(event.senderFrame);
  if (by === undefined) return;
  if (by === "page" && Date.now() - lastSignIn < SIGN_IN_AGAIN_MS) {
    showStatus({ message: `${PRODUCT_NAME} could not keep its sign-in.` });
    return;
  }
  void signIn({});
});

ipcMain.on(RESTART, (event) => {
  if (askedBy(event.senderFrame) !== undefined) restart();
});

ipcMain.on(THEME, (event, value: unknown) => {
  const source = themeSourceOf(value);
  if (askedBy(event.senderFrame) === "page" && source !== undefined) {
    nativeTheme.themeSource = source;
  }
});

ipcMain.on(SCALE, (event, value: unknown) => {
  const frame = event.senderFrame;
  if (win === undefined || frame === null || frame !== win.webContents.mainFrame) return;
  if (!onOrigin(frame.url, origin)) return;
  if (typeof value === "number" && (SCALES as readonly number[]).includes(value)) {
    setScale(value, false);
  }
});

// `ttasks install --finish` on Windows: only the Start menu shortcut, with the window's identity, so
// the shortcut owns the taskbar pin. Nothing else of the app starts.
const shortcut = shortcutOf(process.argv);
if (shortcut !== undefined) {
  const written =
    process.platform === "win32" &&
    shell.writeShortcutLink(shortcut.path, existsSync(shortcut.path) ? "replace" : "create", {
      target: shortcut.target,
      args: shortcut.args,
      description: PRODUCT_NAME,
      icon: shortcut.icon,
      iconIndex: 0,
      appUserModelId: DESKTOP_APP_ID,
    });
  app.exit(written ? 0 : 1);
}

/** The window's own scale step, from the View menu. */
const scaleItem = (
  label: string,
  accelerator: string,
  step: ScaleStep,
): MenuItemConstructorOptions => ({
  label,
  accelerator,
  click: () => {
    setScale(stepScale(scale, step), true);
  },
});

/**
 * A Mac app's menu bar, which also gives every field its Cmd keys (copy, paste, undo, select all).
 * The scale's keys reach before-input-event first, whose preventDefault() keeps the menu from
 * stepping a second time.
 */
function macMenu(): Menu {
  return Menu.buildFromTemplate([
    appMenu(PRODUCT_NAME, () => {
      // Only the page has Settings: the window's own status page has none.
      if (win !== undefined && onOrigin(win.webContents.getURL(), origin)) {
        win.webContents.send(SETTINGS);
      }
    }),
    { label: "File", submenu: [{ role: "close" }] },
    { role: "editMenu" },
    {
      label: "View",
      submenu: [
        scaleItem("Actual Size", "Command+0", "reset"),
        scaleItem("Zoom In", "Command+Plus", "in"),
        scaleItem("Zoom Out", "Command+-", "out"),
        { type: "separator" },
        { role: "togglefullscreen" },
      ],
    },
    { role: "windowMenu" },
  ]);
}

if (process.platform === "linux") {
  // The Wayland app ID and the X11 window class, taken from the desktop entry's name: the dock
  // matches the window to the entry by it. Before ready, so the first window has it.
  app.setDesktopName(`${DESKTOP_APP_ID}.desktop`);
} else if (process.platform === "win32") {
  // The taskbar's identity, the same as the Start menu shortcut's: the taskbar groups the window
  // with the shortcut, and a pin relaunches through the shortcut's stable target. Before any window.
  app.setAppUserModelId(DESKTOP_APP_ID);
}
makeDir(profile, 0o700);
app.setPath("userData", profile);
const dictionaries = join(profile, "Dictionaries");
makeDir(dictionaries, 0o700);
if (!existsSync(join(dictionaries, DICTIONARY))) {
  stageFile(join(dictionaries, DICTIONARY), readFileSync(join(__dirname, DICTIONARY))).replace();
}
Menu.setApplicationMenu(MAC ? macMenu() : null);
if (MAC) {
  app.setAboutPanelOptions({
    applicationName: PRODUCT_NAME,
    applicationVersion: OWN.version,
    version: OWN.build,
  });
}

const started = targetOf(process.argv);
// `ttasks uninstall` closes the window: a start with QUIT_ARG hands it over and the open window
// quits; with none open there is nothing to close.
const toQuit = process.argv.includes(QUIT_ARG);
if (!app.requestSingleInstanceLock(toQuit ? { quit: true } : started)) {
  announce("handed");
  app.quit();
} else if (toQuit) {
  app.quit();
} else if (OWN_INSTALL.copy && copyIsStale(OWN, currentBuild()) && stableCommand() !== undefined) {
  // A macOS copy of an older build, with no window open: `ttasks open` puts the current one in
  // ~/Applications and starts it. An open window takes the request above instead, so this never
  // starts itself again.
  restart();
} else {
  app.on("second-instance", (_event, _argv, _cwd, data) => {
    if (asksToQuit(data)) {
      app.quit();
      return;
    }
    if (win === undefined) return;
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
    const asked = checkedTarget(data);
    const route = routeOf(asked);
    if (route === undefined) return;
    if (onOrigin(win.webContents.getURL(), origin)) win.webContents.send(OPEN, route);
    else void signIn(asked);
  });
  app.on("before-quit", () => {
    quitting = true;
  });
  // A click on the Dock's icon, or the app opened again from Finder: the window it hid.
  app.on("activate", () => {
    win?.show();
  });
  app.on("window-all-closed", () => {
    app.quit();
  });
  void app.whenReady().then(() => {
    const ses = session.defaultSession;
    ses.setSpellCheckerLanguages([SPELLING]);
    ses.setPermissionRequestHandler((_contents, permission, callback, details) => {
      callback(
        permission === "clipboard-sanitized-write" && onOrigin(details.requestingUrl, origin),
      );
    });
    ses.setPermissionCheckHandler(
      (_contents, permission, requestingOrigin) =>
        permission === "clipboard-sanitized-write" && requestingOrigin === origin,
    );
    scale = readSavedScale();
    // The page's theme, or the system's when the page follows it.
    nativeTheme.on("updated", fitTitleBar);
    createWindow(started);
  });
}
