// THROWAWAY PROBE, never merged: a web link in the window on main's code, clicked through
// Playwright and with the system's own mouse (SendInput on Windows), with what the window saw.
import { spawnSync } from "node:child_process";
import { expect } from "@playwright/test";
import { test } from "./fixture.ts";
import { openWindow, windowTests, type Window } from "./window.ts";

windowTests();

const TASK = "See [LUM-212](https://tickets.example/LUM-212) and https://clinic.example/hours.";

async function taskWindow(world: Parameters<typeof openWindow>[0]): Promise<Window> {
  const added = (await world.op(world.mira.id, "task.add", {
    tasks: [{ title: `Probe ${String(Date.now())}`, description: TASK }],
  })) as { tasks: readonly { ref: string }[] };
  const window = await openWindow(world, `/s/${world.mira.id}/task/${added.tasks[0]?.ref ?? ""}`);
  await window.electron.evaluate(({ BrowserWindow }) => {
    const seen: string[] = [];
    Object.assign(globalThis, { seen });
    const win = BrowserWindow.getAllWindows()[0];
    win?.webContents.on("input-event", (_e, input) => {
      if (input.type !== "mouseMove") seen.push(input.type);
    });
  });
  return window;
}

const seen = (window: Window) =>
  window.electron.evaluate(() => (globalThis as unknown as { seen: string[] }).seen);

/** A left click with the system's mouse at a point of the page, in the window's own coordinates. */
async function realClick(window: Window, x: number, y: number): Promise<string> {
  const at = await window.electron.evaluate(
    ({ BrowserWindow, app, screen }, point) => {
      const win = BrowserWindow.getAllWindows()[0];
      if (win === undefined) return undefined;
      win.setAlwaysOnTop(true);
      app.focus({ steal: true });
      win.focus();
      const b = win.getContentBounds();
      const dip = { x: Math.round(b.x + point.x), y: Math.round(b.y + point.y) };
      return process.platform === "win32" ? screen.dipToScreenPoint(dip) : dip;
    },
    { x, y },
  );
  if (at === undefined) return "no window";
  await window.page.waitForTimeout(1_000);
  if (process.platform === "win32") {
    const script = `
Add-Type @"
using System; using System.Runtime.InteropServices;
public static class M {
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint f, uint x, uint y, uint d, UIntPtr e);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, System.Text.StringBuilder s, int n);
}
"@
[M]::SetProcessDPIAware() | Out-Null
$t = New-Object System.Text.StringBuilder 256
[M]::GetWindowText([M]::GetForegroundWindow(), $t, 256) | Out-Null
"foreground: $t"
[M]::SetCursorPos(${String(at.x)}, ${String(at.y)}) | Out-Null
Start-Sleep -Milliseconds 200
[M]::mouse_event(2, 0, 0, 0, [UIntPtr]::Zero)
Start-Sleep -Milliseconds 80
[M]::mouse_event(4, 0, 0, 0, [UIntPtr]::Zero)
"clicked ${String(at.x)},${String(at.y)}"`;
    const r = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], {
      encoding: "utf8",
    });
    return `${r.stdout.trim()} ${r.stderr.trim()}`;
  }
  const tool = process.env["PROBE_CLICK"];
  if (process.platform === "darwin" && tool !== undefined) {
    return spawnSync(tool, [String(at.x), String(at.y)], { encoding: "utf8" }).stdout.trim();
  }
  return "no system click here";
}

test("[A2.desktop.links] probe: a Playwright click on a web link in the window", async ({
  world,
}) => {
  const window = await taskWindow(world);
  try {
    await window.page.getByRole("link", { name: "LUM-212", exact: true }).click();
    await window.page.waitForTimeout(2_000);
    console.log(
      `PROBE playwright: ${process.platform} seen=${JSON.stringify(await seen(window))} opened=${JSON.stringify(await window.opened())} url=${new URL(window.page.url()).pathname}`,
    );
    expect(await window.opened()).toEqual(["https://tickets.example/LUM-212"]);
  } finally {
    await window.close();
  }
});

test("[A2.desktop.links] probe: a system mouse click on a web link in the window", async ({
  world,
}) => {
  test.skip(
    process.platform !== "win32" && process.env["PROBE_CLICK"] === undefined,
    "a system click: Windows, or PROBE_CLICK on a Mac",
  );
  const window = await taskWindow(world);
  try {
    const link = window.page.getByRole("link", { name: "LUM-212", exact: true });
    await link.scrollIntoViewIfNeeded();
    const box = await link.boundingBox();
    if (box === null) throw new Error("no link box");
    const said = await realClick(window, box.x + box.width / 2, box.y + box.height / 2);
    await window.page.waitForTimeout(3_000);
    console.log(
      `PROBE system: ${process.platform} ${said} seen=${JSON.stringify(await seen(window))} opened=${JSON.stringify(await window.opened())} url=${new URL(window.page.url()).pathname} windows=${String(window.electron.windows().length)}`,
    );
    expect(await window.opened()).toEqual(["https://tickets.example/LUM-212"]);
  } finally {
    await window.close();
  }
});

test("[A2.desktop.links] probe: a system click with the real openExternal, and what Windows started", async ({
  world,
}) => {
  test.skip(process.platform !== "win32", "Windows only");
  const window = await taskWindow(world);
  try {
    await window.electron.evaluate((main) => {
      const g = globalThis as unknown as {
        realOpen: (u: string) => Promise<void>;
        opened: string[];
        results: string[];
      };
      g.results = [];
      main.shell.openExternal = (url: string) => {
        g.opened.push(url);
        return g.realOpen(url).then(
          () => {
            g.results.push(`${url}: resolved`);
          },
          (error: unknown) => {
            g.results.push(`${url}: rejected ${String(error)}`);
          },
        );
      };
    });
    for (const name of ["LUM-212"]) {
      const link = window.page.getByRole("link", { name, exact: true });
      const box = await link.boundingBox();
      if (box === null) throw new Error("no link box");
      console.log(
        `PROBE real-open click: ${await realClick(window, box.x + box.width / 2, box.y + box.height / 2)}`,
      );
    }
    await window.page.waitForTimeout(8_000);
    const results = await window.electron.evaluate(
      () => (globalThis as unknown as { results: string[] }).results,
    );
    const procs = spawnSync(
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        "Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like '*tickets.example*' } | ForEach-Object { $_.Name }; '---default https:'; (Get-ItemProperty 'HKCU:\\Software\\Microsoft\\Windows\\Shell\\Associations\\UrlAssociations\\https\\UserChoice' -ErrorAction SilentlyContinue).ProgId",
      ],
      { encoding: "utf8" },
    );
    console.log(
      `PROBE real-open: seen=${JSON.stringify(await seen(window))} opened=${JSON.stringify(await window.opened())} results=${JSON.stringify(results)} started=${JSON.stringify(procs.stdout.trim())} err=${procs.stderr.trim().slice(0, 200)}`,
    );
  } finally {
    spawnSync("taskkill", ["/IM", "msedge.exe", "/F"], { stdio: "ignore" });
    await window.close();
  }
});
