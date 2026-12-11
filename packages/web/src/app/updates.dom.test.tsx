// @vitest-environment happy-dom
//
// The updates in Settings > About against a service the test answers: a copy that does not update
// itself says so and offers no Update; the last look for a newer version is said as it
// was, also before the first; Update meets runs at work and offers to wait; a press is "starting"
// until the service names it, then its record wins over the page's own words; a service that did
// not answer is said; after a good update the service's new build ends it with Reload in a browser
// tab. And
// the side menu: which version it offers, and that it reads nothing while Settings is closed.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { Api } from "../api.ts";
import { I18n } from "../i18n/intl.tsx";
import { MachineContext, useMachine } from "./machine.ts";
import { RestoreContext, type Restore } from "./restore.ts";
import { About } from "./About.tsx";
import { offered, useUpdates, viewOf } from "./updates.ts";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLElement;
let root: Root;
const posted: { action: string; body: Record<string, unknown> }[] = [];
let status: Record<string, unknown>;
/** Each answer to Update in turn: a result, "lost" (no answer) or a refusal's words. */
let updateAnswers: unknown[];
/** The service answers every request as another build: the update is done. */
let newBuild = false;
/** The service refuses the switch. */
let switchRefused = false;
/** What the section offers Settings' Restore, if anything. */
let restoreOffered: Restore | undefined;

const STATUS = {
  eligible: true,
  running: "0.3.0",
  installed: "0.3.0",
  check: true,
  checked: { at: "2026-12-01T10:00:00.000Z", ok: true },
  checking: false,
  newer: { version: "0.4.0", page: null },
  attempt: null,
};

const ABOUT = {
  service: { version: "0.3.0", build: "b" },
  platform: "Linux 6.8.0 x64",
  monitor: { fits: false, problem: { kind: "missing" } },
  places: { program: "~/.local/share/ttasks", data: "~/.ttasks", backups: "~/.ttasks-backups" },
  links: { licence: "https://example.test/licence", website: "https://example.test" },
};

const refusal = (message: string) =>
  new Response(JSON.stringify({ error: { code: "conflict", message, data: {} } }), {
    status: 409,
  });

