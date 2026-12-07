import { describe, expect, test } from "vitest";
import {
  boundsToOpen,
  checkedTarget,
  currentOf,
  onOrigin,
  opensOutside,
  refusalOf,
  readPlace,
  readSignIn,
  restartArgs,
  routeOf,
  shortcutArg,
  shortcutOf,
  SHORTCUT_ARG,
  signInArgs,
  spaceOfPath,
  targetOf,
  themeSourceOf,
  versionFolderOf,
  ownInstall,
  copyIsStale,
} from "../src/rules.ts";
import { say, WINDOW_WORDS } from "../src/words.ts";
import catalogue from "@ttasks/web/messages" with { type: "json" };
import { readScale, scaleKeyOf, SCALES, scaleText, stepScale } from "../src/scale.ts";
import { buildArgument, buildOf } from "../src/channels.ts";
import { appMenu } from "../src/menu.ts";

const SPACE = "sp_0123456789abcdefghjkmnpqrs";
const CODE = "A".repeat(42) + "_";
const OWN = { version: "0.2.0", build: "abcdef012345" };

describe("[A2.desktop.window-rules] the window's rules", () => {
  test("a start names a space's ID and a task's reference, checked; anything else is dropped", () => {
    expect(targetOf(["ttasks-app", `--ttasks-space=${SPACE}`, "--ttasks-task=M-14"])).toEqual({
      space: SPACE,
      task: "M-14",
    });
    expect(targetOf(["--ttasks-space=Mira", "--ttasks-task=a b"])).toEqual({});
    expect(checkedTarget({ space: SPACE, task: "<script>" })).toEqual({ space: SPACE });
    expect(checkedTarget("nonsense")).toEqual({});
    expect(signInArgs({ space: SPACE, task: "M-1" })).toEqual([
      "open",
      "--print-url",
      "--json",
      "--space",
      SPACE,
      "--task",
      "M-1",
    ]);
    expect(routeOf({ space: SPACE, task: "M-1" })).toBe(`/s/${SPACE}/task/M-1`);
    expect(routeOf({ task: "M-1" })).toBe("/task/M-1");
    expect(routeOf({})).toBeUndefined();
  });

  test("only a loopback sign-in URL of the command's exact shape is loaded", () => {
    const url = `http://127.0.0.1:4100/#k=${CODE}&to=${encodeURIComponent(`/s/${SPACE}`)}`;
    const service = OWN;
    expect(readSignIn(JSON.stringify({ url, port: 4100, service }), OWN, undefined)).toEqual({
      url,
      origin: "http://127.0.0.1:4100",
    });
    for (const bad of [
      `http://example.com:4100/#k=${CODE}`,
      `http://127.0.0.1:4100/elsewhere#k=${CODE}`,
      `http://127.0.0.1:99999/#k=${CODE}`,
      `file:///etc/passwd#k=${CODE}`,
      `http://127.0.0.1:4100/#k=short`,
    ]) {
      expect(readSignIn(JSON.stringify({ url: bad, service }), OWN, undefined)).toBeUndefined();
    }
    expect(readSignIn(JSON.stringify({ url }), OWN, undefined)).toBeUndefined();
    expect(readSignIn("not json", OWN, undefined)).toBeUndefined();
    expect(
      readSignIn(
        JSON.stringify({ error: { code: "x", message: "Not running.", hint: "Run it." } }),
        OWN,
        undefined,
      ),
    ).toEqual({ error: { message: "Not running.", hint: "Run it." } });
  });

  test("a service of another build is refused; without an install to judge by, both builds are named", () => {
    const url = `http://127.0.0.1:4100/#k=${CODE}`;
    for (const [service, installed] of [
      [{ version: "0.1.0", build: "abcdef012345" }, undefined],
      [{ version: "0.2.0", build: "0123456789ab" }, "0.2.0"],
      [{ version: "0.1.0", build: "abcdef012345" }, "0.3.0"],
    ] as const) {
      const answer = readSignIn(JSON.stringify({ url, service }), OWN, installed);
      expect(answer).toEqual({
        error: {
          message: `The service that runs is version ${service.version} (${service.build}), and this window is 0.2.0 (abcdef012345): they must be the same build.`,
          hint: "Run: ttasks service restart",
        },
      });
      // The refusal carries no part of the sign-in.
      expect(JSON.stringify(answer)).not.toContain(CODE);
    }
  });

  test("after an update the side that is behind is named, with what brings the two in line", () => {
    const url = `http://127.0.0.1:4100/#k=${CODE}`;
    const newer = { version: "0.3.0", build: "0123456789ab" };
    // The install runs the service's version: this window is the old one, and starts again.
    const behind = readSignIn(JSON.stringify({ url, service: newer }), OWN, "0.3.0");
    expect(behind).toEqual({
      error: {
        message: "TTasks was updated. This window still runs the old version.",
        restart: true,
      },
    });
    expect(JSON.stringify(behind)).not.toContain(CODE);
    // The install is this window's version: the service is the old one, and restarts.
    const older = { version: "0.1.0", build: "0123456789ab" };
    expect(readSignIn(JSON.stringify({ url, service: older }), OWN, "0.2.0")).toEqual({
      error: {
        message:
          "TTasks 0.2.0 is installed, and the service still runs 0.1.0: run ttasks service restart to switch.",
      },
    });
  });

  test("the window's words are the page's, plain, with every value filled", () => {
    for (const id of WINDOW_WORDS) {
      expect(catalogue[id]).toMatch(/^[^{}']*(?:\{\w+\}[^{}']*)*$/);
      expect(say(id, { version: "1", running: "0" })).not.toMatch(/[{}]/);
    }
    expect(say("app.startAgain")).toBe("Start TTasks again");
  });

  test("the installed version is read from current; starting again keeps the space shown", () => {
    expect(currentOf("versions/0.3.0", "linux")).toBe("0.3.0");
    expect(currentOf("0.3.0", "win32")).toBe("0.3.0");
    expect(currentOf("/elsewhere/0.3.0", "linux")).toBeUndefined();
    expect(currentOf("versions/..", "linux")).toBeUndefined();
    expect(currentOf("", "win32")).toBeUndefined();
    expect(spaceOfPath(`/s/${SPACE}/settings/about`)).toBe(SPACE);
    expect(spaceOfPath("/s/Mira/")).toBeUndefined();
    expect(spaceOfPath(undefined)).toBeUndefined();
    expect(restartArgs(SPACE)).toEqual(["open", "--space", SPACE]);
    expect(restartArgs(undefined)).toEqual(["open"]);
  });

  test("the window stays on the service's origin; a web or mail link goes to the default app", () => {
    const origin = "http://127.0.0.1:4100";
    expect(onOrigin("http://127.0.0.1:4100/s/x", origin)).toBe(true);
    expect(onOrigin("http://127.0.0.1:4101/", origin)).toBe(false);
    expect(onOrigin("http://localhost:4100/", origin)).toBe(false);
    expect(onOrigin("http://127.0.0.1:4100/", undefined)).toBe(false);
    for (const link of ["https://example.com/a", "http://example.com/", "mailto:ana@example.com"]) {
      expect(opensOutside(link), link).toBe(true);
    }
    for (const link of [
      "file:///home",
      "javascript:alert(1)",
      "smb://server/share",
      "vscode://x",
    ]) {
      expect(opensOutside(link), link).toBe(false);
    }
  });

  test("a refusal says the system's own words, or nothing when it gave none", () => {
    expect(refusalOf(new Error("Failed to open: Application not found (0x483)"))).toBe(
      "Application not found (0x483)",
    );
    expect(refusalOf(new Error("Failed to open URL"))).toBe("");
    expect(refusalOf("no error")).toBe("");
  });

  test("the saved place comes back only on a display that is connected now", () => {
    const place = readPlace({
      bounds: { x: 100, y: 50, width: 900, height: 700 },
      maximized: true,
    });
    expect(place).toEqual({ bounds: { x: 100, y: 50, width: 900, height: 700 }, maximized: true });
    const display = { x: 0, y: 0, width: 1920, height: 1080 };
    expect(boundsToOpen(place, [display])).toEqual(place?.bounds);
    // The display it was on is gone: the default place.
    expect(boundsToOpen(place, [{ x: 2000, y: 0, width: 1920, height: 1080 }])).toBeUndefined();
    expect(readPlace({ bounds: { x: 0, y: 0, width: 10, height: 10 } })).toBeUndefined();
    expect(readPlace({ bounds: { x: "0" } })).toBeUndefined();
    expect(readPlace(null)).toBeUndefined();
  });

  test("a start asks for the Start menu shortcut only with absolute Windows paths, an .lnk, an .exe and plain arguments", () => {
    const asked = {
      path: String.raw`C:\Users\mira\AppData\Roaming\Microsoft\Windows\Start Menu\Programs\TTasks.lnk`,
      target: String.raw`C:\Users\mira\.local\bin\ttasksw.exe`,
      args: "open",
      icon: String.raw`C:\Users\mira\.local\bin\ttasksw.exe`,
    };
    expect(shortcutOf(["app.exe", shortcutArg(asked)])).toEqual(asked);
    expect(shortcutOf(["app.exe"])).toBeUndefined();
    expect(shortcutOf([`${SHORTCUT_ARG}not-json`])).toBeUndefined();
    for (const bad of [
      { ...asked, path: "TTasks.lnk" },
      { ...asked, path: String.raw`C:\x\TTasks.url` },
      { ...asked, target: String.raw`C:\x\ttasksw.bat` },
      { ...asked, args: "open & calc" },
      { ...asked, icon: String.raw`\\server\share\a.exe` },
    ]) {
      expect(shortcutOf([shortcutArg(bad)]), JSON.stringify(bad)).toBeUndefined();
    }
  });
});

