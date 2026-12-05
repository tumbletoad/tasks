// Terminal command lines, the chain and the acceptance rule of each adapter.
// Pure functions and a recording spawner: no terminal starts.
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test, vi } from "vitest";
import { envVar, PRODUCT_ID } from "@ttasks/brand";
import {
  acceptTerminal,
  ADAPTER_KIND,
  CONSOLE_ARGUMENTS,
  CONSOLE_PROGRAM,
  CONSOLE_SCRIPT,
  DEFAULT_TERMINAL,
  delegationChoice,
  DESKTOP_READ_MS,
  desktopReader,
  fileProbe,
  installedTerminals,
  linkKindOf,
  listedIds,
  osTerminalHost,
  parseDelegation,
  readDelegation,
  readDesktopTexts,
  readProgramFacts,
  readSmallText,
  regPath,
  startScript,
  scopeCommand,
  scopeProbe,
  scopeUnit,
  terminalChain,
  terminalChoice,
  terminalCommand,
  TerminalLauncher,
  windowsCommandLine,
  xdgListFiles,
  type AdapterApp,
  type BuiltCommand,
  type CaptureRequest,
  type CaptureResult,
  type ChainEntry,
  type SpawnRequest,
  type TerminalHost,
  type TerminalSettings,
  type XdgVars,
} from "../src/index.ts";

const TICKET = "0123456789ABCDEFGHJKMNPQ";
// The command in the layout's command folder: `~/.local/bin`.
const LINUX_TASKS = `/home/mira/.local/bin/${PRODUCT_ID}`;
const WIN_TASKS = `C:\\Users\\Mira\\.local\\bin\\${PRODUCT_ID}.exe`;
const LAUNCH = "la_00r5mfcw5rfzxb9enb2vg50z3g";
const POWERSHELL = "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe";

const shimOf = (product: string): string[] => [product, "shim", TICKET];

const APPLE = "/System/Applications/Utilities/Terminal.app/Contents/MacOS/Terminal";
const MAC_HOME = "/Users/mira";
const MAC_GHOSTTY = "/Applications/Ghostty.app/Contents/MacOS/ghostty";
const MAC_HOME_GHOSTTY = `${MAC_HOME}/Applications/Ghostty.app/Contents/MacOS/ghostty`;
const MAC_TASKS = `${MAC_HOME}/.${PRODUCT_ID}/bin/${PRODUCT_ID}`;
const MAC_START = `${MAC_HOME}/.${PRODUCT_ID}/state/launch/${LAUNCH}/start`;

