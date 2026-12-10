// `pnpm desktop-smoke <dist>`: the Linux build installed as a person installs it, on a GitHub
// runner, under a virtual display (`xvfb-run -a`). The install is the daily one of a throwaway
// account (packages/testkit/src/account.ts) whose home is `/home/mira`, never the runner
// account's own: under /home, where the AppArmor profile the page gives an administrator looks. It
// makes that folder and changes the runner's kernel setting and AppArmor with sudo, so it refuses to
// run anywhere but in GitHub Actions on Linux. `<dist>` is a signed folder: a test-signed build's
// or a rehearsal's (the bootstrap install-test.sh), or a release's (install.sh, the one line a
// person runs), with the archives, SHA256SUMS and both signatures, and the installer.
//
//   1. The bootstrap with `--source <dist>`: the daily install. Then the command in ~/.local/bin,
//      the launcher entry in ~/.local/share/applications, the service install asked of systemctl
//      (the account's stand-in: no real user manager reads a throwaway home), and the window the
//      first install opened, with the window class the entry names (what a dock matches). The
//      bootstrap run again repairs the install and opens no window. One space, made over a session
//      of the person's class.
//   2. The window, driven by Playwright: it signs in by itself (the page reaches the space's route,
//      which it does only after the service accepted its token), keeps no token in localStorage,
//      names its own build in Settings > About as the service's, makes everything larger on Ctrl +
//      and puts it back on Ctrl 0, stays on the service's origin when the page navigates away, and
//      opens no popup. The system's controls stand over the page's 48 px top row at 100 and 150 %,
//      clear of its buttons, and a mouse's side button steps once back and once forward. Then Start
//      TTasks again, as the page's button asks for it: the window ends,
//      and the install's own command starts one window again, signed in at the space it showed.
//   3. `ttasks open` with the sandbox allowed: the window shows; a second `ttasks open` is handed to
//      it.
//   4. With kernel.apparmor_restrict_unprivileged_userns=1 (stock Ubuntu 24.04): `ttasks open`
//      opens the browser with `w=apparmor`, and no window runs, sandboxed or not.
//   5. With the AppArmor profile the page's notice gives an administrator: the window shows again.
//   6. `ttasks uninstall --yes` at a terminal: the entry, the command and the program go; the data
//      folder stays.
// It stops at its first failed step. As an extra for the owner's eyes, never an assertion, it takes
// pictures of the window on the space's Today in both themes, the overlay's controls included
// (pictures(), into $RUNNER_TEMP/window-pictures): a picture that fails is said in the log and
// fails nothing.
//
// The job's log is public: nothing this prints holds a sign-in code. A URL is shown by its origin
// and path, and every detail and error is scrubbed of `#k=…` before it is printed.
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readlinkSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { userInfo } from "node:os";
import { join, resolve } from "node:path";
import { _electron, type ElectronApplication, type Page as WindowPage } from "@playwright/test";
import { DESKTOP_APP_ID } from "../../packages/brand/src/index.ts";
import { readServiceJson } from "../../packages/service/test/harness.ts";
import { classSession, ownSpace } from "../../packages/service/test/ops-helpers.ts";
import { throwawayAccount } from "../../packages/testkit/src/account.ts";
import { realHome } from "../../packages/testkit/src/real-home.ts";
import { APPARMOR_COMMANDS } from "../../packages/web/src/apparmor.ts";

if (process.platform !== "linux" || process.env["GITHUB_ACTIONS"] !== "true") {
  throw new Error(
    "the desktop smoke makes a folder in /home and changes kernel and AppArmor settings: GitHub Actions on Linux only",
  );
}
const NL = "\n";
const IN_WINDOW = `Opened TTasks in its window.${NL}`;
const IN_BROWSER = `Opened TTasks in the browser.${NL}`;