describe("[A2.desktop.scale] the window's scale: the keys step it, and it is there after a restart", () => {
  const key = (k: string, mods: { control?: boolean; meta?: boolean; alt?: boolean } = {}) => ({
    type: "keyDown",
    key: k,
    control: mods.control ?? false,
    meta: mods.meta ?? false,
    alt: mods.alt ?? false,
  });

  test("Ctrl + and Ctrl - step through the sizes and stop at the ends; Ctrl 0 is 100 %", () => {
    let scale = 1;
    const press = (k: string) => {
      const step = scaleKeyOf(key(k, { control: true }), false);
      if (step !== undefined) scale = stepScale(scale, step);
    };
    press("=");
    expect(scale).toBe(1.1);
    press("+");
    expect(scale).toBe(1.25);
    for (let i = 0; i < 10; i += 1) press("+");
    expect(scale).toBe(Math.max(...SCALES));
    press("0");
    expect(scale).toBe(1);
    for (let i = 0; i < 10; i += 1) press("-");
    expect(scale).toBe(Math.min(...SCALES));
    expect(SCALES).toContain(1);
  });

  test("only Ctrl, or Cmd on a Mac, makes a scale key; AltGr typing a character does not", () => {
    expect(scaleKeyOf(key("+"), false)).toBeUndefined();
    expect(scaleKeyOf(key("+", { meta: true }), false)).toBeUndefined();
    expect(scaleKeyOf(key("+", { meta: true }), true)).toBe("in");
    expect(scaleKeyOf(key("+", { control: true }), true)).toBeUndefined();
    expect(scaleKeyOf(key("+", { control: true, alt: true }), false)).toBeUndefined();
    expect(scaleKeyOf(key("k", { control: true }), false)).toBeUndefined();
    expect(scaleKeyOf({ ...key("-", { control: true }), type: "keyUp" }, false)).toBeUndefined();
  });

  test("the kept scale comes back; one this build does not offer is its nearest size", () => {
    for (const scale of SCALES) expect(readScale(scaleText(scale))).toBe(scale);
    expect(readScale(scaleText(1.3))).toBe(1.25);
    expect(readScale(scaleText(4))).toBe(Math.max(...SCALES));
    expect(readScale("{}")).toBe(1);
    expect(readScale("not json")).toBe(1);
    expect(readScale('{"scale":"2"}')).toBe(1);
  });
});