describe("[A4.5.terminal.command-lines] every terminal runs the product's shim and nothing else", () => {
  test("golden argv per adapter and OS, compared as arrays: fixed flags, then <tasks> shim <ticket>", () => {
    const linux = (app: AdapterApp, program: string, linkKind?: "direct" | "handoff") =>
      terminalCommand({
        app,
        program,
        shim: shimOf(LINUX_TASKS),
        platform: "linux",
        ...(linkKind === undefined ? {} : { linkKind }),
      });
    expect(linux("ghostty", "/home/mira/.local/bin/ghostty")).toEqual({
      app: "ghostty",
      kind: "direct",
      argv: ["/home/mira/.local/bin/ghostty", "-e", LINUX_TASKS, "shim", TICKET],
      detached: true,
    });
    expect(linux("gnome-terminal", "/usr/bin/gnome-terminal")).toEqual({
      app: "gnome-terminal",
      kind: "handoff",
      argv: ["/usr/bin/gnome-terminal", "--", LINUX_TASKS, "shim", TICKET],
      detached: true,
    });
    expect(linux("kitty", "/usr/bin/kitty")).toMatchObject({
      kind: "direct",
      argv: ["/usr/bin/kitty", LINUX_TASKS, "shim", TICKET],
    });
    expect(linux("wezterm", "/usr/bin/wezterm")).toMatchObject({
      kind: "direct",
      argv: [
        "/usr/bin/wezterm",
        "start",
        "--always-new-process",
        "--",
        LINUX_TASKS,
        "shim",
        TICKET,
      ],
    });
    expect(linux("konsole", "/usr/bin/konsole")).toMatchObject({
      kind: "direct",
      argv: ["/usr/bin/konsole", "--separate", "-e", LINUX_TASKS, "shim", TICKET],
    });
    expect(linux("x-terminal-emulator", "/usr/bin/x-terminal-emulator")).toMatchObject({
      kind: "handoff",
      argv: ["/usr/bin/x-terminal-emulator", "-e", LINUX_TASKS, "shim", TICKET],
    });
    expect(linux("x-terminal-emulator", "/usr/bin/x-terminal-emulator", "direct")).toMatchObject({
      kind: "direct",
    });

    const win = (app: AdapterApp, program: string | undefined, window?: "new" | "tabs") =>
      terminalCommand({
        app,
        program,
        shim: shimOf(WIN_TASKS),
        platform: "win32",
        ...(window === undefined ? {} : { window }),
      });
    const wt = "C:\\Users\\Mira\\AppData\\Local\\Microsoft\\WindowsApps\\wt.exe";
    expect(win("wt", wt)).toEqual({
      app: "wt",
      kind: "handoff",
      argv: [wt, "-w", "new", "new-tab", "--", WIN_TASKS, "shim", TICKET],
      detached: false,
    });
    expect(win("wt", wt, "tabs")).toMatchObject({
      argv: [wt, "-w", PRODUCT_ID, "new-tab", "--", WIN_TASKS, "shim", TICKET],
    });
    // The console: a hidden Windows PowerShell with a fixed script starts the shim through
    // ShellExecute, which gives it a console of its own; the product's command travels in the
    // starter's two variables, never in its argv or its script.
    expect(win("console", POWERSHELL)).toEqual({
      app: "console",
      kind: "starter",
      argv: [
        POWERSHELL,
        "-NoLogo",
        "-NoProfile",
        "-NonInteractive",
        "-ExecutionPolicy",
        "Bypass",
        "-Command",
        CONSOLE_SCRIPT,
      ],
      detached: false,
      env: { [CONSOLE_PROGRAM]: WIN_TASKS, [CONSOLE_ARGUMENTS]: `shim ${TICKET}` },
      hidden: true,
    });
    expect(CONSOLE_SCRIPT).toBe(
      "$ErrorActionPreference='Stop';" +
        "$s=[System.Diagnostics.ProcessStartInfo]::new();" +
        `$s.FileName=$env:${CONSOLE_PROGRAM};` +
        `$s.Arguments=$env:${CONSOLE_ARGUMENTS};` +
        "$s.UseShellExecute=$true;" +
        "[void][System.Diagnostics.Process]::Start($s)",
    );
    // No cmdlet (Verb-Noun): Windows PowerShell would search its module path for it first.
    expect(CONSOLE_SCRIPT).not.toMatch(/\b[A-Z][a-z]+-[A-Z][A-Za-z]+\b/);
    expect(win("console", undefined)).toEqual({ refused: "no_program" });
    // A product run from source: Node and its entry come first, as elements.
    expect(
      terminalCommand({
        app: "gnome-terminal",
        program: "/usr/bin/gnome-terminal",
        shim: ["/opt/node/bin/node", "/src/packages/cli/src/bin.ts", "shim", TICKET],
        platform: "linux",
      }),
    ).toMatchObject({
      argv: [
        "/usr/bin/gnome-terminal",
        "--",
        "/opt/node/bin/node",
        "/src/packages/cli/src/bin.ts",
        "shim",
        TICKET,
      ],
    });
  });

  test("no title, folder or task text is ever an element: the argv is the adapter's fixed flags and the shim", () => {
    const fixed: Readonly<Record<string, readonly string[]>> = {
      ghostty: ["-e"],
      "gnome-terminal": ["--"],
      kitty: [],
      wezterm: ["start", "--always-new-process", "--"],
      konsole: ["--separate", "-e"],
      "x-terminal-emulator": ["-e"],
    };
    for (const [app, flags] of Object.entries(fixed)) {
      const built = terminalCommand({
        app: app as AdapterApp,
        program: `/usr/bin/${app}`,
        shim: shimOf(LINUX_TASKS),
        platform: "linux",
      });
      expect("argv" in built && built.argv, app).toEqual([
        `/usr/bin/${app}`,
        ...flags,
        LINUX_TASKS,
        "shim",
        TICKET,
      ]);
      expect(ADAPTER_KIND[app as AdapterApp]).toBeDefined();
    }
  });

  test("macOS: Ghostty's own program with -e; Terminal gets the launch's start file through open", () => {
    const mac = (app: AdapterApp, program: string | undefined, extra = {}) =>
      terminalCommand({ app, program, shim: shimOf(MAC_TASKS), platform: "darwin", ...extra });
    expect(mac("ghostty", MAC_GHOSTTY)).toEqual({
      app: "ghostty",
      kind: "direct",
      argv: [MAC_GHOSTTY, "-e", MAC_TASKS, "shim", TICKET],
      detached: true,
    });
    const home = `${MAC_HOME}/test-home`;
    expect(mac("apple-terminal", APPLE, { startFile: MAC_START, installHome: home })).toEqual({
      app: "apple-terminal",
      kind: "starter",
      argv: ["/usr/bin/open", "-a", "/System/Applications/Utilities/Terminal.app", MAC_START],
      detached: true,
      program: APPLE,
      file: {
        path: MAC_START,
        text: [
          "#!/bin/sh",
          'rm -f -- "$0"',
          `${envVar("HOME")}='${home}'; export ${envVar("HOME")}`,
          `exec '${MAC_TASKS}' 'shim' '${TICKET}'`,
          "",
        ].join("\n"),
      },
    });
    // The ticket is in the file, never in open's argv.
    const built = mac("apple-terminal", APPLE, { startFile: MAC_START });
    expect("argv" in built && built.argv.join("\u0000")).not.toContain(TICKET);
    // No place for the start file, or a program outside an app's bundle: nothing to start.
    expect(mac("apple-terminal", APPLE)).toEqual({ refused: "no_program" });
    expect(mac("apple-terminal", "/usr/local/bin/terminal", { startFile: MAC_START })).toEqual({
      refused: "no_program",
    });
    // The Linux and Windows terminals do not exist on macOS; a custom command does.
    expect(mac("gnome-terminal", "/usr/bin/gnome-terminal")).toEqual({ refused: "not_on_this_os" });
    expect(
      terminalCommand({
        app: "custom",
        program: undefined,
        shim: shimOf(MAC_TASKS),
        platform: "darwin",
        custom: ["/Applications/kitty.app/Contents/MacOS/kitty", "{shim}"],
      }),
    ).toMatchObject({
      kind: "handoff",
      argv: ["/Applications/kitty.app/Contents/MacOS/kitty", MAC_TASKS, "shim", TICKET],
    });
  });

  test.skipIf(process.platform === "win32")(
    "the start file runs the product's command exactly, with the install's home, and removes itself",
    () => {
      const root = mkdtempSync(join(tmpdir(), "ttasks-start-"));
      try {
        // Folders with a space and an apostrophe: each element reaches the shim unchanged.
        const dir = join(root, "it's a folder");
        mkdirSync(dir);
        const out = join(root, "out.txt");
        const product = join(dir, "product");
        writeFileSync(
          product,
          `#!/bin/sh\n{ for a in "$@"; do printf '%s\\n' "$a"; done; printf 'home=%s\\n' "\${${envVar("HOME")}-unset}"; } > '${out}'\n`,
          { mode: 0o755 },
        );
        const entry = join(dir, "entry 'x'.ts");
        const run = (installHome: string | undefined) => {
          const file = join(root, "start");
          writeFileSync(file, startScript([product, entry, "shim", TICKET], installHome), {
            mode: 0o700,
          });
          const done = spawnSync("/bin/sh", [file], {
            env: { PATH: "/usr/bin:/bin", [envVar("HOME")]: "/stale" },
          });
          expect(done.status).toBe(0);
          expect(existsSync(file)).toBe(false);
          return readFileSync(out, "utf8").split("\n").slice(0, -1);
        };
        expect(run(`${root}/home it's`)).toEqual([
          entry,
          "shim",
          TICKET,
          `home=${root}/home it's`,
        ]);
        // No home of its own: the one Terminal may have is not used.
        expect(run(undefined)).toEqual([entry, "shim", TICKET, "home=unset"]);
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    },
  );

  test("an adapter that cannot carry an element exactly refuses before anything starts", () => {
    // Windows Terminal re-splits its argv on `;`: a product path with one cannot be passed.
    const semicolon = `C:\\Users\\Mira\\fixture;test\\bin\\${PRODUCT_ID}.exe`;
    expect(
      terminalCommand({
        app: "wt",
        program: "C:\\wt.exe",
        shim: shimOf(semicolon),
        platform: "win32",
      }),
    ).toEqual({ refused: "unquotable" });
    // The console's starter takes the product's path whole, in a variable, and the rest of the
    // command line quoted as every Windows runtime parses it: nothing re-split.
    const spaced = `C:\\Users\\Mira Smit\\src\\${PRODUCT_ID}\\bin.ts`;
    expect(
      terminalCommand({
        app: "console",
        program: POWERSHELL,
        shim: ["C:\\Program Files\\nodejs\\node.exe", spaced, "shim", TICKET],
        platform: "win32",
      }),
    ).toMatchObject({
      env: {
        [CONSOLE_PROGRAM]: "C:\\Program Files\\nodejs\\node.exe",
        [CONSOLE_ARGUMENTS]: `"${spaced}" shim ${TICKET}`,
      },
    });
    expect(
      terminalCommand({
        app: "console",
        program: POWERSHELL,
        shim: shimOf(semicolon),
        platform: "win32",
      }),
    ).toMatchObject({ env: { [CONSOLE_PROGRAM]: semicolon } });
    // A product that is not an absolute path never reaches ShellExecute, which would search for it.
    expect(
      terminalCommand({
        app: "console",
        program: POWERSHELL,
        shim: shimOf(`${PRODUCT_ID}.exe`),
        platform: "win32",
      }),
    ).toEqual({ refused: "template" });
    // An adapter of another OS, or without a program.
    expect(
      terminalCommand({
        app: "ghostty",
        program: "/x",
        shim: shimOf(LINUX_TASKS),
        platform: "win32",
      }),
    ).toEqual({ refused: "not_on_this_os" });
    expect(
      terminalCommand({
        app: "wt",
        program: "C:\\wt.exe",
        shim: shimOf(WIN_TASKS),
        platform: "linux",
      }),
    ).toEqual({ refused: "not_on_this_os" });
    expect(
      terminalCommand({
        app: "ghostty",
        program: undefined,
        shim: shimOf(LINUX_TASKS),
        platform: "linux",
      }),
    ).toEqual({ refused: "no_program" });
    expect(
      terminalCommand({
        app: "konsole",
        program: "/x",
        shim: shimOf(LINUX_TASKS),
        platform: "darwin",
      }),
    ).toEqual({ refused: "not_on_this_os" });
  });

  test("the console's command line: what every Windows runtime parses back to the very elements", () => {
    const values = [
      "plain",
      "with space",
      'a "quote"',
      "trailing backslash\\",
      "trailing backslashes \\\\",
      'backslash before quote \\"',
      "C:\\Program Files\\x\\",
      "%PATH% ^caret & amp | pipe < > !bang!",
      "non-ASCII é 漢字 🙂",
      "",
      "tab\there",
      "-leading",
    ];
    expect(windowsCommandLine(["shim", TICKET])).toBe(`shim ${TICKET}`);
    expect(windowsCommandLine(["a b", ""])).toBe('"a b" ""');
    expect(windowsCommandLine(['x\\"y'])).toBe('"x\\\\\\"y"');
    expect(windowsCommandLine(["end\\"])).toBe("end\\");
    expect(windowsCommandLine(["end \\"])).toBe('"end \\\\"');
    if (process.platform !== "win32") return;
    // A real process parses the line back: Node's own runtime, as the shim's would.
    const dir = mkdtempSync(join(tmpdir(), "ttasks-cmdline-"));
    try {
      const script = join(dir, "argv.cjs");
      writeFileSync(script, "process.stdout.write(JSON.stringify(process.argv.slice(2)));");
      const run = spawnSync(process.execPath, [windowsCommandLine([script, ...values])], {
        argv0: `"${process.execPath}"`,
        windowsVerbatimArguments: true,
        encoding: "utf8",
      });
      expect(JSON.parse(run.stdout)).toEqual(values);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("a custom command line: {terminal} and one whole {shim}; {cwd} and {title} are refused; it is a handoff", () => {
    const custom = (template: readonly string[], program: string | undefined = "/usr/bin/foot") =>
      terminalCommand({
        app: "custom",
        program,
        shim: shimOf(LINUX_TASKS),
        platform: "linux",
        custom: template,
      });
    expect(custom(["{terminal}", "--app-id=x", "{shim}"])).toEqual({
      app: "custom",
      kind: "handoff",
      argv: ["/usr/bin/foot", "--app-id=x", LINUX_TASKS, "shim", TICKET],
      detached: true,
    });
    expect(custom(["{terminal}", "--working-directory={cwd}", "-e", "{shim}"])).toEqual({
      refused: "placeholder",
    });
    expect(custom(["{terminal}", "--title={title}", "{shim}"])).toEqual({ refused: "placeholder" });
    expect(custom(["{terminal}", "-e"])).toEqual({ refused: "template" });
    expect(custom(["{terminal}", "{shim}", "{shim}"])).toEqual({ refused: "template" });
    expect(custom(["{terminal}", "-e={shim}"])).toEqual({ refused: "template" });
    expect(
      terminalCommand({
        app: "custom",
        program: undefined,
        shim: shimOf(LINUX_TASKS),
        platform: "linux",
        custom: ["{terminal}", "{shim}"],
      }),
    ).toEqual({ refused: "no_program" });
    expect(custom(["relative-term", "{shim}"])).toEqual({ refused: "template" });
  });

  test("x-terminal-emulator takes the kind of the terminal its link resolves to, handoff when unknown", () => {
    expect(linkKindOf("/usr/bin/gnome-terminal.wrapper")).toBe("handoff");
    expect(linkKindOf("/usr/bin/konsole")).toBe("handoff");
    expect(linkKindOf("/usr/bin/kitty")).toBe("direct");
    expect(linkKindOf("/usr/bin/xterm")).toBe("direct");
    expect(linkKindOf("/opt/ghostty/bin/ghostty")).toBe("direct");
    expect(linkKindOf("/usr/bin/some-new-terminal")).toBe("handoff");
  });

  test("Linux: the terminal's argv inside a transient scope of the user manager, named by install and launch", () => {
    const unit = scopeUnit("0123456789", LAUNCH, 1);
    expect(unit).toBe(`${PRODUCT_ID}-0123456789-launch-${LAUNCH}-1`);
    expect(scopeCommand("/usr/bin/systemd-run", unit, ["/usr/bin/ghostty", "-e", "x"])).toEqual([
      "/usr/bin/systemd-run",
      "--user",
      "--scope",
      "--collect",
      "--slice=app.slice",
      `--unit=${unit}`,
      "--",
      "/usr/bin/ghostty",
      "-e",
      "x",
    ]);
    expect(() => scopeCommand("/usr/bin/systemd-run", "bad unit;", [])).toThrow();
    expect(scopeProbe("/usr/bin/systemd-run", "/usr/bin/true")).toEqual([
      "/usr/bin/systemd-run",
      "--user",
      "--scope",
      "--collect",
      "--quiet",
      "--",
      "/usr/bin/true",
    ]);
  });
});

/** A fake machine: these programs exist, these list files and links say this. */
function fakeHost(
  platform: NodeJS.Platform,
  programs: readonly string[],
  extra: Partial<Omit<TerminalHost, "executable" | "readText" | "realpath">> & {
    files?: Record<string, string>;
    links?: Record<string, string>;
  } = {},
): TerminalHost {
  return {
    platform,
    path:
      extra.path ??
      (platform === "win32" ? ["C:\\Windows\\System32"] : ["/usr/local/bin", "/usr/bin"]),
    terminalVar: extra.terminalVar,
    home: extra.home ?? (platform === "win32" ? "C:\\Users\\Mira" : "/home/mira"),
    windowsApps: extra.windowsApps,
    powershell: extra.powershell,
    xdg: extra.xdg,
    // Windows: "Let Windows decide" unless a test sets the values, or none were read.
    delegation:
      "delegation" in extra ? extra.delegation : { console: undefined, terminal: undefined },
    executable: (path) => programs.includes(path),
    readText: (path) => extra.files?.[path],
    realpath: (path) => extra.links?.[path] ?? path,
  };
}

const settings = (over: Partial<TerminalSettings> = {}): TerminalSettings => ({
  ...DEFAULT_TERMINAL,
  ...over,
});
const apps = (chain: readonly ChainEntry[]): string[] => chain.map((e) => e.app);

describe("[A4.5.terminal.chain] which terminal, and which after it", () => {
  test("the terminals a person can choose are the ones found here, and the custom command when set", () => {
    const linux = fakeHost("linux", [
      "/usr/bin/kitty",
      "/usr/bin/gnome-terminal",
      "/usr/bin/x-terminal-emulator",
    ]);
    expect(installedTerminals(settings(), linux)).toEqual([
      "kitty",
      "gnome-terminal",
      "x-terminal-emulator",
    ]);
    const own = ["kitty", "gnome-terminal", "x-terminal-emulator", "custom"];
    expect(
      installedTerminals(settings({ custom: ["{terminal}", "{shim}"], path: "/opt/t" }), linux),
    ).toEqual(own);
    expect(installedTerminals(settings({ custom: ["/opt/t", "-e", "{shim}"] }), linux)).toEqual(
      own,
    );
    // `{terminal}` without a path has no program to start: it is no choice.
    expect(installedTerminals(settings({ custom: ["{terminal}", "{shim}"] }), linux)).toEqual(
      own.slice(0, -1),
    );
    const alias = "C:\\Apps\\wt.exe";
    const ps = "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe";
    const windows = (programs: string[]) =>
      fakeHost("win32", programs, { windowsApps: "C:\\Apps", powershell: ps });
    expect(installedTerminals(settings(), windows([alias, ps]))).toEqual(["wt", "console"]);
    expect(installedTerminals(settings(), windows([ps]))).toEqual(["console"]);
    // macOS: Ghostty from either applications folder, and Terminal.
    expect(installedTerminals(settings(), fakeHost("darwin", [MAC_GHOSTTY, APPLE]))).toEqual([
      "ghostty",
      "apple-terminal",
    ]);
    expect(
      installedTerminals(settings(), fakeHost("darwin", [MAC_HOME_GHOSTTY], { home: MAC_HOME })),
    ).toEqual(["ghostty"]);
    expect(installedTerminals(settings(), fakeHost("darwin", []))).toEqual([]);
  });

  test("a chosen terminal with its configured fallbacks; with none configured, the other installed ones", () => {
    const host = fakeHost("linux", ["/usr/bin/gnome-terminal", "/usr/bin/kitty"]);
    expect(
      terminalChain(
        settings({ app: "ghostty", path: "/opt/ghostty/ghostty", fallbacks: ["gnome-terminal"] }),
        host,
      ),
    ).toEqual([
      { app: "ghostty", program: "/opt/ghostty/ghostty", source: "configured" },
      { app: "gnome-terminal", program: "/usr/bin/gnome-terminal", source: "fallback" },
    ]);
    expect(apps(terminalChain(settings({ app: "kitty" }), host))).toEqual([
      "kitty",
      "gnome-terminal",
    ]);
    // A chosen terminal that is not installed stays first: its start then fails before anything.
    expect(terminalChain(settings({ app: "wezterm" }), host)[0]).toEqual({
      app: "wezterm",
      program: undefined,
      source: "configured",
    });
    // An explicit app wins over every default, and a default it skipped is not reported.
    const withDefault = fakeHost("linux", ["/usr/bin/gnome-terminal", "/usr/bin/kitty"], {
      terminalVar: "foot",
    });
    expect(terminalChoice(settings({ app: "kitty" }), withDefault)).toEqual({
      chain: [
        { app: "kitty", program: "/usr/bin/kitty", source: "configured" },
        { app: "gnome-terminal", program: "/usr/bin/gnome-terminal", source: "fallback" },
      ],
    });
  });

  test("Windows: the chosen terminal first, the console always last", () => {
    const windowsApps = "C:\\Users\\Mira\\Local\\Microsoft\\WindowsApps";
    const alias = `${windowsApps}\\wt.exe`;
    expect(
      terminalChain(
        settings(),
        fakeHost("win32", [alias], { windowsApps, powershell: POWERSHELL }),
      ),
    ).toEqual([
      { app: "wt", program: alias, source: "windows" },
      { app: "console", program: POWERSHELL, source: "fallback" },
    ]);
    expect(terminalChain(settings(), fakeHost("win32", [], { windowsApps }))).toEqual([
      { app: "console", program: undefined, source: "windows" },
    ]);
    expect(
      apps(
        terminalChain(settings({ app: "console" }), fakeHost("win32", [alias], { windowsApps })),
      ),
    ).toEqual(["console", "wt"]);
    expect(
      apps(
        terminalChain(
          settings({ app: "custom", custom: ["C:\\t\\t.exe", "{shim}"] }),
          fakeHost("win32", [alias], { windowsApps }),
        ),
      ),
    ).toEqual(["custom", "wt", "console"]);
  });
});

const GNOME = "/usr/bin/gnome-terminal";
const KITTY = "/usr/bin/kitty";
const GHOSTTY = "/usr/bin/ghostty";
const KONSOLE = "/usr/bin/konsole";
const XTE = "/usr/bin/x-terminal-emulator";
const ENTRY = "[Desktop Entry]\nName=x\n";
/** Installed desktop entries, in the system's applications folder. */
const entries = (...ids: string[]): Record<string, string> =>
  Object.fromEntries(ids.map((id) => [`/usr/share/applications/${id}`, ENTRY]));

describe("[A4.5.terminal.default] auto opens the operating system's default terminal first", () => {
  interface Row {
    readonly name: string;
    readonly programs: readonly string[];
    readonly terminalVar?: string;
    readonly xdg?: XdgVars;
    readonly files?: Record<string, string>;
    readonly links?: Record<string, string>;
    /** The chain's apps, and the first one's source. */
    readonly apps: readonly string[];
    readonly source: string | undefined;
    readonly unsupported?: string;
  }
  const UBUNTU = { currentDesktop: "ubuntu:GNOME" } as const;
  const rows: Row[] = [
    {
      name: "the distribution's default beats an installed Ghostty and kitty",
      programs: [GNOME, KITTY, GHOSTTY, XTE],
      links: { [XTE]: "/usr/bin/gnome-terminal.wrapper" },
      apps: ["x-terminal-emulator", "ghostty", "kitty", "gnome-terminal"],
      source: "distribution",
    },
    {
      name: "$TERMINAL first, when it names a terminal with an adapter",
      programs: [GNOME, KITTY, XTE],
      terminalVar: "kitty",
      apps: ["kitty", "x-terminal-emulator", "gnome-terminal"],
      source: "terminal_var",
    },
    {
      name: "$TERMINAL without an adapter is skipped and named",
      programs: [GNOME, XTE],
      terminalVar: "/opt/foot/bin/foot",
      apps: ["x-terminal-emulator", "gnome-terminal"],
      source: "distribution",
      unsupported: "foot",
    },
    {
      name: "the person's list for the desktop beats the system's and the distribution's",
      programs: [GNOME, KITTY, KONSOLE, XTE],
      xdg: UBUNTU,
      files: {
        "/home/mira/.config/ubuntu-xdg-terminals.list": "# mine\nkitty.desktop\n",
        "/etc/xdg/ubuntu-xdg-terminals.list": "org.kde.konsole.desktop\n",
        ...entries("kitty.desktop", "org.kde.konsole.desktop"),
      },
      apps: ["kitty", "konsole", "x-terminal-emulator", "gnome-terminal"],
      source: "desktop",
    },
    {
      name: "in one folder the desktop's list comes before the generic one, in the desktops' order",
      programs: [GNOME, KITTY, KONSOLE],
      xdg: UBUNTU,
      files: {
        "/home/mira/.config/xdg-terminals.list": "kitty.desktop\n",
        "/home/mira/.config/gnome-xdg-terminals.list": "org.kde.konsole.desktop\n",
        "/home/mira/.config/ubuntu-xdg-terminals.list": "org.gnome.Terminal.desktop\n",
        ...entries("kitty.desktop", "org.kde.konsole.desktop", "org.gnome.Terminal.desktop"),
      },
      apps: ["gnome-terminal", "konsole", "kitty"],
      source: "desktop",
    },
    {
      name: "a desktop's list is read only on that desktop",
      programs: [GNOME, KITTY],
      xdg: { currentDesktop: "GNOME" },
      files: {
        "/home/mira/.config/ubuntu-xdg-terminals.list": "kitty.desktop\n",
        ...entries("kitty.desktop"),
      },
      apps: ["kitty", "gnome-terminal"],
      source: "installed",
    },
    {
      name: "the user's folder before /etc/xdg, then the data folders' xdg-terminal-exec",
      programs: [GNOME, KITTY, KONSOLE],
      xdg: { currentDesktop: "GNOME" },
      files: {
        "/usr/share/xdg-terminal-exec/gnome-xdg-terminals.list": "kitty.desktop\n",
        "/etc/xdg/xdg-terminals.list": "org.kde.konsole.desktop\n",
        ...entries("kitty.desktop", "org.kde.konsole.desktop"),
      },
      apps: ["konsole", "kitty", "gnome-terminal"],
      source: "desktop",
    },
    {
      name: "the XDG variables move the folders; a relative one is ignored",
      programs: [GNOME, KITTY, KONSOLE],
      xdg: {
        configHome: "/srv/mira-config",
        configDirs: "relative:/opt/xdg",
        dataDirs: "/opt/share",
      },
      files: {
        "/home/mira/.config/xdg-terminals.list": "kitty.desktop\n",
        "/opt/xdg/xdg-terminals.list": "org.kde.konsole.desktop\n",
        "/opt/share/xdg-terminal-exec/xdg-terminals.list": "kitty.desktop\n",
        "/opt/share/applications/kitty.desktop": ENTRY,
        "/opt/share/applications/org.kde.konsole.desktop": ENTRY,
      },
      apps: ["konsole", "kitty", "gnome-terminal"],
      source: "desktop",
    },
    {
      name: "-, + and directives select nothing; an action is the entry; one not installed is skipped",
      programs: [GNOME, KITTY],
      files: {
        "/home/mira/.config/xdg-terminals.list":
          "-kitty.desktop\n+org.kde.konsole.desktop\n/execarg_default:-e\n" +
          "com.mitchellh.ghostty.desktop\n  org.gnome.Terminal.desktop:new-window  \n",
        ...entries(
          "kitty.desktop",
          "org.kde.konsole.desktop",
          "com.mitchellh.ghostty.desktop",
          "org.gnome.Terminal.desktop",
        ),
      },
      apps: ["gnome-terminal", "kitty"],
      source: "desktop",
    },
    {
      name: "an installed default without an adapter is named; the next one is used",
      programs: [GNOME, XTE],
      files: {
        "/home/mira/.config/xdg-terminals.list": "org.gnome.Ptyxis.desktop\n",
        "/usr/share/applications/org.gnome.Ptyxis.desktop": "[Desktop Entry]\n",
      },
      apps: ["x-terminal-emulator", "gnome-terminal"],
      source: "distribution",
      unsupported: "org.gnome.Ptyxis.desktop",
    },
    {
      name: "an entry without an adapter that is not installed is skipped silently",
      programs: [GNOME],
      files: { "/home/mira/.config/xdg-terminals.list": "org.gnome.Ptyxis.desktop\n" },
      apps: ["gnome-terminal"],
      source: "installed",
    },
    {
      name: "a listed terminal whose desktop entry is missing is skipped, though its program exists",
      programs: [GNOME, KITTY],
      files: {
        "/home/mira/.config/xdg-terminals.list": "org.gnome.Terminal.desktop\nkitty.desktop\n",
        ...entries("kitty.desktop"),
      },
      apps: ["kitty", "gnome-terminal"],
      source: "desktop",
    },
    {
      name: "a hidden entry is skipped: the person's own entry overrides the system's",
      programs: [GNOME, KITTY],
      files: {
        "/home/mira/.config/xdg-terminals.list":
          "org.gnome.Terminal.desktop\norg.gnome.Ptyxis.desktop\nkitty.desktop\n",
        ...entries("org.gnome.Terminal.desktop", "org.gnome.Ptyxis.desktop"),
        "/home/mira/.local/share/applications/org.gnome.Terminal.desktop":
          "[Desktop Entry]\nName=x\nHidden=true\n",
        "/home/mira/.local/share/applications/org.gnome.Ptyxis.desktop":
          "[Desktop Entry]\nHidden = true\n",
        // Hidden in an action's group hides only that action.
        "/usr/share/applications/kitty.desktop":
          "[Desktop Entry]\nName=kitty\n\n[Desktop Action new]\nHidden=true\n",
      },
      apps: ["kitty", "gnome-terminal"],
      source: "desktop",
    },
    {
      name: "KDE: its own setting before the lists, TerminalService over TerminalApplication",
      programs: [KONSOLE, KITTY, GHOSTTY],
      xdg: { currentDesktop: "KDE" },
      files: {
        "/home/mira/.config/kdeglobals":
          "[General]\nTerminalApplication=ghostty\nTerminalService=kitty.desktop\n[KDE]\nx=1\n",
        "/home/mira/.config/xdg-terminals.list": "org.kde.konsole.desktop\n",
        ...entries("org.kde.konsole.desktop"),
      },
      apps: ["kitty", "konsole", "ghostty"],
      source: "desktop",
    },
    {
      name: "KDE: a service ID without .desktop",
      programs: [KONSOLE, KITTY],
      xdg: { currentDesktop: "KDE" },
      files: { "/home/mira/.config/kdeglobals": "[General]\nTerminalService=org.kde.konsole\n" },
      apps: ["konsole", "kitty"],
      source: "desktop",
    },
    {
      name: "KDE: TerminalApplication's command",
      programs: [KONSOLE, GHOSTTY],
      xdg: { currentDesktop: "KDE" },
      files: {
        "/etc/xdg/kdeglobals":
          "[General]\nTerminalApplication=ghostty --gtk-single-instance=false\n",
      },
      apps: ["ghostty", "konsole"],
      source: "desktop",
    },
    {
      name: "KDE's setting is read only on KDE",
      programs: [KONSOLE, KITTY],
      xdg: { currentDesktop: "GNOME" },
      files: { "/home/mira/.config/kdeglobals": "[General]\nTerminalService=org.kde.konsole\n" },
      apps: ["kitty", "konsole"],
      source: "installed",
    },
    {
      name: "only the fixed order when no default names a terminal",
      programs: [GNOME, KITTY, KONSOLE],
      apps: ["kitty", "gnome-terminal", "konsole"],
      source: "installed",
    },
    {
      name: "no terminal at all",
      programs: [],
      apps: [],
      source: undefined,
    },
  ];
  test.each(rows)("Linux: $name", (row) => {
    const host = fakeHost("linux", row.programs, {
      ...(row.terminalVar === undefined ? {} : { terminalVar: row.terminalVar }),
      ...(row.xdg === undefined ? {} : { xdg: row.xdg }),
      ...(row.files === undefined ? {} : { files: row.files }),
      ...(row.links === undefined ? {} : { links: row.links }),
    });
    const choice = terminalChoice(settings(), host);
    expect(apps(choice.chain)).toEqual(row.apps);
    expect(choice.chain[0]?.source).toBe(row.source);
    expect(choice.chain.slice(1).every((e) => e.source === "fallback")).toBe(true);
    expect(choice.unsupported).toBe(row.unsupported);
  });

  test("the list files in the specification's order", () => {
    const host = fakeHost("linux", [], {
      xdg: { currentDesktop: "ubuntu:GNOME:ubuntu:../x" },
    });
    expect(xdgListFiles(host)).toEqual([
      "/home/mira/.config/ubuntu-xdg-terminals.list",
      "/home/mira/.config/gnome-xdg-terminals.list",
      "/home/mira/.config/xdg-terminals.list",
      "/etc/xdg/ubuntu-xdg-terminals.list",
      "/etc/xdg/gnome-xdg-terminals.list",
      "/etc/xdg/xdg-terminals.list",
      "/usr/local/share/xdg-terminal-exec/ubuntu-xdg-terminals.list",
      "/usr/local/share/xdg-terminal-exec/gnome-xdg-terminals.list",
      "/usr/local/share/xdg-terminal-exec/xdg-terminals.list",
      "/usr/share/xdg-terminal-exec/ubuntu-xdg-terminals.list",
      "/usr/share/xdg-terminal-exec/gnome-xdg-terminals.list",
      "/usr/share/xdg-terminal-exec/xdg-terminals.list",
    ]);
  });

  const AUTO = "{00000000-0000-0000-0000-000000000000}";
  const CONHOST = "{B23D10C0-E52E-411E-9D5B-C09FDF709C7D}";
  const WT_CONSOLE = "{2EACA947-7F5F-4CFA-BA87-8F7FBEEFBE69}";
  const WT_TERMINAL = "{E12CFF52-A866-4C77-9A90-F570A7AA2C6B}";
  const PREVIEW_TERMINAL = "{86633F1F-6454-40EC-89CE-DA4EBA977EE2}";
  const OTHER = "{11111111-2222-3333-4444-555555555555}";
  const windowsApps = "C:\\Users\\Mira\\AppData\\Local\\Microsoft\\WindowsApps";
  const alias = `${windowsApps}\\wt.exe`;
  test.each([
    [
      "Let Windows decide, Windows Terminal installed",
      AUTO,
      AUTO,
      true,
      ["wt", "console"],
      "windows",
      undefined,
    ],
    ["Let Windows decide, none installed", AUTO, AUTO, false, ["console"], "windows", undefined],
    ["no setting at all", undefined, undefined, true, ["wt", "console"], "windows", undefined],
    [
      "Windows Console Host, Windows Terminal installed",
      CONHOST,
      CONHOST,
      true,
      ["console", "wt"],
      "windows",
      undefined,
    ],
    ["Windows Terminal", WT_CONSOLE, WT_TERMINAL, true, ["wt", "console"], "windows", undefined],
    [
      "Windows Terminal chosen but removed",
      WT_CONSOLE,
      WT_TERMINAL,
      false,
      ["console"],
      "windows",
      undefined,
    ],
    [
      "Windows Terminal Preview",
      undefined,
      PREVIEW_TERMINAL,
      true,
      ["wt", "console"],
      "windows",
      undefined,
    ],
    [
      "only DelegationConsole says Console Host",
      CONHOST,
      undefined,
      true,
      ["console", "wt"],
      "windows",
      undefined,
    ],
    [
      "another terminal TTasks has no adapter for",
      OTHER,
      OTHER,
      true,
      ["wt", "console"],
      "installed",
      "other",
    ],
    ["another terminal, none installed", OTHER, OTHER, false, ["console"], "installed", "other"],
  ] as const)(
    "Windows: %s",
    (_name, console, terminal, installed, expected, source, unsupported) => {
      const host = fakeHost("win32", installed ? [alias] : [], {
        windowsApps,
        powershell: POWERSHELL,
        delegation: { console, terminal },
      });
      const choice = terminalChoice(settings(), host);
      expect(apps(choice.chain)).toEqual(expected);
      expect(choice.chain[0]?.source).toBe(source);
      expect(choice.unsupported).toBe(unsupported);
      expect(choice.unread).toBeUndefined();
    },
  );

  test("Windows: a setting that could not be read is not called Windows' default", () => {
    for (const [installed, expected] of [
      [true, ["wt", "console"]],
      [false, ["console"]],
    ] as const) {
      const host = fakeHost("win32", installed ? [alias] : [], {
        windowsApps,
        powershell: POWERSHELL,
        delegation: undefined,
      });
      const choice = terminalChoice(settings(), host);
      expect(apps(choice.chain)).toEqual(expected);
      expect(choice.chain[0]?.source).toBe("installed");
      expect(choice.unread).toBe("windows");
    }
    // An explicit terminal does not need Windows' setting, so nothing is said about it.
    const explicit = terminalChoice(
      settings({ app: "wt", fallbacks: ["console"] }),
      fakeHost("win32", [alias], { windowsApps, powershell: POWERSHELL, delegation: undefined }),
    );
    expect(explicit.unread).toBeUndefined();
  });

  test("macOS: Ghostty when it is installed, then Terminal, which is last in every chain", () => {
    const mac = (programs: string[]) => fakeHost("darwin", programs, { home: MAC_HOME });
    expect(terminalChoice(settings(), mac([MAC_GHOSTTY, APPLE]))).toEqual({
      chain: [
        { app: "ghostty", program: MAC_GHOSTTY, source: "installed" },
        { app: "apple-terminal", program: APPLE, source: "fallback" },
      ],
    });
    expect(terminalChain(settings(), mac([MAC_HOME_GHOSTTY, APPLE]))[0]?.program).toBe(
      MAC_HOME_GHOSTTY,
    );
    expect(terminalChain(settings(), mac([APPLE]))).toEqual([
      { app: "apple-terminal", program: APPLE, source: "installed" },
    ]);
    // A program on PATH is not an app: only the applications folders count.
    expect(apps(terminalChain(settings(), mac(["/opt/homebrew/bin/ghostty", APPLE])))).toEqual([
      "apple-terminal",
    ]);
    // A chosen terminal comes first, and Terminal stays last behind configured fallbacks.
    expect(
      apps(terminalChain(settings({ app: "apple-terminal" }), mac([MAC_GHOSTTY, APPLE]))),
    ).toEqual(["apple-terminal", "ghostty"]);
    expect(
      apps(
        terminalChain(
          settings({ app: "custom", custom: ["/opt/t", "{shim}"], fallbacks: ["ghostty"] }),
          mac([MAC_GHOSTTY, APPLE]),
        ),
      ),
    ).toEqual(["custom", "ghostty", "apple-terminal"]);
  });

  test("the real file reader over fixture folders: the lists, kdeglobals and desktop entries", async () => {
    const root = mkdtempSync(join(tmpdir(), "ttasks-term-default-"));
    try {
      const at = (...parts: string[]) => join(root, ...parts);
      mkdirSync(at("config"), { recursive: true });
      mkdirSync(at("etc"), { recursive: true });
      mkdirSync(at("share", "xdg-terminal-exec"), { recursive: true });
      mkdirSync(at("share", "applications"), { recursive: true });
      writeFileSync(at("config", "gnome-xdg-terminals.list"), "org.gnome.Ptyxis.desktop\n");
      writeFileSync(at("share", "applications", "org.gnome.Ptyxis.desktop"), "[Desktop Entry]\n");
      writeFileSync(at("share", "applications", "kitty.desktop"), "[Desktop Entry]\n");
      writeFileSync(at("etc", "xdg-terminals.list"), "kitty.desktop\n");
      writeFileSync(
        at("share", "xdg-terminal-exec", "xdg-terminals.list"),
        "org.gnome.Terminal.desktop\n",
      );
      // A folder where a list would be is no list.
      mkdirSync(at("config", "xdg-terminals.list"));
      // The Linux rules join POSIX paths: the fixture's folders are named `/fixture/…`, and each
      // read goes to the same place in the temporary folder through the real reader, so this runs
      // the same on every OS and drive.
      const inRoot = (path: string): string =>
        path.startsWith("/fixture/")
          ? at(...path.slice("/fixture/".length).split("/"))
          : at("none");
      const input = {
        platform: "linux",
        path: ["/usr/bin"],
        terminalVar: undefined,
        xdg: {
          configHome: "/fixture/config",
          configDirs: "/fixture/etc",
          dataDirs: "/fixture/share",
          currentDesktop: "GNOME",
        },
        home: "/fixture/home",
        windowsApps: undefined,
      } as const;
      // Programs are the fixture's, never this machine's.
      const fixture = (host: TerminalHost): TerminalHost => ({
        ...host,
        executable: (p) => [GNOME, KITTY].includes(p),
      });
      const desktop = await readDesktopTexts(
        settings(),
        fixture(osTerminalHost(input)),
        (path) => readSmallText(inRoot(path)),
        DESKTOP_READ_MS,
      );
      expect(desktop.complete).toBe(true);
      const host = fixture(osTerminalHost({ ...input, desktop }));
      expect(listedIds(host)).toEqual([
        "org.gnome.Ptyxis.desktop",
        "kitty.desktop",
        "org.gnome.Terminal.desktop",
      ]);
      expect(terminalChoice(settings(), host)).toEqual({
        chain: [
          { app: "kitty", program: KITTY, source: "desktop" },
          { app: "gnome-terminal", program: GNOME, source: "fallback" },
        ],
        unsupported: "org.gnome.Ptyxis.desktop",
      });
      // Without what was read, the host reads nothing itself.
      expect(listedIds(fixture(osTerminalHost(input)))).toEqual([]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("a terminal and its fallbacks set in machine.toml: nothing of the desktop is read", async () => {
    const read: string[] = [];
    const host: TerminalHost = {
      ...fakeHost("linux", [KITTY, GNOME], { xdg: { currentDesktop: "KDE" } }),
      readText: (path) => {
        read.push(path);
        return undefined;
      },
    };
    const decided = settings({ app: "kitty", fallbacks: ["gnome-terminal"] });
    expect(apps(terminalChain(decided, host))).toEqual(["kitty", "gnome-terminal"]);
    const reads: string[] = [];
    const desktop = await readDesktopTexts(
      decided,
      host,
      (path) => {
        reads.push(path);
        return Promise.resolve(undefined);
      },
      DESKTOP_READ_MS,
    );
    expect([read, reads, desktop.complete]).toEqual([[], [], true]);
    // With no fallbacks set, the desktop's order still gives them.
    await readDesktopTexts(
      settings({ app: "kitty" }),
      host,
      (path) => {
        reads.push(path);
        return Promise.resolve(undefined);
      },
      DESKTOP_READ_MS,
    );
    expect(reads.length).toBeGreaterThan(0);
  });

  test("a stalled read cannot hold up Open: after the deadline it goes on with the terminals it knows", async () => {
    const base = {
      platform: "linux",
      path: ["/usr/bin"],
      terminalVar: undefined,
      xdg: { configHome: "/stalled/config" },
      home: "/home/mira",
      windowsApps: undefined,
    } as const;
    const fixture = (host: TerminalHost): TerminalHost => ({
      ...host,
      executable: (p) => [GNOME, KITTY].includes(p),
      realpath: (p) => p,
    });
    let calls = 0;
    // The first list is on a share that never answers; the second would name GNOME Terminal.
    const stalled = desktopReader((path) => {
      calls += 1;
      if (path.startsWith("/stalled/")) return new Promise<undefined>(() => undefined);
      return Promise.resolve(
        path === "/etc/xdg/xdg-terminals.list" ? "org.gnome.Terminal.desktop\n" : undefined,
      );
    });
    const desktop = await readDesktopTexts(settings(), fixture(osTerminalHost(base)), stalled, 50);
    expect(desktop.complete).toBe(false);
    const choice = terminalChoice(settings(), fixture(osTerminalHost({ ...base, desktop })));
    expect(choice).toEqual({
      chain: [
        { app: "kitty", program: KITTY, source: "installed" },
        { app: "gnome-terminal", program: GNOME, source: "fallback" },
      ],
      unread: "desktop",
    });
    // A second Open while that read still hangs waits on the same read, not on another one.
    const before = calls;
    const again = await readDesktopTexts(settings(), fixture(osTerminalHost(base)), stalled, 50);
    expect(again.complete).toBe(false);
    expect(calls).toBe(before);
  });

  test("a stalled folder on PATH cannot hold up Open: its programs count as missing while it hangs", async () => {
    const input = {
      platform: "linux",
      path: ["/stalled/bin", "/usr/bin"],
      terminalVar: undefined,
      home: "/home/mira",
      windowsApps: undefined,
    } as const;
    const looked: string[] = [];
    let release = (): void => undefined;
    const hung = new Promise<boolean>((resolve) => {
      release = () => {
        resolve(false);
      };
    });
    const probe = fileProbe(
      "linux",
      {
        executable: (path) => {
          looked.push(path);
          if (path.startsWith("/stalled/")) return hung;
          return Promise.resolve([GNOME, KITTY].includes(path));
        },
        realpath: (path) => Promise.resolve(path),
      },
      20,
    );
    const programs = await readProgramFacts(settings(), osTerminalHost(input), probe);
    expect(apps(terminalChain(settings(), osTerminalHost({ ...input, programs })))).toEqual([
      "kitty",
      "gnome-terminal",
    ]);
    // One look into the stalled folder, by this Open and the next, while it hangs.
    await readProgramFacts(settings(), osTerminalHost(input), probe);
    expect(looked.filter((path) => path.startsWith("/stalled/"))).toHaveLength(1);
    expect(await probe.executable("/stalled/bin/kitty")).toBe(false);
    // Once it answers, the folder is looked at again.
    release();
    await hung;
    await new Promise((resolve) => setTimeout(resolve, 0));
    await probe.executable("/stalled/bin/ghostty");
    expect(looked).toContain("/stalled/bin/ghostty");
  });

  test("a folder later on PATH is looked at only when the earlier ones lack the program", async () => {
    const input = {
      platform: "linux",
      path: ["/usr/bin", "/later/bin"],
      terminalVar: undefined,
      home: "/home/mira",
      windowsApps: undefined,
    } as const;
    const looked: string[] = [];
    const probe = fileProbe("linux", {
      executable: (path) => {
        looked.push(path);
        return Promise.resolve(path === KITTY);
      },
      realpath: (path) => Promise.resolve(path),
    });
    const programs = await readProgramFacts(settings(), osTerminalHost(input), probe);
    expect(apps(terminalChain(settings(), osTerminalHost({ ...input, programs })))).toEqual([
      "kitty",
    ]);
    expect(looked).not.toContain("/later/bin/kitty");
    expect(new Set(looked).size).toBe(looked.length);
    // A terminal set with its fallbacks: an Open looks only for those, while Settings still offers
    // every one found.
    const chosen = settings({ app: "gnome-terminal", fallbacks: ["konsole"] });
    looked.length = 0;
    await readProgramFacts(chosen, osTerminalHost(input), probe);
    expect(looked.some((path) => path.endsWith("/kitty"))).toBe(false);
    const found = await readProgramFacts(chosen, osTerminalHost(input), probe, { offered: true });
    expect(installedTerminals(chosen, osTerminalHost({ ...input, programs: found }))).toEqual([
      "kitty",
    ]);
  });

  test("the probe reads the real file system: a program, a missing one and a link", async () => {
    const root = mkdtempSync(join(tmpdir(), "ttasks-term-probe-"));
    try {
      const program = join(root, "program");
      writeFileSync(program, "", { mode: 0o755 });
      const probe = fileProbe(process.platform);
      expect(await probe.executable(program)).toBe(true);
      expect(await probe.executable(join(root, "missing"))).toBe(false);
      expect(await probe.executable(root)).toBe(false);
      expect(await probe.realpath(join(root, "missing"))).toBeUndefined();
      // The native resolution, as fs.promises.realpath does: it expands Windows' short names.
      expect(await probe.realpath(program)).toBe(realpathSync.native(program));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("[A4.5.terminal.windows-default] Windows' Default terminal application, read with reg.exe", () => {
  const OUTPUT = [
    "",
    "HKEY_CURRENT_USER\\Console\\%%Startup",
    "    DelegationConsole    REG_SZ    {2eaca947-7f5f-4cfa-ba87-8f7fbeefbe69}",
    "    DelegationTerminal    REG_SZ    {E12CFF52-A866-4C77-9A90-F570A7AA2C6B}",
    "    Other    REG_SZ    text",
    "",
  ].join("\r\n");

  test("the two values, uppercased; anything but a GUID is no value", () => {
    expect(parseDelegation(OUTPUT)).toEqual({
      console: "{2EACA947-7F5F-4CFA-BA87-8F7FBEEFBE69}",
      terminal: "{E12CFF52-A866-4C77-9A90-F570A7AA2C6B}",
    });
    expect(
      parseDelegation("    DelegationTerminal    REG_SZ    C:\\Program Files\\x.exe\r\n"),
    ).toEqual({ console: undefined, terminal: undefined });
    expect(delegationChoice(parseDelegation(OUTPUT))).toBe("wt");
    expect(delegationChoice(undefined)).toBe("auto");
  });

  test("reg.exe by its full path with the key, a short deadline; no answer is no setting, a missing key is Windows deciding", async () => {
    const requests: CaptureRequest[] = [];
    const answer =
      (result: CaptureResult) =>
      (request: CaptureRequest): Promise<CaptureResult> => {
        requests.push(request);
        return Promise.resolve(result);
      };
    const reg = regPath({ SystemRoot: "D:\\Win" });
    expect(reg).toBe("D:\\Win\\System32\\reg.exe");
    expect(regPath({ SYSTEMROOT: "relative" })).toBe("C:\\Windows\\System32\\reg.exe");
    const output = Buffer.from(OUTPUT, "latin1");
    expect(
      await readDelegation({
        reg,
        env: {},
        capture: answer({ kind: "done", output, code: 0, ms: 5 }),
      }),
    ).toMatchObject({ terminal: "{E12CFF52-A866-4C77-9A90-F570A7AA2C6B}" });
    expect(requests[0]?.argv).toEqual([reg, "query", "HKCU\\Console\\%%Startup"]);
    expect(requests[0]?.timeoutMs).toBeLessThanOrEqual(5_000);
    const missing = { kind: "done", output: Buffer.alloc(0), code: 1, ms: 5 } as const;
    expect(await readDelegation({ reg, env: {}, capture: answer(missing) })).toEqual({
      console: undefined,
      terminal: undefined,
    });
    for (const result of [
      { kind: "timeout", ms: 3000 },
      { kind: "failed", ms: 0 },
      { kind: "done", output, code: 5, ms: 1 },
    ] as const) {
      expect(await readDelegation({ reg, env: {}, capture: answer(result) })).toBeUndefined();
    }
    expect(
      await readDelegation({ reg, env: {}, capture: () => Promise.reject(new Error("x")) }),
    ).toBeUndefined();
  });

  test("the launcher reads the host for each launch and names the Dispatched terminal's source", async () => {
    let reads = 0;
    const launcher = new TerminalLauncher({
      platform: "win32",
      settings: settings(),
      install: "0123456789",
      shimCommand: [WIN_TASKS],
      host: () => {
        reads += 1;
        return Promise.resolve(
          fakeHost("win32", [`C:\\Apps\\wt.exe`, POWERSHELL], {
            windowsApps: "C:\\Apps",
            powershell: POWERSHELL,
            delegation: {
              console: "{B23D10C0-E52E-411E-9D5B-C09FDF709C7D}",
              terminal: "{B23D10C0-E52E-411E-9D5B-C09FDF709C7D}",
            },
          }),
        );
      },
      systemdRun: undefined,
      spawn: recorder({ [POWERSHELL]: { exit: 0 } }).spawn,
      sleep: instant,
    });
    expect(await launcher.choose({})).toMatchObject({
      chain: [
        { app: "console", source: "windows" },
        { app: "wt", source: "fallback" },
      ],
    });
    const started = await launcher.start({
      launch: LAUNCH,
      folder: "C:\\work",
      tickets: tickets().control,
      env: {},
      session: {},
    });
    expect(started.terminal).toEqual({ app: "console", source: "windows" });
    expect(reads).toBe(2);
  });

  test("a launch can start a terminal only where one of its chain has its program here", async () => {
    const startable = (platform: NodeJS.Platform, host: TerminalHost) =>
      new TerminalLauncher({
        platform,
        settings: settings(),
        install: "0123456789",
        shimCommand: [platform === "win32" ? WIN_TASKS : LINUX_TASKS],
        host: () => Promise.resolve(host),
        systemdRun: undefined,
        startFile: (launch) => `/state/launch/${launch}/start`,
        spawn: recorder({}).spawn,
        sleep: instant,
      }).startable({});
    // A Linux desktop whose terminal has no adapter, and none that has one.
    const alacritty = "/usr/bin/alacritty";
    expect(
      await startable("linux", fakeHost("linux", [alacritty], { terminalVar: alacritty })),
    ).toBe(false);
    expect(
      await startable("linux", fakeHost("linux", [alacritty, GNOME], { terminalVar: alacritty })),
    ).toBe(true);
    // Windows: the console's PowerShell, when it is there.
    expect(
      await startable("win32", fakeHost("win32", [POWERSHELL], { powershell: POWERSHELL })),
    ).toBe(true);
    expect(await startable("win32", fakeHost("win32", [], { powershell: POWERSHELL }))).toBe(false);
    // macOS: Terminal is there on every Mac; without it, nothing to start.
    expect(await startable("darwin", fakeHost("darwin", [APPLE]))).toBe(true);
    expect(await startable("darwin", fakeHost("darwin", []))).toBe(false);
  });

  test("macOS: whether Open can start a terminal is looked at only: no start file is written", async () => {
    const root = mkdtempSync(join(tmpdir(), "ttasks-term-ready-"));
    try {
      const launcher = new TerminalLauncher({
        platform: "darwin",
        settings: settings({ app: "apple-terminal" }),
        install: "0123456789",
        shimCommand: [LINUX_TASKS],
        host: () => Promise.resolve(fakeHost("darwin", [APPLE])),
        systemdRun: undefined,
        startFile: (launch) => join(root, launch, "start"),
        spawn: recorder({}).spawn,
        sleep: instant,
      });
      expect(await launcher.startable({})).toBe(true);
      expect(readdirSync(root)).toEqual([]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("a terminal chosen while the service runs is the one the next launch starts", async () => {
    const wt = "C:\\Apps\\wt.exe";
    const spawned = recorder({ [POWERSHELL]: { exit: 0 }, [wt]: { exit: 0 } });
    const launcher = new TerminalLauncher({
      platform: "win32",
      settings: settings({ app: "console" }),
      install: "0123456789",
      shimCommand: [WIN_TASKS],
      host: () =>
        Promise.resolve(
          fakeHost("win32", [wt, POWERSHELL], { windowsApps: "C:\\Apps", powershell: POWERSHELL }),
        ),
      systemdRun: undefined,
      spawn: spawned.spawn,
      sleep: instant,
    });
    launcher.settings = settings({ app: "wt" });
    const started = await launcher.start({
      launch: LAUNCH,
      folder: "C:\\work",
      tickets: tickets().control,
      env: {},
      session: {},
    });
    expect(started.terminal).toEqual({ app: "wt", source: "configured" });
    expect(spawned.requests[0]?.argv[0]).toBe(wt);
  });
});

/** A recording spawner: each program behaves as the test says. */
function recorder(
  behave: Record<string, "missing" | { exit?: number | null; afterMs?: number; never?: true }>,
) {
  const requests: SpawnRequest[] = [];
  /** Programs the code under test stopped: acceptance never stops a terminal. */
  const stopped: string[] = [];
  const spawn = (request: SpawnRequest) => {
    requests.push(request);
    const program = request.argv[0] ?? "";
    const how = behave[program] ?? { never: true as const };
    if (how === "missing") {
      return Promise.reject(Object.assign(new Error("spawn ENOENT"), { code: "ENOENT" }));
    }
    const exited = new Promise<{ code: number | null; signal: string | null }>((resolve) => {
      if (how.never === true) return;
      setTimeout(() => {
        resolve({
          code: how.exit === undefined ? 0 : how.exit,
          signal: how.exit === null ? "SIGHUP" : null,
        });
      }, how.afterMs ?? 0);
    });
    return Promise.resolve({
      pid: 4242,
      exited,
      stop: () => {
        stopped.push(program);
      },
    });
  };
  return { requests, spawn, stopped };
}

/** Ticket control over a fake record: `spent` says a claim spent the current ticket. */
function tickets(start = TICKET) {
  const state = { current: start, spent: false, revoked: [] as string[], issued: 0 };
  return {
    state,
    control: {
      current: () => state.current,
      claimed: () => state.spent,
      replace: () => {
        if (state.spent) return undefined;
        state.revoked.push(state.current);
        state.issued += 1;
        state.current = `${"N".repeat(23)}${String(state.issued)}`;
        return state.current;
      },
    },
  };
}

const build =
  (platform: NodeJS.Platform, product = LINUX_TASKS) =>
  (entry: ChainEntry, ticket: string): BuiltCommand | { refused: "no_program" } => {
    const made = terminalCommand({
      app: entry.app,
      program: entry.program,
      shim: [product, "shim", ticket],
      platform,
    });
    if ("refused" in made) return { refused: "no_program" };
    return { ...made, program: made.argv[0] ?? "" };
  };

const instant = () => Promise.resolve();

describe("[A4.5.terminal.acceptance] acceptance per adapter: Dispatched, or the next terminal only on a definite error before activation", () => {
  const chain = (...entries: [AdapterApp, string | undefined][]): ChainEntry[] =>
    entries.map(([app, program], i) => ({
      app,
      program,
      source: i === 0 ? ("configured" as const) : ("fallback" as const),
    }));

  test("a handoff client is Dispatched once spawned, whatever its exit code: one window, never a fallback", async () => {
    for (const exit of [0, 1, 255, null]) {
      const r = recorder({ "/usr/bin/gnome-terminal": { exit }, "/usr/bin/kitty": {} });
      const t = tickets();
      const result = await acceptTerminal({
        chain: chain(["gnome-terminal", "/usr/bin/gnome-terminal"], ["kitty", "/usr/bin/kitty"]),
        build: build("linux"),
        ready: () => true,
        spawn: r.spawn,
        tickets: t.control,
        cwd: "/home/mira/work/portal",
        env: {},
        sleep: instant,
      });
      expect(result.outcome).toEqual({ kind: "accepted" });
      expect(r.requests).toHaveLength(1);
      expect(t.state.revoked).toEqual([]);
      // A terminal is never stopped by the service, whatever it did.
      expect(r.stopped).toEqual([]);
    }
  });

  test("a direct terminal: running after 2 s, exited 0, or claimed is Dispatched; a non-zero exit before any claim revokes the ticket and tries the next", async () => {
    const run = async (
      ghostty: { exit?: number | null; afterMs?: number; never?: true },
      spent = false,
    ) => {
      const r = recorder({ "/usr/bin/ghostty": ghostty, "/usr/bin/gnome-terminal": { exit: 0 } });
      const t = tickets();
      t.state.spent = spent;
      const result = await acceptTerminal({
        chain: chain(
          ["ghostty", "/usr/bin/ghostty"],
          ["gnome-terminal", "/usr/bin/gnome-terminal"],
        ),
        build: build("linux"),
        ready: () => true,
        spawn: r.spawn,
        tickets: t.control,
        cwd: "/home/mira/work/portal",
        env: {},
        watchMs: 200,
      });
      return { result, r, t };
    };
    // Still running after the watch: Dispatched, nothing else tried.
    const running = await run({ never: true });
    expect(running.result.outcome.kind).toBe("accepted");
    expect(running.r.requests).toHaveLength(1);
    // Exited 0 at once: Dispatched.
    const zero = await run({ exit: 0 });
    expect(zero.result.outcome.kind).toBe("accepted");
    expect(zero.r.requests).toHaveLength(1);
    // Exited non-zero after a claim: Dispatched, the ticket stays.
    const claimed = await run({ exit: 1 }, true);
    expect(claimed.result.outcome.kind).toBe("accepted");
    expect(claimed.t.state.revoked).toEqual([]);
    expect(claimed.r.requests).toHaveLength(1);
    // Exited non-zero, or by a signal, before any claim: the ticket is revoked first, and the next
    // terminal carries a new one.
    for (const exit of [1, null]) {
      const early = await run({ exit });
      expect(early.result.outcome.kind).toBe("accepted");
      expect(early.r.requests).toHaveLength(2);
      expect(early.t.state.revoked).toEqual([TICKET]);
      expect(early.r.requests[0]?.argv.at(-1)).toBe(TICKET);
      expect(early.r.requests[1]?.argv.at(-1)).toBe(early.t.state.current);
      expect(early.t.state.current).not.toBe(TICKET);
      expect(early.result.attempts.map((a) => a.result)).toEqual(["exited_early", "dispatched"]);
    }
    // Exited non-zero after the watch ended: it ran, so Dispatched.
    const late = await run({ exit: 1, afterMs: 600 });
    expect(late.result.outcome.kind).toBe("accepted");
    expect(late.r.requests).toHaveLength(1);
  });

  test("a revoke that finds the ticket spent means a claim came: Dispatched, nothing else tried", async () => {
    const r = recorder({ "/usr/bin/ghostty": { exit: 1 }, "/usr/bin/gnome-terminal": { exit: 0 } });
    const t = tickets();
    let asked = 0;
    const result = await acceptTerminal({
      chain: chain(["ghostty", "/usr/bin/ghostty"], ["gnome-terminal", "/usr/bin/gnome-terminal"]),
      build: build("linux"),
      ready: () => true,
      spawn: r.spawn,
      // The claim spends the ticket between the check and the revoke.
      tickets: {
        ...t.control,
        claimed: () => {
          asked += 1;
          return false;
        },
        replace: () => undefined,
      },
      cwd: "/w",
      env: {},
      sleep: () => new Promise(() => undefined),
    });
    expect(asked).toBe(1);
    expect(result.outcome.kind).toBe("accepted");
    expect(result.attempts.map((a) => a.result)).toEqual(["claimed_meanwhile"]);
    expect(r.requests).toHaveLength(1);
  });

  test("a spawn error, a missing program or a refused line starts nothing, keeps the ticket and tries the next; none left is Failed refused", async () => {
    const r = recorder({ "/usr/bin/ghostty": "missing", "/usr/bin/gnome-terminal": { exit: 0 } });
    const t = tickets();
    const result = await acceptTerminal({
      chain: chain(
        ["wezterm", undefined],
        ["kitty", "/usr/bin/kitty"],
        ["ghostty", "/usr/bin/ghostty"],
        ["gnome-terminal", "/usr/bin/gnome-terminal"],
      ),
      build: build("linux"),
      ready: (program) => program !== "/usr/bin/kitty",
      spawn: r.spawn,
      tickets: t.control,
      cwd: "/w",
      env: {},
      sleep: instant,
    });
    expect(result.outcome.kind).toBe("accepted");
    expect(result.attempts.map((a) => [a.app, a.result, a.error])).toEqual([
      ["wezterm", "no_program", undefined],
      ["kitty", "no_program", undefined],
      ["ghostty", "spawn_error", "ENOENT"],
      ["gnome-terminal", "dispatched", undefined],
    ]);
    // Nothing that started carried a ticket away: the same ticket throughout.
    expect(t.state.revoked).toEqual([]);
    expect(r.requests.map((q) => q.argv.at(-1))).toEqual([TICKET, TICKET]);

    const none = await acceptTerminal({
      chain: chain(["ghostty", "/usr/bin/ghostty"]),
      build: build("linux"),
      ready: () => true,
      spawn: recorder({ "/usr/bin/ghostty": "missing" }).spawn,
      tickets: tickets().control,
      cwd: "/w",
      env: {},
    });
    expect(none.outcome).toEqual({ kind: "refused", reason: "refused" });
  });

  test(
    "the scope probe: a systemd-run that never answers is ended and counts as no scopes after 5 s, once per start, and terminals start detached",
    { timeout: 30_000 },
    async () => {
      const probes: SpawnRequest[] = [];
      const stopped: string[] = [];
      const launcher = new TerminalLauncher({
        platform: "linux",
        settings: settings({ app: "gnome-terminal" }),
        install: "0123456789",
        shimCommand: [LINUX_TASKS],
        host: () => fakeHost("linux", ["/usr/bin/gnome-terminal"]),
        systemdRun: "/usr/bin/systemd-run",
        trueProgram: "/usr/bin/true",
        spawn: (request) => {
          probes.push(request);
          // systemd-run hangs (a user manager that does not answer); a terminal exits 0.
          const program = request.argv[0] ?? "";
          const hangs = program === "/usr/bin/systemd-run";
          return Promise.resolve({
            pid: 4242,
            exited: hangs
              ? new Promise(() => undefined)
              : Promise.resolve({ code: 0, signal: null }),
            stop: () => {
              stopped.push(program);
            },
          });
        },
      });
      // The probe's deadline on a fake clock, at the 5 s the probe promises; the start below runs
      // on the real one.
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      try {
        let answer: boolean | undefined;
        const asked = launcher.scopes({}).then((scopes) => (answer = scopes));
        await vi.advanceTimersByTimeAsync(4_999);
        expect(answer).toBeUndefined();
        expect(stopped).toEqual([]);
        await vi.advanceTimersByTimeAsync(1);
        await asked;
        expect(answer).toBe(false);
      } finally {
        vi.useRealTimers();
      }
      // The probe that did not answer was ended; nothing else ever is.
      expect(stopped).toEqual(["/usr/bin/systemd-run"]);
      const started = await launcher.start({
        launch: LAUNCH,
        folder: "/home/mira/work/portal",
        tickets: tickets().control,
        env: {},
        session: {},
      });
      expect(started.scoped).toBe(false);
      expect(started.outcome.kind).toBe("accepted");
      // The receipt's words: the terminal Dispatched and why it was chosen.
      expect(started.terminal).toEqual({ app: "gnome-terminal", source: "configured" });
      // One probe per start, then the terminal on its own, detached, outside any scope.
      expect(probes.map((p) => [p.argv[0], p.detached])).toEqual([
        ["/usr/bin/systemd-run", true],
        ["/usr/bin/gnome-terminal", true],
      ]);
      expect(stopped).toEqual(["/usr/bin/systemd-run"]);
    },
  );

  test.skipIf(process.platform === "win32")(
    "macOS: Terminal's start file is written owner-only right before open, which gets none of the product's variables; a failed open removes it and rotates the ticket",
    async () => {
      const root = mkdtempSync(join(tmpdir(), "ttasks-term-mac-"));
      try {
        mkdirSync(join(root, LAUNCH), { mode: 0o700 });
        const file = join(root, LAUNCH, "start");
        const run = async (
          app: "auto" | "apple-terminal",
          behave: Parameters<typeof recorder>[0],
        ) => {
          const r = recorder(behave);
          const t = tickets();
          const launcher = new TerminalLauncher({
            platform: "darwin",
            settings: settings({ app }),
            install: "0123456789",
            shimCommand: [MAC_TASKS],
            host: () => Promise.resolve(fakeHost("darwin", [MAC_GHOSTTY, APPLE])),
            executable: () => Promise.resolve(true),
            systemdRun: undefined,
            startFile: (launch) => join(root, launch, "start"),
            spawn: r.spawn,
            watchMs: 200,
          });
          const env = { PATH: "/usr/bin:/bin", [envVar("HOME")]: "/Users/mira/test-home" };
          const result = await launcher.start({
            launch: LAUNCH,
            folder: "/Users/mira/work/portal",
            tickets: t.control,
            env,
            session: {},
          });
          return { result, r, t };
        };
        // Ghostty did not start: nothing started, so Terminal gets the same ticket, in its file.
        const handed = await run("auto", { [MAC_GHOSTTY]: "missing", "/usr/bin/open": { exit: 0 } });
        expect(handed.result.outcome.kind).toBe("accepted");
        expect(handed.result.terminal).toEqual({ app: "apple-terminal", source: "fallback" });
        expect(handed.r.requests.map((q) => [q.argv[0], q.detached])).toEqual([
          [MAC_GHOSTTY, true],
          ["/usr/bin/open", true],
        ]);
        expect(handed.r.requests[0]?.env[envVar("HOME")]).toBe("/Users/mira/test-home");
        expect(handed.r.requests[1]?.env).toEqual({ PATH: "/usr/bin:/bin" });
        expect(handed.r.requests[1]?.argv.at(-1)).toBe(file);
        expect(statSync(file).mode & 0o777).toBe(0o700);
        expect(readFileSync(file, "utf8")).toContain(`'shim' '${TICKET}'`);
        expect(readFileSync(file, "utf8")).toContain("/Users/mira/test-home");
        expect(handed.t.state.revoked).toEqual([]);
        rmSync(file);

        // open could not hand it over: the file goes, the ticket is revoked, Ghostty gets a new one.
        const failed = await run("apple-terminal", {
          "/usr/bin/open": { exit: 1 },
          [MAC_GHOSTTY]: { never: true },
        });
        expect(failed.result.outcome.kind).toBe("accepted");
        expect(failed.result.attempts.map((a) => [a.app, a.kind, a.result])).toEqual([
          ["apple-terminal", "starter", "exited_early"],
          ["ghostty", "direct", "dispatched"],
        ]);
        expect(existsSync(file)).toBe(false);
        expect(failed.t.state.revoked).toEqual([TICKET]);
        expect(failed.r.requests[1]?.argv).toEqual([
          MAC_GHOSTTY,
          "-e",
          MAC_TASKS,
          "shim",
          failed.t.state.current,
        ]);
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    },
  );

  test("Windows: Windows Terminal is a handoff; the console's starter, hidden, carries the shim in its variables and is judged like a direct terminal", async () => {
    const wt = "C:\\Local\\Microsoft\\WindowsApps\\wt.exe";
    const run = async (starter: { exit?: number | null; afterMs?: number; never?: true }) => {
      const r = recorder({ [wt]: "missing", [POWERSHELL]: starter });
      const t = tickets();
      const result = await acceptTerminal({
        chain: chain(["wt", wt], ["console", POWERSHELL]),
        build: build("win32", WIN_TASKS),
        ready: () => true,
        spawn: r.spawn,
        tickets: t.control,
        cwd: "C:\\work\\portal",
        env: { PATH: "C:\\Windows" },
        watchMs: 200,
      });
      return { result, r, t };
    };
    // The starter started the shim and exited 0: Dispatched, with the same ticket wt never used.
    const ok = await run({ exit: 0 });
    expect(ok.result.outcome.kind).toBe("accepted");
    expect(ok.r.requests.map((q) => [q.argv[0], q.detached, q.hidden === true, q.cwd])).toEqual([
      [wt, false, false, "C:\\work\\portal"],
      [POWERSHELL, false, true, "C:\\work\\portal"],
    ]);
    expect(ok.r.requests[0]?.argv).toEqual([
      wt,
      "-w",
      "new",
      "new-tab",
      "--",
      WIN_TASKS,
      "shim",
      TICKET,
    ]);
    expect(ok.r.requests[1]?.argv.join("\u0000")).not.toContain(TICKET);
    expect(ok.r.requests[1]?.env).toEqual({
      PATH: "C:\\Windows",
      [CONSOLE_PROGRAM]: WIN_TASKS,
      [CONSOLE_ARGUMENTS]: `shim ${TICKET}`,
    });
    // Still running after the watch: Dispatched, the claim window decides.
    expect((await run({ never: true })).result.outcome.kind).toBe("accepted");
    // A non-zero exit: the start failed and nothing started; its ticket is revoked, and with no
    // terminal left the launch is refused.
    const failed = await run({ exit: 1 });
    expect(failed.result.outcome).toEqual({ kind: "refused", reason: "refused" });
    expect(failed.t.state.revoked).toEqual([TICKET]);
    expect(failed.result.attempts.map((a) => [a.app, a.kind, a.result, a.code])).toEqual([
      ["wt", "handoff", "spawn_error", undefined],
      ["console", "starter", "exited_early", 1],
    ]);
  });
});
