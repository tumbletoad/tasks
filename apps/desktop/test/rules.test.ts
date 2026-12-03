import { describe, expect, test } from "vitest";
import {
  boundsToOpen,
  checkedTarget,
  isWebLink,
  onOrigin,
  readPlace,
  readSignIn,
  routeOf,
  shortcutArg,
  shortcutOf,
  SHORTCUT_ARG,
  signInArgs,
  targetOf,
} from "../src/rules.ts";
import { readScale, scaleKeyOf, SCALES, scaleText, stepScale } from "../src/scale.ts";
import { buildArgument, buildOf } from "../src/channels.ts";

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
    expect(readSignIn(JSON.stringify({ url, port: 4100, service }), OWN)).toEqual({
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
      expect(readSignIn(JSON.stringify({ url: bad, service }), OWN)).toBeUndefined();
    }
    expect(readSignIn(JSON.stringify({ url }), OWN)).toBeUndefined();
    expect(readSignIn("not json", OWN)).toBeUndefined();
    expect(
      readSignIn(
        JSON.stringify({ error: { code: "x", message: "Not running.", hint: "Run it." } }),
        OWN,
      ),
    ).toEqual({ error: { message: "Not running.", hint: "Run it." } });
  });

  test("a service of another version or build is refused, with the command that restarts it", () => {
    const url = `http://127.0.0.1:4100/#k=${CODE}`;
    for (const service of [
      { version: "0.1.0", build: "abcdef012345" },
      { version: "0.2.0", build: "0123456789ab" },
    ]) {
      const answer = readSignIn(JSON.stringify({ url, service }), OWN);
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

  test("the window stays on the service's origin; only web links go outside", () => {
    const origin = "http://127.0.0.1:4100";
    expect(onOrigin("http://127.0.0.1:4100/s/x", origin)).toBe(true);
    expect(onOrigin("http://127.0.0.1:4101/", origin)).toBe(false);
    expect(onOrigin("http://localhost:4100/", origin)).toBe(false);
    expect(onOrigin("http://127.0.0.1:4100/", undefined)).toBe(false);
    expect(isWebLink("https://example.com/a")).toBe(true);
    expect(isWebLink("file:///home")).toBe(false);
    expect(isWebLink("javascript:alert(1)")).toBe(false);
    expect(isWebLink("smb://server/share")).toBe(false);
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