describe("[A2.desktop.build] the page learns the window's own build", () => {
  test("the build the window starts its page with is the one the page reads", () => {
    const own = { version: "0.4.0", build: "abc123" };
    expect(buildOf(["electron", "--type=renderer", buildArgument(own)])).toEqual(own);
  });

  test("without that argument, or with another shape, the page reads none", () => {
    expect(buildOf(["electron", "--type=renderer"])).toBeNull();
    expect(buildOf(["--ttasks-build=0.4.0"])).toBeNull();
    expect(buildOf(["--ttasks-build=0.4.0 abc extra"])).toBeNull();
  });
});

describe("[A2.desktop.theme] the title bar takes the page's theme", () => {
  test("Sumi makes it dark, Washi light, and the system's theme the system's", () => {
    expect(themeSourceOf("sumi")).toBe("dark");
    expect(themeSourceOf("washi")).toBe("light");
    expect(themeSourceOf("system")).toBe("system");
  });

  test("anything else changes nothing", () => {
    for (const value of [undefined, "", "dark", "constructor", "__proto__", 1, null]) {
      expect(themeSourceOf(value)).toBeUndefined();
    }
  });
});

describe("[A2.desktop.own-install] the window finds its version folder from its own executable", () => {
  test("Linux and Windows keep it in app/, macOS inside TTasks.app", () => {
    expect(versionFolderOf("/r/versions/1.0.0/app/ttasks-app", "linux")).toBe("/r/versions/1.0.0");
    expect(versionFolderOf("C:\\r\\versions\\1.0.0\\app\\ttasks-app.exe", "win32")).toBe(
      "C:\\r\\versions\\1.0.0",
    );
    expect(
      versionFolderOf("/r/versions/1.0.0/app/TTasks.app/Contents/MacOS/TTasks", "darwin"),
    ).toBe("/r/versions/1.0.0");
  });

  test("macOS: the copy in ~/Applications belongs to the daily install and runs current's command", () => {
    const daily = "/Users/m/.local/share/ttasks";
    expect(
      ownInstall("/r/versions/1.0.0/app/TTasks.app/Contents/MacOS/TTasks", "darwin", daily),
    ).toEqual({ versionFolder: "/r/versions/1.0.0", root: "/r", copy: false });
    expect(
      ownInstall("/Users/m/Applications/TTasks.app/Contents/MacOS/TTasks", "darwin", daily),
    ).toEqual({ versionFolder: `${daily}/current`, root: daily, copy: true });
    expect(ownInstall("/somewhere/app/ttasks-app", "linux", daily)).toEqual({
      versionFolder: "/somewhere",
      root: undefined,
      copy: false,
    });
  });

  test("a copy of another build than current's starts the installed one; with no install it stays", () => {
    const own = { version: "1.0.0", build: "abc" };
    expect(copyIsStale(own, { version: "1.0.0", build: "abc" })).toBe(false);
    expect(copyIsStale(own, { version: "1.1.0", build: "def" })).toBe(true);
    expect(copyIsStale(own, { version: "1.0.0", build: "def" })).toBe(true);
    expect(copyIsStale(own, undefined)).toBe(false);
  });
});

describe("[A2.desktop.menu] the Mac app menu has Settings… under About, on Command-comma", () => {
  test("Settings… asks the page for Settings; the app's own items stay, About first and Quit last", () => {
    let asked = 0;
    const menu = appMenu("TTasks", () => {
      asked += 1;
    });
    const items = Array.isArray(menu.submenu) ? menu.submenu : [];
    const settings = items.find((item) => item.label === "Settings…");
    expect(settings?.accelerator).toBe("Command+,");
    (settings?.click as (() => void) | undefined)?.();
    expect(asked).toBe(1);
    const roles = items.flatMap((item) => item.role ?? []);
    expect(roles).toEqual(["about", "services", "hide", "hideOthers", "unhide", "quit"]);
    expect(items.indexOf(settings ?? {})).toBe(2);
  });
});