const dist = resolve(process.argv[2] ?? "");
// The throwaway account's home, made by root and given to the runner's user.
const home = "/home/mira";
spawnSync("sudo", ["install", "-d", "-o", userInfo().username, "-m", "700", home]);
const account = throwawayAccount(
  join(process.env["RUNNER_TEMP"] ?? "/tmp", "ttasks-smoke-account"),
  home,
);
if (account === undefined || account.home === realHome()) {
  throw new Error("the smoke needs a throwaway account (nss_wrapper), never the runner's own home");
}
const root = join(home, ".local", "share", "ttasks");
const data = join(home, ".ttasks");
const command = join(home, ".local", "bin", "ttasks");
const entry = join(home, ".local", "share", "applications", `${DESKTOP_APP_ID}.desktop`);
const openers = join(home, "ttasks-smoke-openers");
const opened = join(openers, "opened.txt");
mkdirSync(openers, { recursive: true });
for (const name of ["gio", "xdg-open"]) {
  writeFileSync(join(openers, name), `#!/bin/sh\nprintf '%s\\n' "$@" >> '${opened}'\n`, {
    mode: 0o755,
  });
}
// The runner's environment without TTASKS_HOME, as the throwaway account: its daily install.
const env: Record<string, string> = {};
for (const [name, value] of Object.entries(process.env)) {
  if (value !== undefined && name !== "TTASKS_HOME") env[name] = value;
}
Object.assign(env, account.env);
env["PATH"] = `${openers}:${account.env["PATH"] ?? ""}`;

function run(
  file: string,
  args: readonly string[],
): { status: number; stdout: string; stderr: string } {
  const result = spawnSync(file, args, { env, encoding: "utf8", input: "", timeout: 600_000 });
  return { status: result.status ?? -1, stdout: result.stdout, stderr: result.stderr };
}

const ttasks = (...args: string[]) => run(command, args);

/** Text for the log: a sign-in code, wherever it stands (a URL, a navigation log), is cut out. */
const scrub = (text: string): string => text.replace(/#k=[^\s"'`]*/g, "#k=(removed)");

/** A URL for the log: its origin and path, never its fragment. */
function shown(url: string): string {
  try {
    const { origin, pathname } = new URL(url);
    return `${origin}${pathname}`;
  } catch {
    return "(not a URL)";
  }
}

/** Where the window's pictures go: the job uploads the folder as an artifact. */
const PICTURES = join(process.env["RUNNER_TEMP"] ?? home, "window-pictures");

/**
 * Ctrl + makes everything larger and Ctrl 0 puts it back. The keys go through the window's own
 * input, as a person's do: Playwright's reach the page past the window's handler.
 */
async function scaleKeys(page: WindowPage, electron: ElectronApplication): Promise<void> {
  type Main = {
    BrowserWindow: {
      getAllWindows(): { webContents: { sendInputEvent(event: object): void } }[];
    };
  };
  type Shown = { devicePixelRatio: number };
  const press = (keyCode: string) =>
    electron.evaluate((main, code) => {
      (main as unknown as Main).BrowserWindow.getAllWindows()[0]?.webContents.sendInputEvent({
        type: "keyDown",
        keyCode: code,
        modifiers: ["control"],
      });
    }, keyCode);
  const ratio = () => page.evaluate(() => (globalThis as unknown as Shown).devicePixelRatio);
  /** Whether the page comes to show everything larger than `from`, or at `from` again. */
  const comes = (larger: boolean, from: number) =>
    page
      .waitForFunction(
        ([was, grow]) => {
          const now = (globalThis as unknown as Shown).devicePixelRatio;
          return grow ? now > was : now === was;
        },
        [from, larger] as const,
        { timeout: 10_000 },
      )
      .then(
        () => true,
        () => false,
      );
  const before = await ratio();
  await press("=");
  check(
    "Ctrl + in the window makes everything larger",
    await comes(true, before),
    `${String(before)} to ${String(await ratio())}`,
  );
  await press("0");
  check(
    "Ctrl 0 puts it back",
    await comes(false, before),
    `${String(before)} to ${String(await ratio())}`,
  );
}

/**
 * The window on the space's Today, in Sumi and then Washi, as the screen shows it: the overlay's
 * controls are the window's, so a picture of the page alone would leave them out. It moves as a
 * person does, by the side menu and Settings: loading an address again would drop the window's
 * sign-in, which it keeps only in memory. An extra: whatever fails here is said and fails nothing.
 * Under Xvfb no window manager runs, so there is no shadow, panel or desktop's own decoration.
 */
async function pictures(page: WindowPage, electron: ElectronApplication): Promise<void> {
  try {
    mkdirSync(PICTURES, { recursive: true });
    await page.getByRole("link", { name: /^Today/ }).click();
    await page.waitForURL(/\/today/, { timeout: 30_000 });
    for (const theme of ["Sumi", "Washi"] as const) {
      await page.getByRole("link", { name: "Settings" }).click();
      await page
        .getByRole("radiogroup", { name: "Theme" })
        .locator("label", { hasText: theme })
        .click();
      await page.keyboard.press("Escape");
      // Settings gives the focus back to its button once it has closed: only then is it taken away.
      await page.getByRole("dialog", { name: "Settings" }).waitFor({ state: "hidden" });
      await page.waitForTimeout(500);
      // No focus ring or tip left from Settings, and the pointer on no row.
      await page.evaluate(() => {
        (
          globalThis as unknown as { document: { activeElement: { blur?: () => void } | null } }
        ).document.activeElement?.blur?.();
      });
      await page.mouse.move(700, 600);
      await page.locator("main").waitFor({ state: "visible", timeout: 30_000 });
      await page.waitForTimeout(1_000);
      const png = await electron.evaluate(async ({ BrowserWindow, desktopCapturer, screen }) => {
        const bounds = BrowserWindow.getAllWindows()[0]?.getBounds();
        const [shown] = await desktopCapturer.getSources({
          types: ["screen"],
          thumbnailSize: screen.getPrimaryDisplay().size,
        });
        if (bounds === undefined || shown === undefined) throw new Error("no window on screen");
        return shown.thumbnail.crop(bounds).toPNG().toString("base64");
      });
      writeFileSync(join(PICTURES, `linux-${theme.toLowerCase()}.png`), Buffer.from(png, "base64"));
    }
    const title = await electron.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows().map((w) => w.getTitle()),
    );
    console.log(`pictures: taken (the window's title: ${title.join(", ")})`);
  } catch (error) {
    console.log(`pictures: not all taken (${error instanceof Error ? error.message : "an error"})`);
  }
}

