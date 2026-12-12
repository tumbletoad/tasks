// @vitest-environment happy-dom
//
// The Inbox's Review group names its rows' status in its heading, so its rows carry no Review chip.
// A new task in Review stands under New, where the chip still says it waits for a look.
import { areaNode, nodesOf } from "@ttasks/client/test/nodes";
import { VIEW_LIST, viewFilter } from "@ttasks/client/today";
import type { TaskRow } from "@ttasks/client/store";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, test } from "vitest";
import { Unserved, type Api } from "../api.ts";
import { Session } from "../context.ts";
import { I18n } from "../i18n/intl.tsx";
import { Live } from "../live.ts";
import { Tasks } from "../task/Tasks.tsx";
import { TaskList } from "./TaskList.tsx";
import { FakeFrames } from "../../test/fake-frames.ts";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SPACE = { id: "sp_0123456789abcdefghjkmnpqrs", name: "Mira", ref_prefix: "M" };

function task(n: number, fields: Partial<TaskRow>): TaskRow {
  return {
    id: `t_${String(n).padStart(5, "0")}`,
    ref: `M-${String(n)}`,
    title: `Task ${String(n)}`,
    status: "open",
    inbox: false,
    lifecycle: "active",
    parent: "a_1",
    position: `p${String(n).padStart(5, "0")}`,
    created_at: Date.UTC(2026, 10, n),
    version: 1,
    ...fields,
  };
}

let container: HTMLDivElement | undefined;
let root: Root | undefined;
let live: Live | undefined;

afterEach(() => {
  act(() => {
    root?.unmount();
  });
  container?.remove();
  live?.stop();
});

function inbox(tasks: TaskRow[]): void {
  const api = {
    client: { task: {} },
    busy: () => Promise.resolve({ busy: [], last: {} }),
    receipts: () => Promise.resolve([]),
    unserved: new Unserved(),
  } as unknown as Api;
  const shown = new Live({
    api,
    route: { space: SPACE.id },
    build: "",
    onSpace: () => undefined,
    onSignedOut: () => undefined,
    frames: new FakeFrames(),
  });
  live = shown;
  const box = document.createElement("div");
  container = box;
  document.body.append(box);
  const list = VIEW_LIST.inbox;
  const filter = viewFilter("inbox");
  if (filter === undefined) throw new Error("the Inbox has a filter");
  root = createRoot(box);
  act(() => {
    root?.render(
      <I18n>
        <Session.Provider value={{ api, live: shown }}>
          <Tasks>
            <TaskList
              view="inbox"
              grouping={list.grouping}
              group={list.group}
              filter={filter}
              empty=""
            />
          </Tasks>
        </Session.Provider>
      </I18n>,
    );
  });
  act(() => {
    shown.store.push({
      type: "snapshot",
      space: SPACE,
      cursor: { epoch: 1, incarnation: "ai_0123456789abcdefghjkmnpq", seq: 10 },
      tasks,
      nodes: nodesOf(SPACE.id, areaNode({ id: "a_1", title: "Lumen", position: "a" }, SPACE.id)),
      instances: [],
    });
    shown.store.flush();
  });
}

const chipOf = (id: string) =>
  document.querySelector(`li[data-key="${id}"] [data-kind="review"]`)?.textContent ?? undefined;

describe("[A5.3.5.web.inbox-review-chip] the Inbox's Review group does not repeat its rows' status", () => {
  test("a row under Review has no chip, a new task in Review under New keeps its chip", () => {
    inbox([
      task(1, { status: "review" }),
      task(2, { status: "review", inbox: true }),
      task(3, { inbox: true }),
    ]);
    expect(document.querySelector('li[data-key="t_00001"]')).not.toBeNull();
    expect(chipOf("t_00001")).toBeUndefined();
    expect(chipOf("t_00002")).toBe("Review");
    expect(document.querySelector('li[data-key="t_00003"] [data-kind]')).toBeNull();
  });
});
