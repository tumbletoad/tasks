// @vitest-environment happy-dom
//
// Settings > About against a service the test answers: the version of each part that runs, a page
// the service no longer serves and what brings it in line (in the window and in a browser tab), a
// service that did not answer, the Agent Monitor's state in words, the places with the home as
// `~`, and Copy details, which holds versions and the platform and nothing of the person's. The
// window's bridge is read when the page loads, so each test loads the page's modules afresh.
import { RELEASE_REPOSITORY } from "@ttasks/brand";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const TOKEN = "token-that-stays-secret";
const LICENCE = `https://github.com/${RELEASE_REPOSITORY}/blob/main/LICENSE`;

const ABOUT = {
  service: { version: "0.4.0", build: "r40" },
  platform: "Windows 10.0.0 x64",
  monitor: { fits: true, build: { version: "0.2.1", build: "m21" } },
  places: {
    program: "~\\AppData\\Local\\Programs\\ttasks\\0.4.0",
    data: "~\\.ttasks",
    backups: "~\\.ttasks-backups",
  },
  links: {
    licence: LICENCE,
    website: "https://ttasks.app",
  },
};

const UPDATES = {
  eligible: true,
  running: "0.4.0",
  installed: "0.4.0",
  check: true,
  checked: { at: "2026-12-01T10:00:00.000Z", ok: true },
  checking: false,
  newer: null,
  attempt: null,
};

let container: HTMLElement;
let root: Root;
/** What the service answers About: a view, "stale" (another build), or "lost" (no answer). */
let about: unknown;
let updates: Record<string, unknown>;
let copied: string[];
let said: string[];
/** How often the window was asked to start again. */
let restarts: number;

beforeEach(() => {
  about = ABOUT;
  updates = { ...UPDATES };
  copied = [];
  said = [];
  restarts = 0;
  vi.resetModules();
  vi.stubGlobal(
    "fetch",
    vi.fn((url: string) => {
      const action = url.split("/").pop() ?? "";
      if (action === "about" && about === "lost") {
        return Promise.reject(new TypeError("Failed to fetch"));
      }
      if (action === "about" && about === "stale") {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              error: {
                code: "conflict",
                message: "",
                data: { reason: "build", service: { version: "0.5.0", build: "r50" } },
              },
            }),
            { status: 409 },
          ),
        );
      }
      const result = action === "about" ? about : updates;
      return Promise.resolve(new Response(JSON.stringify({ result }), { status: 200 }));
    }),
  );
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: {
      writeText: (text: string) => {
        copied.push(text);
        return Promise.resolve();
      },
    },
  });
  document.head.innerHTML =
    '<meta name="app-build" content="r40"><meta name="app-version" content="0.4.0">';
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
  document.head.innerHTML = "";
  delete (globalThis as { ttasksDesktop?: unknown }).ttasksDesktop;
  vi.unstubAllGlobals();
});