/**
 * The page's top row is the window's bar: at 100 and 150 % the overlay is 48 CSS px high and its
 * controls stand clear of the row's buttons, wherever the desktop puts them. A mouse's side button
 * (an app command on Linux) is one step back, and the other one step forward.
 */
async function titleBar(page: WindowPage, electron: ElectronApplication): Promise<void> {
  type Rect = { left: number; right: number; width: number };
  type Shown = {
    navigator: {
      windowControlsOverlay?: {
        visible: boolean;
        getTitlebarAreaRect(): { x: number; width: number; height: number };
      };
    };
    document: { querySelectorAll(selector: string): { getBoundingClientRect(): Rect }[] };
    ttasksDesktop: { scale: { set(scale: number): void } };
  };
  const scale = (value: number) =>
    page.evaluate((v) => {
      (globalThis as unknown as Shown).ttasksDesktop.scale.set(v);
    }, value);
  for (const zoom of [1, 1.5]) {
    await scale(zoom);
    await page.waitForTimeout(500);
    const row = await page.evaluate(() => {
      const shown = globalThis as unknown as Shown;
      const overlay = shown.navigator.windowControlsOverlay;
      const area = overlay?.getTitlebarAreaRect();
      const parts = [
        ...shown.document.querySelectorAll(
          'header button, header input, [data-part="side-menu"], [data-part="back"], [data-part="forward"]',
        ),
      ]
        .map((part) => part.getBoundingClientRect())
        .filter((rect) => rect.width > 0);
      return {
        visible: overlay?.visible === true,
        area: area === undefined ? null : { x: area.x, width: area.width, height: area.height },
        left: Math.min(...parts.map((r) => r.left)),
        right: Math.max(...parts.map((r) => r.right)),
      };
    });
    const { area } = row;
    check(
      `at ${String(zoom * 100)} % the system's controls stand over the 48 px row, clear of its buttons`,
      row.visible &&
        area !== null &&
        Math.abs(area.height - 48) < 1 &&
        row.left >= area.x &&
        row.right <= area.x + area.width,
      JSON.stringify(row),
    );
  }
  await scale(1);
  const press = (command: string) =>
    electron.evaluate(({ BrowserWindow }, name) => {
      BrowserWindow.getAllWindows()[0]?.emit("app-command", {}, name);
    }, command);
  await page.getByRole("link", { name: /^Inbox/ }).click();
  await page.waitForURL(/\/inbox$/);
  await page.getByRole("link", { name: /^Open/ }).click();
  await page.waitForURL(/\/open$/);
  await press("browser-backward");
  await page.waitForTimeout(1_000);
  check("a side button steps back once", page.url().endsWith("/inbox"), shown(page.url()));
  await press("browser-forward");
  await page.waitForTimeout(1_000);
  check("the other steps forward once", page.url().endsWith("/open"), shown(page.url()));
}

