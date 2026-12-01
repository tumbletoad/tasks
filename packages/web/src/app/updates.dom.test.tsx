// @vitest-environment happy-dom
//
// Settings > Updates against a service the test answers: a copy that does not update itself says
// so and offers nothing; a newer version offers Update; runs at work make Update say so and offer
// to wait; the attempt shows as it runs and with its reason when it failed. And the side menu's
// rule: which version it offers.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { Api } from "../api.ts";
import { I18n } from "../i18n/intl.tsx";
import { MachineContext, useMachine } from "./machine.ts";
import { Updates } from "./Updates.tsx";
import { offered, viewOf } from "./updates.ts";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLElement;
let root: Root;
const posted: { action: string; body: Record<string, unknown> }[] = [];
let status: Record<string, unknown>;
let updateAnswers: unknown[];

const STATUS = {
  eligible: true,
  check: true,
  installed: "0.3.0",
  checked: { at: "2026-12-01T10:00:00.000Z", ok: true },
  checking: false,
  newer: { version: "0.4.0", page: null },
  attempt: null,
};

beforeEach(() => {
  posted.length = 0;
  status = { ...STATUS };
  updateAnswers = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((url: string, init: { body: string }) => {
      const action = url.split("/").pop() ?? "";
      const body = JSON.parse(init.body) as Record<string, unknown>;
      posted.push({ action, body });
      if (action === "updates_switch") status = { ...status, check: body["check"] };
      const result = action === "update" ? updateAnswers.shift() : status;
      return Promise.resolve(new Response(JSON.stringify({ result }), { status: 200 }));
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
});

async function settle() {
  for (let i = 0; i < 6; i += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

function WithApi({ api }: { readonly api: Api }) {
  const machine = useMachine();
  return (
    <MachineContext.Provider value={{ ...machine, api }}>
      <Updates />
    </MachineContext.Provider>
  );
}

async function render() {
  act(() => {
    root.render(
      <I18n>
        <WithApi api={new Api("t", "b", () => undefined)} />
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

describe("[A2.3.12.6.update.page] Settings > Updates", () => {
  test("a copy that does not update itself says so plainly and offers no button", async () => {
    status = { ...STATUS, eligible: false, newer: null };
    await render();
    expect(container.textContent).toContain("This is TTasks 0.3.0.");
    expect(container.textContent).toContain("does not update itself");
    expect(container.querySelectorAll("button")).toHaveLength(0);
  });

  test("a newer version offers Update; runs at work make it say so and offer to wait; then the attempt shows", async () => {
    await render();
    expect(container.textContent).toContain("TTasks 0.4.0 is available.");
    updateAnswers = [
      { started: false, runs: [{ space: "sp_1", run: "rn_1", task: "MIRA-12", state: "running" }] },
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
  });

  test("a failed attempt shows its reason, and Update is offered again", async () => {
    status = {
      ...STATUS,
      attempt: {
        state: "failed",
        id: "0123456789abcdef",
        to: "0.4.0",
        message: "The download was cut off.",
      },
    };
    await render();
    expect(container.textContent).toContain(
      "The update to 0.4.0 did not finish: The download was cut off.",
    );
    expect(button("Update to 0.4.0")).toBeDefined();
  });

  test("the switch turns the check off in machine.toml, and says so", async () => {
    status = { ...STATUS, newer: null };
    await render();
    expect(container.textContent).toContain("This is the newest version.");
    const toggle = container.querySelector<HTMLInputElement>('input[role="switch"]');
    expect(toggle?.checked).toBe(true);
    await press(toggle as unknown as HTMLElement);
    expect(posted).toContainEqual({ action: "updates_switch", body: { check: false } });
    expect(container.textContent).toContain("does not look for new versions");
  });
});

describe("[A2.3.12.6.update.page] the side menu offers a version", () => {
  test("only a newer one, not while an update to it runs or once it is in place; again after a failure", () => {
    const view = (over: Record<string, unknown>) => viewOf({ ...STATUS, ...over });
    expect(offered(view({}))).toBe("0.4.0");
    expect(offered(view({ newer: null }))).toBeNull();
    expect(offered(view({ eligible: false }))).toBeNull();
    expect(offered(view({ attempt: { state: "updating", id: "x", to: "0.4.0" } }))).toBeNull();
    expect(
      offered(view({ attempt: { state: "updated", id: "x", from: "0.3.0", to: "0.4.0" } })),
    ).toBeNull();
    expect(
      offered(view({ attempt: { state: "failed", id: "x", to: "0.4.0", message: "m" } })),
    ).toBe("0.4.0");
  });
});