async function settle() {
  for (let i = 0; i < 8; i += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

/** TTasks's window as the page meets it, which started its page with `build`. */
function inWindow(build: { version: string; build: string } | undefined): void {
  Object.assign(globalThis, {
    ttasksDesktop: {
      signIn: () => undefined,
      restart: () => {
        restarts += 1;
      },
      onOpen: () => undefined,
      onSettings: () => undefined,
      onNotOpened: () => () => undefined,
      scale: { steps: [1], now: () => 1, set: () => undefined, onChange: () => () => undefined },
      ...(build === undefined ? {} : { build }),
    },
  });
}

/** Settings > About, its modules loaded now, so they read the bridge as it is. */
async function render() {
  const { Api } = await import("../api.ts");
  const { I18n } = await import("../i18n/intl.tsx");
  const { MachineContext, useMachine } = await import("./machine.ts");
  const { ToastContext } = await import("./frame.ts");
  const { About } = await import("./About.tsx");
  function WithApi() {
    const machine = useMachine();
    return (
      <MachineContext.Provider value={{ ...machine, api: new Api(TOKEN, "r40", () => undefined) }}>
        <ToastContext.Provider value={(text) => said.push(text)}>
          <About />
        </ToastContext.Provider>
      </MachineContext.Provider>
    );
  }
  act(() => {
    root.render(
      <I18n>
        <WithApi />
      </I18n>,
    );
  });
  await settle();
}

/** Each name of a fact with its value, as the section lists them. */
const facts = (): Record<string, string> =>
  Object.fromEntries(
    [...container.querySelectorAll("dt")].map((dt) => [
      dt.textContent,
      dt.nextElementSibling?.textContent ?? "",
    ]),
  );

const button = (name: string): HTMLElement => {
  const found = [...container.querySelectorAll<HTMLElement>("button")].find(
    (b) => b.textContent === name,
  );
  if (found === undefined) throw new Error(`no button ${name}`);
  return found;
};

const press = async (el: HTMLElement) => {
  await act(async () => {
    el.click();
    await Promise.resolve();
  });
  await settle();
};

describe("[A7.3.12.settings.about.page] Settings > About", () => {
  test("names the version of each part that runs, the platform, the places and the terms", async () => {
    inWindow({ version: "0.4.0", build: "r40" });
    await render();
    expect(facts()).toMatchObject({
      TTasks: "0.4.0, build r40",
      "This page": "0.4.0, build r40",
      "This window": "0.4.0, build r40",
      "TTAM Core": "0.2.1, build m21",
      System: "Windows 10.0.0 x64",
      Program: "~\\AppData\\Local\\Programs\\ttasks\\0.4.0",
      Data: "~\\.ttasks",
      Backups: "~\\.ttasks-backups",
      Licence: "Sustainable Use License 1.0",
      Website: "ttasks.app",
    });
    expect(facts()["Privacy"]).toContain("No telemetry.");
    expect([...container.querySelectorAll("a")].map((a) => a.getAttribute("href"))).toEqual([
      LICENCE,
      "https://ttasks.app",
    ]);
    // Every part runs the same build: nothing asks the person to do anything.
    expect(container.querySelectorAll('[role="status"]:not(:empty)')).toHaveLength(0);
  });

  test("in a browser the window is said in words, and a window that did not say is not known", async () => {
    await render();
    expect(facts()["This window"]).toBe("None: this page is open in a browser");
    act(() => {
      root.unmount();
    });
    root = createRoot(container);
    vi.resetModules();
    inWindow(undefined);
    await render();
    expect(facts()["This window"]).toBe("Not known");
  });

  test("after an update, a window names the build the service runs and starts again, never Reload", async () => {
    inWindow({ version: "0.4.0", build: "r40" });
    about = "stale";
    await render();
    expect(facts()).toMatchObject({
      TTasks: "0.5.0, build r50",
      "This page": "0.4.0, build r40",
      "This window": "0.4.0, build r40",
    });
    expect(container.querySelector('[data-part="stale"]')?.textContent).toContain("This window");
    expect(() => button("Reload")).toThrow();
    await press(button("Start TTasks again"));
    expect(restarts).toBe(1);
    // The places come from the service: they wait for the page that reads them.
    expect(facts()["Data"]).toBeUndefined();
  });

  test("after an update, a browser tab names the build the service runs and offers Reload", async () => {
    about = "stale";
    await render();
    expect(facts()["TTasks"]).toBe("0.5.0, build r50");
    expect(container.querySelector('[data-part="stale"]')?.textContent).toContain("This page");
    expect(button("Reload")).toBeDefined();
    expect(() => button("Start TTasks again")).toThrow();
  });

  test("a service that did not answer is said, and Try again reads it again", async () => {
    about = "lost";
    await render();
    expect(facts()["TTasks"]).toBe("Did not answer");
    // The links come with the service's answer: without it, their words alone.
    expect(facts()["Licence"]).toBe("Sustainable Use License 1.0");
    expect(container.querySelectorAll("a")).toHaveLength(0);
    about = ABOUT;
    await press(button("Try again"));
    expect(facts()["TTasks"]).toBe("0.4.0, build r40");
  });

  test("a newer version installed than the service runs says how to switch", async () => {
    updates = { ...UPDATES, installed: "0.5.0" };
    await render();
    const line = container.querySelector('[data-part="installed"]')?.textContent ?? "";
    expect(line).toContain("0.5.0");
    expect(line).toContain("0.4.0");
    expect(line).toContain("ttasks service restart");
  });

  test("the Agent Monitor that is missing or does not fit is said in words", async () => {
    about = {
      ...ABOUT,
      monitor: { fits: false, problem: { kind: "not_installed", reason: "not_found" } },
    };
    await render();
    expect(facts()["TTAM Core"]).toBe("Missing");
    act(() => {
      root.unmount();
    });
    root = createRoot(container);
    about = {
      ...ABOUT,
      monitor: {
        fits: false,
        problem: {
          kind: "does_not_fit",
          monitor: "newer",
          found: { version: "0.9.0", build: null },
        },
      },
    };
    await render();
    expect(facts()["TTAM Core"]).toBe("0.9.0 · Does not fit TTasks");
  });

  test("Copy details holds each part's version and the platform, and no place, token or name", async () => {
    inWindow({ version: "0.3.0", build: "r30" });
    about = {
      ...ABOUT,
      monitor: { fits: false, problem: { kind: "failed", reason: "no_hello" } },
    };
    await render();
    await press(button("Copy details"));
    expect(copied).toEqual([
      [
        "TTasks: 0.4.0, build r40",
        "This page: 0.4.0, build r40",
        "This window: 0.3.0, build r30",
        "TTAM Core: Did not answer",
        "System: Windows 10.0.0 x64",
        "",
      ].join("\n"),
    ]);
    expect(said).toEqual(["Details copied"]);
    const text = copied.join("");
    expect(text).not.toContain("~");
    expect(text).not.toContain("ttasks-backups");
    expect(text).not.toContain(TOKEN);
  });

  test("Copy details from a browser tab with the service out of reach says what it does not know", async () => {
    about = "lost";
    document.head.innerHTML = "";
    await render();
    await press(button("Copy details"));
    expect(copied).toEqual([
      "TTasks: Did not answer\nThis page: Not known\nThis window: None: this page is open in a browser\n",
    ]);
  });
});