/**
 * Settings > About in the real window: the window's row is the build of the app's own package.json,
 * which the main process hands the page, and the service's is the same.
 */
async function aboutNamesWindow(page: WindowPage): Promise<void> {
  const own = JSON.parse(
    readFileSync(join(app(), "..", "resources", "app", "package.json"), "utf8"),
  ) as { version: string; build: string };
  await page.getByRole("link", { name: "Settings" }).click();
  const settings = page.getByRole("dialog", { name: "Settings" });
  await settings.getByRole("link", { name: "About" }).click();
  const row = (name: string) =>
    settings.locator("dt", { hasText: new RegExp(`^${name}$`, "u") }).locator("+ dd");
  const window = await row("This window").innerText({ timeout: 30_000 });
  const service = await row("TTasks").innerText();
  check(
    "Settings > About names the window's own build, which the service runs",
    window === `${own.version}, build ${own.build}` && window === service,
    `window ${window}, service ${service}`,
  );
  await page.keyboard.press("Escape");
  await settings.waitFor({ state: "hidden" });
}

/** The window's own bound on a sign-in (apps/desktop main.ts): a start that takes longer failed. */
const SIGN_IN_MS = 120_000;

/**
 * Start TTasks again, as the page's button asks for it (after an update the window is the old
 * build). The window's process ends; then, and only then, the install's own command starts the
 * installed version's window, which takes the single-instance lock, signs in and opens the space
 * the old window showed. The new window has no Playwright handle: it is seen as step 3 sees one, by
 * its process, and its sign-in by the requests the service logs (a route and a status, nothing
 * more).
 */
async function startsAgain(page: WindowPage, electron: ElectronApplication): Promise<void> {
  const space = /^\/s\/(sp_[0-9a-z]{26})\//u.exec(new URL(page.url()).pathname)?.[1] ?? "";
  const log = join(data, "state", "logs", "service.log");
  const from = statSync(log).size;
  const old = electron.process();
  const ended = new Promise<boolean>((done) => {
    if (old.exitCode !== null || old.signalCode !== null) done(true);
    old.once("exit", () => {
      done(true);
    });
    setTimeout(() => {
      done(false);
    }, SIGN_IN_MS).unref();
  });
  // The page goes with its window: the call may not return.
  await page
    .evaluate(() => {
      (globalThis as unknown as { ttasksDesktop: { restart(): void } }).ttasksDesktop.restart();
    })
    .catch(() => undefined);
  check("Start TTasks again ends the window", await ended);
  // The window's main process: the program itself, without the `--type=` of Chromium's helpers.
  const mains = () =>
    run("pgrep", ["-af", app()])
      .stdout.split(NL)
      .filter((line) => line.split(" ")[1] === app() && !line.includes("--type="));
  const said = () => readFileSync(log).subarray(from).toString("utf8");
  const signedIn = () =>
    said().includes('"route":"redeem","status":200') &&
    said().includes('"route":"ws_ticket","status":200');
  let found = mains();
  for (const until = Date.now() + SIGN_IN_MS; Date.now() < until;) {
    if (found.length === 1 && signedIn()) break;
    run("sleep", ["0.2"]);
    found = mains();
  }
  check("and one window of the install starts again", found.length === 1, found.join(NL));
  check("signed in to the service, its page live on the feed", signedIn());
  check(
    "at the space it showed",
    space !== "" && found[0]?.includes(`--ttasks-space=${space}`) === true,
    found.join(NL),
  );
}

/** The end of the run at its first failed step: what follows would only wait on what is broken. */
class Stopped extends Error {}

function check(what: string, ok: boolean, detail = ""): void {
  console.log(`${ok ? "ok" : "FAILED"}: ${what}`);
  if (detail !== "") console.log(scrub(detail));
  if (!ok) {
    process.exitCode = 1;
    throw new Stopped(what);
  }
}

/** A session of the person's class over the service's socket, as a terminal's would be. */
function personSession() {
  return classSession(data, readServiceJson(data)?.endpoint?.path ?? "", "cli-interactive");
}