beforeEach(() => {
  posted.length = 0;
  status = { ...STATUS };
  updateAnswers = [];
  newBuild = false;
  switchRefused = false;
  restoreOffered = undefined;
  vi.stubGlobal(
    "fetch",
    vi.fn((url: string, init: { body: string }) => {
      const action = url.split("/").pop() ?? "";
      const body = JSON.parse(init.body) as Record<string, unknown>;
      posted.push({ action, body });
      if (newBuild) {
        return Promise.resolve(
          new Response(
            JSON.stringify({ error: { code: "conflict", message: "", data: { reason: "build" } } }),
            { status: 409 },
          ),
        );
      }
      if (action === "about") {
        return Promise.resolve(new Response(JSON.stringify({ result: ABOUT }), { status: 200 }));
      }
      if (action === "updates_switch" && switchRefused) return Promise.resolve(refusal("No."));
      if (action === "updates_switch") status = { ...status, check: body["check"] };
      if (action !== "update") {
        return Promise.resolve(new Response(JSON.stringify({ result: status }), { status: 200 }));
      }
      const answer = updateAnswers.shift();
      if (answer === "lost") return Promise.reject(new TypeError("Failed to fetch"));
      if (typeof answer === "string") return Promise.resolve(refusal(answer));
      return Promise.resolve(new Response(JSON.stringify({ result: answer }), { status: 200 }));
    }),
  );
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

async function settle() {
  for (let i = 0; i < 8; i += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

/** The side menu's use of the state: it reads, and offers a version, without the section. */
function SideMenu() {
  const version = offered(useUpdates(useMachine().api).view);
  return <p data-part="offer">{version ?? ""}</p>;
}

function WithApi({ api, section }: { readonly api: Api; readonly section: boolean }) {
  const machine = useMachine();
  return (
    <MachineContext.Provider value={{ ...machine, api }}>
      <SideMenu />
      <RestoreContext.Provider
        value={(restore) => {
          restoreOffered = restore;
        }}
      >
        {section ? <About /> : null}
      </RestoreContext.Provider>
    </MachineContext.Provider>
  );
}

async function render(section = true) {
  act(() => {
    root.render(
      <I18n>
        <WithApi api={new Api("t", "b", () => undefined)} section={section} />
      </I18n>,
    );
  });
  await settle();
}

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

const reads = () => posted.filter((p) => p.action === "updates").length;

describe("[A2.3.12.6.update.page] Settings > About's updates", () => {
  test("a copy that does not update itself names the running version, says so plainly and offers no Update", async () => {
    status = { ...STATUS, eligible: false, installed: null, newer: null };
    await render();
    expect(container.textContent).toContain("0.3.0, build b");
    expect(container.textContent).toContain("does not update itself");
    expect(() => button("Check now")).toThrow();
    expect(container.querySelector('input[role="switch"]')).toBeNull();
  });

  test("before the first look it does not claim nothing newer is out; a failed look says why, apart from an update that finished", async () => {
    status = { ...STATUS, checked: null, newer: null };
    await render();
    expect(container.textContent).toContain("TTasks has not looked for a newer version yet.");
    expect(container.textContent).not.toContain("No newer version is out");
    act(() => {
      root.unmount();
    });
    root = createRoot(container);
    status = {
      ...STATUS,
      newer: null,
      checked: {
        at: "2026-12-01T11:00:00.000Z",
        ok: false,
        message: "Could not check for updates (HTTP 404).",
      },
      attempt: { state: "updated", id: "a1", from: "0.2.0", to: "0.3.0", attention: 0 },
    };
    await render();
    expect(container.textContent).toContain(
      "Could not check for updates (HTTP 404). Last tried on",
    );
    expect(container.textContent).toContain("Updated to 0.3.0.");
  });

  test("Update meets runs at work and offers to wait; the press starts until the service names it; then its record shows", async () => {
    await render();
    expect(container.textContent).toContain("TTasks 0.4.0 is available.");
    updateAnswers = [
      { started: false, runs: [{ task: "MIRA-12", state: "running" }] },
      { started: true, attempt: "0123456789abcdef" },
    ];
    await press(button("Update to 0.4.0"));
    expect(posted).toContainEqual({ action: "update", body: { wait: false } });
    expect(container.textContent).toContain("A background run is working: MIRA-12.");
    expect(container.textContent).toContain("stops none of them");
    status = { ...STATUS, attempt: { state: "downloading", id: "0123456789abcdef", to: "0.4.0" } };
    await press(button("Update when it has finished"));
    expect(posted).toContainEqual({ action: "update", body: { wait: true } });
    expect(container.textContent).toContain("Updating to 0.4.0.");
    expect(() => button("Update to 0.4.0")).toThrow();
    expect(container.querySelector('[data-part="offer"]')?.textContent).toBe("");
  });

  test("Update with the service out of reach says so; another tab's refusal gives way to the attempt it recorded", async () => {
    updateAnswers = ["lost", "An update is already under way."];
    await render();
    await press(button("Update to 0.4.0"));
    expect(container.textContent).toContain("TTasks's service did not answer. Try again.");
    await press(button("Update to 0.4.0"));
    expect(container.textContent).toContain("An update is already under way.");
    status = {
      ...STATUS,
      attempt: { state: "failed", id: "b2", to: "0.4.0", message: "The trial found a problem." },
    };
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
      await Promise.resolve();
    });
    await settle();
    expect(container.textContent).toContain(
      "The update to 0.4.0 did not finish: The trial found a problem.",
    );
    expect(container.textContent).not.toContain("already under way");
  });

  test("after a good update the service's new build ends it here: it says so and offers Reload", async () => {
    vi.useFakeTimers();
    status = { ...STATUS, attempt: { state: "updating", id: "c3", to: "0.4.0" } };
    await render();
    expect(container.textContent).toContain("Updating to 0.4.0.");
    newBuild = true;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2_000);
    });
    await settle();
    expect(container.querySelector('[data-part="stale"]')).not.toBeNull();
    expect(button("Reload")).toBeDefined();
    const before = posted.length;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    expect(posted.length).toBe(before);
  });

  test("the switch turns the check off, and the side menu's line goes with it", async () => {
    await render();
    expect(container.querySelector('[data-part="offer"]')?.textContent).toBe("0.4.0");
    const toggle = container.querySelector<HTMLInputElement>('input[role="switch"]');
    expect(toggle?.checked).toBe(true);
    await press(toggle as unknown as HTMLElement);
    expect(posted).toContainEqual({ action: "updates_switch", body: { check: false } });
    expect(container.querySelector('[data-part="offer"]')?.textContent).toBe("");
    expect(button("Check now")).toBeDefined();
  });

  test("Restore turns the check back on once the service took it, and Undo once it took that", async () => {
    status = { ...STATUS, check: false };
    switchRefused = true;
    await render();
    const toggle = () => container.querySelector<HTMLInputElement>('input[role="switch"]');
    const restore = restoreOffered;
    if (restore === undefined) throw new Error("no Restore offered");
    // A refusal is no restore: it says so, and the switch stays as the service has it.
    let refused = false;
    await act(async () => {
      await restore().catch(() => {
        refused = true;
      });
    });
    await settle();
    expect(refused).toBe(true);
    expect(toggle()?.checked).toBe(false);

    switchRefused = false;
    let undo: (() => Promise<void>) | undefined;
    await act(async () => {
      undo = await restore();
    });
    await settle();
    expect(toggle()?.checked).toBe(true);
    expect(restoreOffered).toBeUndefined();
    await act(async () => {
      await undo?.();
    });
    await settle();
    expect(toggle()?.checked).toBe(false);
  });
});

describe("[A2.3.12.6.update.page] the side menu", () => {
  test("offers a newer version only while the check is on and no update to it runs or put it in place, also after a rollback", () => {
    const view = (over: Record<string, unknown>) => viewOf({ ...STATUS, ...over });
    expect(offered(view({}))).toBe("0.4.0");
    expect(offered(view({ newer: null }))).toBeNull();
    expect(offered(view({ eligible: false }))).toBeNull();
    expect(offered(view({ check: false }))).toBeNull();
    expect(offered(view({ attempt: { state: "updating", id: "x", to: "0.4.0" } }))).toBeNull();
    const updated = { state: "updated", id: "x", from: "0.3.0", to: "0.4.0" };
    expect(offered(view({ installed: "0.4.0", attempt: updated }))).toBeNull();
    // `ttasks update --rollback` went back to 0.3.0 since: 0.4.0 is offered again.
    expect(offered(view({ attempt: updated }))).toBe("0.4.0");
    expect(
      offered(view({ attempt: { state: "failed", id: "x", to: "0.4.0", message: "m" } })),
    ).toBe("0.4.0");
  });

  test("with Settings closed it reads once, and again only when the tab comes to the front, also while an update runs", async () => {
    vi.useFakeTimers();
    status = { ...STATUS, attempt: { state: "downloading", id: "d4", to: "0.4.0" } };
    await render(false);
    expect(reads()).toBe(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30 * 60_000);
    });
    expect(reads()).toBe(1);
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
      await Promise.resolve();
    });
    expect(reads()).toBe(2);
  });
});
