// @vitest-environment happy-dom
//
// An expanded task's thread waits for its sessions and runs to be read, so they never slot in
// between its notes later; a read that fails counts as read, and the thread is drawn all the same.
// An open card whose task has a T3 Code thread reads it again each minute, also while T3 Code said
// nothing, so its state shows once T3 Code answers.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, test, vi } from "vitest";
import { Unserved, type Api, type Receipt } from "../api.ts";
import { ToastContext } from "../app/frame.ts";
import { Session } from "../context.ts";
import { FollowProvider } from "../task/follow.tsx";
import { I18n } from "../i18n/intl.tsx";
import { Live } from "../live.ts";
import type { SnapshotMessage, TaskRow } from "@ttasks/client/store";
import { TaskList } from "./TaskList.tsx";
import { FakeFrames } from "../../test/fake-frames.ts";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SPACE = { id: "sp_0123456789abcdefghjkmnpqrs", name: "Mira", ref_prefix: "M" };
const TASK: TaskRow = {
  id: "t_00001",
  ref: "M-1",
  title: "Plan the garden shed",
  status: "open",
  inbox: false,
  parent: "sp_0123456789abcdefghjkmnpqrs",
  lifecycle: "active",
  position: "p00001",
  created_at: Date.UTC(2026, 10, 1),
  version: 1,
};

const snapshot: SnapshotMessage = {
  type: "snapshot",
  space: SPACE,
  cursor: { epoch: 1, incarnation: "ai_0123456789abcdefghjkmnpq", seq: 10 },
  tasks: [TASK],
  nodes: [],
  instances: [],
};

const digest = {
  view: "digest",
  as_of: "1.10.01234567",
  task: {
    id: TASK.id,
    ref: TASK.ref,
    title: TASK.title,
    brief: "",
    status: "open",
    inbox: false,
    lifecycle: "active",
    priority: 4,
    focus: false,
    description: "",
    learnings: [],
    instructions: [],
    notes: [],
    log: [],
    sources: [],
    more: { instructions: 0, notes: 0, log: 0, sources: 0, learnings: 0 },
    version: 1,
  },
};

const sections = {
  view: "sections",
  as_of: "1.10.01234567",
  sections: {
    notes: [
      {
        ref: "n1",
        author: "user",
        for_agents: false,
        at: "2026-11-10T09:00:00Z",
        text: "Measured the spot: level.",
      },
    ],
  },
};

const lost = () => Promise.reject(new TypeError("Failed to fetch"));

let container: HTMLDivElement | undefined;
let root: Root | undefined;
let live: Live | undefined;

afterEach(() => {
  act(() => {
    root?.unmount();
  });
  container?.remove();
  live?.stop();
  vi.restoreAllMocks();
});

/** Opens the task's card against a service whose sessions or runs read fails, or gives these. */
async function open(
  fails: "receipts" | "runs" | undefined,
  receipts: () => readonly Receipt[] = () => [],
): Promise<HTMLElement> {
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
    this: HTMLElement,
  ) {
    const height = this.hasAttribute("data-index") ? 52 : 0;
    return {
      x: 0,
      y: 0,
      top: 0,
      left: 0,
      bottom: height,
      right: 800,
      width: 800,
      height,
    } as DOMRect;
  });
  Object.defineProperty(window, "innerHeight", { configurable: true, value: 800 });
  const api = {
    client: {
      task: {
        get: (input: { readonly sections?: unknown }) =>
          Promise.resolve(input.sections === undefined ? digest : sections),
      },
    },
    busy: () => Promise.resolve({ busy: [], last: {} }),
    receipts: () => (fails === "receipts" ? lost() : Promise.resolve(receipts())),
    runs: () => (fails === "runs" ? lost() : Promise.resolve([])),
    unserved: new Unserved(),
  } as unknown as Api;
  live = new Live({
    api,
    route: { space: SPACE.id },
    build: "",
    onSpace: () => undefined,
    onSignedOut: () => undefined,
    frames: new FakeFrames(),
  });
  const shown = document.createElement("div");
  container = shown;
  document.body.append(shown);
  root = createRoot(shown);
  const session = { api, live };
  act(() => {
    root?.render(
      <I18n>
        <ToastContext.Provider value={() => undefined}>
          <Session.Provider value={session}>
            <FollowProvider>
              <TaskList view="open" filter={() => true} empty="" />
            </FollowProvider>
          </Session.Provider>
        </ToastContext.Provider>
      </I18n>,
    );
  });
  act(() => {
    live?.store.push(snapshot);
    live?.store.flush();
  });
  act(() => {
    document.querySelector<HTMLElement>(`li[data-key="${TASK.id}"] [data-part="title"]`)?.click();
  });
  await act(async () => {
    for (let i = 0; i < 20; i += 1) await Promise.resolve();
  });
  return shown;
}

const noteText = () =>
  [...document.querySelectorAll('[data-entry="note"] [data-part="entry-text"]')].map(
    (note) => note.textContent,
  );

describe("[A5.3.7.web.detail] a failed read of the sessions or the runs still lets the thread be drawn", () => {
  test("the runs cannot be read: the card's notes are drawn", async () => {
    await open("runs");
    expect(noteText()).toEqual(["Measured the spot: level."]);
  });

  test("the sessions cannot be read: the card's notes are drawn", async () => {
    await open("receipts");
    expect(noteText()).toEqual(["Measured the spot: level."]);
  });
});

describe("[A4.3.4.1.t3.thread] an open card reads its T3 Code thread again each minute", () => {
  test("opened while T3 Code did not answer, it shows the thread's state once T3 Code does", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    try {
      const thread: Receipt = {
        id: "la_00r5mfcw5rfzxb9enb2vg50z3g",
        reference: "L7KQ21",
        instance: "t3",
        route: "t3-mcp",
        state: "confirmed",
        reason: null,
        at: { prepared: Date.UTC(2026, 10, 10, 9), confirmed: Date.UTC(2026, 10, 10, 9) },
      };
      let told: Receipt = thread;
      await open(undefined, () => [told]);
      const entry = () => document.querySelector('[data-entry="session"]')?.textContent ?? "";
      expect(entry()).toContain("Opened in");
      expect(entry()).not.toContain("working");
      told = { ...thread, session: "running", activity: "working" };
      await act(async () => {
        vi.advanceTimersByTime(60_000);
        for (let i = 0; i < 20; i += 1) await Promise.resolve();
      });
      expect(entry()).toContain("· working");
    } finally {
      vi.useRealTimers();
    }
  });
});