/** The window's binary, in the version folder current names (as the process lists it). */
const app = () =>
  join(
    root,
    "versions",
    readlinkSync(join(root, "current")).split("/").pop() ?? "",
    "app",
    "ttasks-app",
  );
const windows = () =>
  existsSync(join(root, "current")) ? run("pgrep", ["-f", app()]).stdout.trim() : "";

/** Whether every process of `binary` has ended, waiting for that up to 60 s. */
function gone(binary: string): boolean {
  for (let i = 0; i < 600; i += 1) {
    if (run("pgrep", ["-f", binary]).stdout.trim() === "") return true;
    run("sleep", ["0.1"]);
  }
  return false;
}

/** Ends every window process of this install, and waits until none runs. */
function closeWindows(): void {
  if (!existsSync(join(root, "current"))) return;
  run("pkill", ["-f", app()]);
  for (let i = 0; i < 100 && windows() !== ""; i += 1) run("sleep", ["0.1"]);
}

function sysctl(value: 0 | 1): void {
  run("sudo", ["sysctl", "-w", `kernel.apparmor_restrict_unprivileged_userns=${String(value)}`]);
}

const before = readFileSync("/proc/sys/kernel/apparmor_restrict_unprivileged_userns", "utf8");
try {
  sysctl(0);
  rmSync(root, { recursive: true, force: true });

  // 1. The one line's bootstrap, from the build's folder: the daily install, then the window.
  const bootstrap = ["install.sh", "install-test.sh"].find((name) => existsSync(join(dist, name)));
  const installed = run("sh", [join(dist, bootstrap ?? "install.sh"), "--source", dist]);
  check(
    "the bootstrap installs",
    installed.status === 0,
    `${installed.stdout}\n${installed.stderr}`,
  );
  check("the command is in ~/.local/bin", run(command, ["version"]).status === 0);
  const text = existsSync(entry) ? readFileSync(entry, "utf8") : "";
  check(
    "the launcher entry is in the app grid's folder, running the command and naming the window's class",
    text.includes(`Exec="${command}" open\n`) &&
      text.includes(`StartupWMClass=${DESKTOP_APP_ID}\n`),
    text,
  );
  check(
    "the install asked the user service manager for the login service",
    existsSync(account.systemctlLog) &&
      readFileSync(account.systemctlLog, "utf8").includes("--user"),
  );
  check(
    "the first install opened the window and said so",
    windows() !== "" && installed.stdout.includes(IN_WINDOW),
    installed.stdout,
  );
  const tree = run("xwininfo", ["-root", "-tree"]).stdout;
  check(
    "the window's class is the entry's StartupWMClass",
    tree.includes(`("${DESKTOP_APP_ID}" "${DESKTOP_APP_ID}")`),
    tree
      .split("\n")
      .filter((line) => line.includes("TTasks"))
      .join("\n"),
  );
  closeWindows();
  // The same line again is a repair: it opens nothing.
  const repaired = run("sh", [join(dist, bootstrap ?? "install.sh"), "--source", dist]);
  check(
    "the bootstrap run again repairs the install and opens no window",
    repaired.status === 0 && !repaired.stdout.includes(IN_WINDOW) && windows() === "",
    `${repaired.stdout}\n${repaired.stderr}`,
  );
  const user = await personSession();
  try {
    await ownSpace(user, { name: "Smoke", path: join(home, "ttasks-smoke-spaces", "smoke") });
  } finally {
    user.close();
  }
  check("a space", true);
  // A few tasks for Today in the pictures: an extra, whatever they answer.
  for (const title of ["Water the garden", "Answer the clinic about sync delays"]) {
    ttasks("add", title, "--focus");
  }
  ttasks("add", "Prepare the sprint demo", "--due", "today");

  // 2. The window itself.
  const electron = await _electron.launch({ executablePath: app(), env, timeout: 60_000 });
  let restarted = false;
  try {
    const page = await electron.firstWindow();
    // The space's route, or the window's own status page with its Try again (a failed sign-in),
    // whichever comes first: a failure ends the wait at once.
    const landed = await Promise.race([
      page
        .waitForURL(/^http:\/\/127\.0\.0\.1:\d+\/s\/sp_[0-9a-z]{26}\//, { timeout: 120_000 })
        .then(
          () => true,
          () => false,
        ),
      page
        .locator("#again")
        .waitFor({ state: "visible", timeout: 120_000 })
        .then(
          () => false,
          () => false,
        ),
    ]);
    const said = landed
      ? ""
      : await page
          .locator("main")
          .first()
          .innerText({ timeout: 1_000 })
          .catch(() => "");
    check(
      "the window signs in and lands on the space",
      landed,
      `it shows ${shown(page.url())} ${said}`,
    );
    if (landed) await pictures(page, electron);
    const origin = new URL(page.url()).origin;
    const keys = await page.evaluate(() => Object.keys(localStorage));
    check("no token in the window's localStorage", !keys.includes("ttasks.token"), keys.join());
    if (landed) await aboutNamesWindow(page);
    if (landed) await scaleKeys(page, electron);
    if (landed) await titleBar(page, electron);
    // The page's own globals, typed for this Node file.
    type Page = { open(url: string): unknown; location: { href: string } };
    const popup = await page.evaluate(
      () => (globalThis as unknown as Page).open("https://example.com/") === null,
    );
    check("a popup is refused", popup && electron.windows().length === 1);
    await page.evaluate(() => {
      (globalThis as unknown as Page).location.href = "https://example.com/";
    });
    await page.waitForLoadState();
    check(
      "a navigation away stays on the service",
      new URL(page.url()).origin === origin,
      `it shows ${shown(page.url())}`,
    );
    restarted = true;
    await startsAgain(page, electron);
  } finally {
    // A window that started again is the install's, not Playwright's: closeWindows ends it.
    if (!restarted) await electron.close();
  }
  closeWindows();

  // 3. The launcher, with the sandbox allowed.
  const first = ttasks("open");
  check("ttasks open shows the window", first.stdout === IN_WINDOW, first.stderr);
  const second = ttasks("open");
  check("a second ttasks open is handed to it", second.stdout === IN_WINDOW, second.stderr);
  closeWindows();

  // 4. The kernel refuses the sandbox: the browser, never a window without it.
  sysctl(1);
  rmSync(opened, { force: true });
  const refused = ttasks("open");
  const url = existsSync(opened) ? readFileSync(opened, "utf8") : "";
  check("a refused sandbox opens the browser", refused.stdout === IN_BROWSER, refused.stderr);
  const withReason = /#k=[A-Za-z0-9_-]{43}&w=apparmor$/m.test(url);
  check(
    "with the reason for the page's notice",
    withReason,
    withReason ? "" : `the opener got ${url === "" ? "nothing" : "another URL"}`,
  );
  check("and no window runs", windows() === "");

  // 5. The administrator's profile from the notice.
  const profile = run("sh", ["-c", APPARMOR_COMMANDS]);
  check("the AppArmor profile loads", profile.status === 0, profile.stderr);
  const allowed = ttasks("open");
  check("the window shows with its sandbox", allowed.stdout === IN_WINDOW, allowed.stderr);

  // 6. The uninstall, at a terminal (`script` gives it one), with the window still open.
  const binary = app();
  const removed = run("script", ["-qec", `'${command}' uninstall --yes`, "/dev/null"]);
  check("ttasks uninstall finishes", removed.status === 0, removed.stdout);
  // The uninstall hands the quit to the open window and goes on; the window ends a moment later.
  check("the window closed", gone(binary));
  check(
    "the entry, the command and the program are gone",
    !existsSync(entry) && !existsSync(command) && !existsSync(join(root, "versions")),
  );
  check("the data folder stays", existsSync(join(data, "state")));
} catch (error) {
  if (!(error instanceof Stopped)) {
    const text = error instanceof Error ? (error.stack ?? error.message) : String(error);
    console.log("FAILED: the smoke ran to its end");
    console.log(scrub(text));
    process.exitCode = 1;
  }
} finally {
  closeWindows();
  run("sudo", [
    "sh",
    "-c",
    "apparmor_parser -R /etc/apparmor.d/ttasks; rm -f /etc/apparmor.d/ttasks",
  ]);
  sysctl(before.trim() === "1" ? 1 : 0);
  // Stopped as `ttasks service stop` stops it, if the uninstall did not: that command, too, is the
  // person's.
  const user = await personSession().catch(() => undefined);
  await user?.call("service/shutdown", {}, { timeoutMs: 10_000 }).catch(() => undefined);
  user?.close();
}
