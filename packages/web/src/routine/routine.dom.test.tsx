// @vitest-environment happy-dom
//
// A routine's row and the Routines page's lists: the round box with its loop checks off this time
// and never finishes the routine, the line names the schedule, who does it and when, and the lists
// are Due, Coming and Paused. Fixture data only.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import type { RoutineRow } from "@ttasks/client/store";
import type { Clock } from "@ttasks/client/today";
import { Unserved, type Api } from "../api.ts";
import { Session } from "../context.ts";
import { I18n } from "../i18n/intl.tsx";
import { Live } from "../live.ts";
import { FakeFrames } from "../../test/fake-frames.ts";
import { NewRoutineFrame, type RoutineMade } from "./NewRoutineWindow.tsx";
import { ToastContext } from "../app/frame.ts";
import type { Instance } from "@ttasks/contracts/runs";
import { RoutineItem, RoutineLists, type RoutineActions } from "./Routine.tsx";
import type { RoutineCardActions } from "./actions.ts";
import { ReadRoutine, RoutineCard, type RoutineEntryView } from "./RoutineCard.tsx";
import { areaNode, nodesOf, projectNode, TEST_SPACE, treeOf } from "@ttasks/client/test/nodes";
import { areaSlots } from "@ttasks/client/today";
import { projectRoutines, routinePlace } from "./model.ts";
import { promptField } from "../../test/prompt-field.ts";
import { tabKept } from "../kept.ts";

/** An opened routine with no description asks whether it had one: here it never did. */
const UNWRITTEN = {
  page: {
    history: () => Promise.resolve({ view: "versions", as_of: "1.10.01234567", versions: [] }),
  },
};

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** Wednesday 9 December 2026, 10:00 in Amsterdam. */
const CLOCK: Clock = {
  today: "2026-12-09",
  now: Date.UTC(2026, 11, 9, 9, 0),
  timeZone: "Europe/Amsterdam",
  locale: "en-GB",
};

let n = 0;
const routine = (patch: Partial<RoutineRow>): RoutineRow => {
  n += 1;
  return {
    id: `t_r${String(n).padStart(4, "0")}`,
    ref: `M-${String(n)}`,
    kind: "routine",
    title: `Routine ${String(n)}`,
    parent: "sp_a",
    position: "a",
    priority: 4,
    lifecycle: "active",
    rule: "FREQ=WEEKLY;BYDAY=SA",
    start: "2026-11-01",
    tz: "Europe/Amsterdam",
    due_date: "2026-12-12",
    paused: false,
    by: "you",
    entries: 0,
    version: 1,
    ...patch,
  };
};

let container: HTMLDivElement;
let root: Root;
const done: string[] = [];
const skipped: string[] = [];
const actions: RoutineActions = {
  done: (r) => done.push(r.title),
  skip: (r) => skipped.push(r.title),
  pause: (r) => skipped.push(`pause ${r.title}`),
  resume: (r) => skipped.push(`resume ${r.title}`),
  run: (r) => skipped.push(`run ${r.title}`),
};

beforeEach(() => {
  done.length = 0;
  skipped.length = 0;
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
});

const show = (routines: RoutineRow[]) => {
  act(() => {
    root.render(
      <I18n>
        <RoutineLists routines={routines} clock={CLOCK} actions={actions} />
      </I18n>,
    );
  });
};
/** A text as a person reads it: any space is a space, however the line is held together. */
const read = (node: Node | null | undefined) => node?.textContent?.replace(/\s/gu, " ");
const lines = (part: string) =>
  [...container.querySelectorAll(`[data-part="${part}"] [data-part="routine"]`)].map((row) =>
    [
      read(row.querySelector("[data-part=routine] > div > div")),
      ...[...row.querySelectorAll('[data-part="routine-part"]')].map(read),
    ].join(" · "),
  );

describe("[A5.routines.web.lists] a routine's row and the Routines page's lists", () => {
  test("Due, Coming and Paused, each line its schedule, who does it, when, and its newest entry", () => {
    show([
      routine({
        title: "Water the plants",
        due_date: "2026-12-05",
        last_state: "done",
        // Done on Friday for its Saturday: the line says the day it was done.
        last_at: Date.UTC(2026, 10, 27, 9),
        last_due: "2026-11-28",
      }),
      routine({ title: "Take out the bins", rule: "FREQ=WEEKLY;BYDAY=WE", due_date: "2026-12-09" }),
      routine({ title: "Weekly review", rule: "FREQ=WEEKLY;BYDAY=FR", due_date: "2026-12-11" }),
      routine({ title: "Back up the photos", paused: true }),
      routine({ title: "Done for good", lifecycle: "completed" }),
    ]);
    expect(lines("routines-due")).toEqual([
      "Water the plants · Every Saturday · you · late since Sat 5 Dec · last done Fri 27 Nov",
      "Take out the bins · Every Wednesday · you · today",
    ]);
    expect(lines("routines-coming")).toEqual([
      "Weekly review · Every Friday · you · next Fri 11 Dec",
    ]);
    expect(lines("routines-paused")).toEqual(["Back up the photos · Every Saturday · you"]);
    expect(container.querySelector('[data-part="routines-paused"] h2')?.textContent).toBe(
      "Paused (1)",
    );
  });

  test("a paused Refresh runs when it is pressed; a finished one says when it was finished", () => {
    const refresh = (patch: Partial<RoutineRow>) =>
      routine({ title: "Refresh", role: "refresh", paused: true, ...patch });
    const line = (row: RoutineRow) => {
      act(() => {
        root.render(
          <I18n>
            <RoutineItem routine={row} clock={CLOCK} actions={actions} />
          </I18n>,
        );
      });
      return [...container.querySelectorAll('[data-part="routine-part"]')].map(read);
    };
    expect(line(refresh({}))).toEqual(["Runs when you press Refresh", "you"]);
    expect(
      line(refresh({ lifecycle: "completed", completed_at: Date.UTC(2026, 11, 7, 9) })),
    ).toEqual(["Every Saturday", "you", "finished Mon 7 Dec"]);
  });

  test("the round box checks off this time and Skip skips it; neither is offered as a finish", () => {
    show([routine({ title: "Water the plants", due_date: "2026-12-05" })]);
    const box = container.querySelector<HTMLButtonElement>('[data-part="routine-check"]');
    expect(box?.getAttribute("aria-label")).toBe("Done for this time: Water the plants");
    expect(box?.querySelector("svg")).not.toBeNull();
    act(() => {
      box?.click();
    });
    act(() => {
      container.querySelector<HTMLButtonElement>('[data-part="routine-skip"]')?.click();
    });
    expect(done).toEqual(["Water the plants"]);
    expect(skipped).toEqual(["Water the plants"]);
    expect(container.querySelector('input[type="checkbox"]')).toBeNull();
  });
});

describe("[A5.routines.web.places] a routine names where it is filed, and a project shows the routines of the projects in it", () => {
  const writing = areaNode({ id: "pj_writing", title: "Writing", position: "a", color: "3" });
  const essays = projectNode(writing.id, { id: "pj_essays", title: "Essays", position: "a" });
  const letters = projectNode(writing.id, { id: "pj_letters", title: "Letters", position: "b" });
  const nodes = treeOf(writing, essays, letters);

  test("the Routines page names each routine's project and its area's colour, as a task's row does: two of one title at one time tell apart, in the side menu's order", () => {
    const own = routine({
      id: "rt_z",
      title: "Sharpen the pencils",
      parent: writing.id,
      position: "b",
    });
    const inEssays = routine({
      id: "rt_a",
      title: "Sharpen the pencils",
      parent: essays.id,
      position: "a",
    });
    const loose = routine({ title: "Wind the clock", parent: TEST_SPACE });
    const slots = areaSlots(nodes);
    act(() => {
      root.render(
        <I18n>
          <RoutineLists
            routines={[inEssays, loose, own]}
            clock={CLOCK}
            actions={actions}
            placeOf={(r) => routinePlace(nodes, slots, r)}
            nodes={nodes}
          />
        </I18n>,
      );
    });
    const placed = [...container.querySelectorAll('[data-part="routine"]')].map((row) => [
      row.querySelector('[data-part="routine-open"], [data-part="routine"] > div > div')
        ?.textContent,
      row.querySelector('[data-part="routine-place"]')?.textContent,
      row.querySelector('[data-part="routine-place"] .slot-3') !== null,
    ]);
    expect(placed).toEqual([
      ["Sharpen the pencils", "Writing", true],
      ["Sharpen the pencils", "Essays", true],
      ["Wind the clock", undefined, false],
    ]);
  });

  test("a project's routines: its own first, unnamed, then each project's in it in the tree's order, named; none from beside it or finished", () => {
    const own = routine({ title: "Read the drafts", parent: writing.id, position: "b" });
    const ownFirst = routine({ title: "Clear the desk", parent: writing.id, position: "a" });
    const inLetters = routine({ title: "Post the letters", parent: letters.id });
    const inEssays = routine({ title: "Send an essay out", parent: essays.id });
    const finished = routine({ title: "Old habit", parent: essays.id, lifecycle: "completed" });
    const elsewhere = routine({ title: "Wind the clock", parent: TEST_SPACE });
    const shown = projectRoutines(
      nodes,
      [own, inLetters, finished, ownFirst, elsewhere, inEssays],
      writing.id,
    ).map(({ routine: r, place }) => [r.title, place?.text]);
    expect(shown).toEqual([
      ["Clear the desk", undefined],
      ["Read the drafts", undefined],
      ["Send an essay out", "Essays"],
      ["Post the letters", "Letters"],
    ]);
    expect(
      projectRoutines(nodes, [own, inEssays], essays.id).map(({ routine: r }) => r.title),
    ).toEqual(["Send an essay out"]);
  });
});

describe("[A5.routines.web.card] a routine's card: its title and schedule named and corrected in place, its times done, Pause, Finish behind its dialog, and Move to Trash", () => {
  const paused: string[] = [];
  const finished: string[] = [];
  const trashed: string[] = [];
  const changed: string[] = [];
  let answer = true;
  const cardActions: RoutineCardActions &
    Pick<RoutineActions, "done" | "skip" | "pause" | "resume"> = {
    done: (r) => paused.push(`done ${r.title}`),
    skip: (r) => paused.push(`skip ${r.title}`),
    pause: (r) => paused.push(`pause ${r.title}`),
    resume: (r) => paused.push(`resume ${r.title}`),
    finish: (r) => finished.push(r.title),
    toTask: (r) => finished.push(`task ${r.title}`),
    trash: (r) => trashed.push(r.title),
    run: (r) => trashed.push(`run ${r.title}`),
    change: (_r, change) => {
      changed.push(JSON.stringify(change));
      return Promise.resolve(answer);
    },
    text: (_r, part, words) => {
      changed.push(JSON.stringify({ [part]: words }));
      return Promise.resolve();
    },
  };
  const api = { client: UNWRITTEN, unserved: new Unserved() } as unknown as Api;
  const live = new Live({
    api,
    route: { space: "sp_0123456789abcdefghjkmnpqrs" },
    build: "",
    onSpace: () => undefined,
    onSignedOut: () => undefined,
    frames: new FakeFrames(),
  });
  const card = (r: RoutineRow, entries: RoutineEntryView[] | undefined, context = "") => {
    act(() => {
      root.render(
        <I18n>
          <Session.Provider value={{ api, live }}>
            <RoutineCard
              routine={r}
              read={
                entries === undefined
                  ? undefined
                  : {
                      entries,
                      description: context,
                      descriptionFiles: [],
                      notes: [],
                      base: undefined,
                    }
              }
              failed={false}
              clock={CLOCK}
              actions={cardActions}
              onClose={() => undefined}
            />
          </Session.Provider>
        </I18n>,
      );
    });
  };
  const named = (part: string) => field(part)?.getAttribute("aria-label");
  /** Presses an item of the window's menu. */
  const fromMenu = (part: string) => {
    act(() => {
      container.querySelector<HTMLElement>('[data-part="window-menu"]')?.click();
    });
    const item = document.querySelector<HTMLElement>(`[data-part="${part}"]`);
    act(() => {
      item?.click();
    });
    return item;
  };
  const entryLines = () =>
    [...container.querySelectorAll('[data-part="routine-entry"]')].map((li) =>
      [...li.querySelectorAll("span")].map(read).join(" · "),
    );
  const field = (part: string) =>
    container.querySelector<HTMLInputElement>(`[data-part="${part}"]`);
  const type = (input: HTMLInputElement | null, value: string) => {
    if (input === null) throw new Error("no field");
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  };
  const enter = async (input: HTMLInputElement | null) => {
    await act(async () => {
      input?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      await Promise.resolve();
    });
  };

  test("its open time due, its window offers Skip as its row does; one still to come offers none", () => {
    card(routine({ title: "Water the plants", due_date: "2026-12-05" }), []);
    act(() => {
      container.querySelector<HTMLButtonElement>('[data-part="routine-skip"]')?.click();
    });
    expect(paused).toContain("skip Water the plants");
    card(routine({ title: "Water the plants", due_date: "2027-01-10" }), []);
    expect(container.querySelector('[data-part="routine-skip"]')).toBeNull();
  });

  test("the times done, newest first, each on the day it was done and for its own day when another", () => {
    card(routine({ title: "Water the plants", entries: 3 }), [
      {
        due: { date: "2026-12-05" },
        state: "skipped",
        why: "you",
        at: "2026-12-05T10:00:00.000Z",
        by: "user",
      },
      { state: "done", at: "2026-12-02T18:00:00.000Z", by: "user" },
      {
        due: { date: "2026-11-28" },
        state: "done",
        at: "2026-11-27T09:00:00.000Z",
        by: "user",
        note: "The fern too",
      },
    ]);
    expect(entryLines()).toEqual([
      "Sat 5 Dec · skipped",
      "Wed 2 Dec · an extra time",
      "Fri 27 Nov · for Sat 28 Nov · The fern too",
    ]);
    // What the row above says is not said again: the card holds its fields instead.
    expect(container.querySelector('[data-part="routine-card"]')?.textContent).not.toContain("you");
  });

  test("its title and its schedule are corrected in place; words that are no schedule save nothing, and a refusal keeps them", async () => {
    changed.length = 0;
    card(routine({ title: "Water the plants" }), []);
    expect(named("routine-title")).toBe("Title");
    expect(named("routine-schedule")).toBe("Schedule");
    // A routine without a brief offers one, as a task's card does.
    expect(container.querySelector('[data-part="routine-brief"]')?.textContent).toBe("Add a brief");
    expect(field("routine-schedule")?.value).toBe("Every Saturday");
    expect(field("routine-schedule")?.dataset["tip"]).toBe("Schedule: Every Saturday");
    type(field("routine-title"), "Water the ferns");
    await enter(field("routine-title"));
    type(field("routine-schedule"), "now and then");
    expect(container.querySelector('[data-part="routine-schedule-preview"]')?.textContent).toBe(
      "Not a schedule: try every saturday or weekdays at 7",
    );
    await enter(field("routine-schedule"));
    answer = false;
    type(field("routine-schedule"), "every sunday");
    expect(container.querySelector('[data-part="routine-schedule-preview"]')?.textContent).toBe(
      "Every Sunday",
    );
    await enter(field("routine-schedule"));
    answer = true;
    expect(changed).toEqual(['{"title":"Water the ferns"}', '{"rule":"FREQ=WEEKLY;BYDAY=SU"}']);
    expect(field("routine-schedule")?.value).toBe("every sunday");
  });

  test("an untouched field follows a change made elsewhere, and leaving it writes nothing", async () => {
    changed.length = 0;
    const r = routine({ title: "Water the plants" });
    card(r, []);
    // An agent moves it to Mondays and renames it: the fields follow the row.
    card({ ...r, title: "Water the ferns", rule: "FREQ=WEEKLY;BYDAY=MO", version: 2 }, []);
    expect(field("routine-schedule")?.value).toBe("Every Monday");
    expect(field("routine-title")?.value).toBe("Water the ferns");
    for (const part of ["routine-title", "routine-schedule"]) {
      act(() => {
        field(part)?.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
      });
      await enter(field(part));
    }
    expect(changed).toEqual([]);
    // Typed words stay until the row changes them, and only they are written.
    type(field("routine-schedule"), "every tuesday");
    await enter(field("routine-schedule"));
    expect(changed).toEqual(['{"rule":"FREQ=WEEKLY;BYDAY=TU"}']);
    expect(field("routine-schedule")?.value).toBe("every tuesday");
  });

  test("a schedule saved and then undone stays undone: the field shows the earlier one and leaving it writes nothing", async () => {
    changed.length = 0;
    const r = routine({ title: "Water the plants", rule: "FREQ=WEEKLY;BYDAY=MO" });
    card(r, []);
    type(field("routine-schedule"), "every tuesday");
    await enter(field("routine-schedule"));
    expect(changed).toEqual(['{"rule":"FREQ=WEEKLY;BYDAY=TU"}']);
    // The routine has it, then Undo takes it back to Mondays.
    card({ ...r, rule: "FREQ=WEEKLY;BYDAY=TU", version: 2 }, []);
    card({ ...r, rule: "FREQ=WEEKLY;BYDAY=MO", version: 3 }, []);
    expect(field("routine-schedule")?.value).toBe("Every Monday");
    act(() => {
      field("routine-schedule")?.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
    });
    await enter(field("routine-schedule"));
    expect(changed).toEqual(['{"rule":"FREQ=WEEKLY;BYDAY=TU"}']);
  });

  test("Pause, then Finish routine… asks first, and Cancel finishes nothing", () => {
    paused.length = 0;
    finished.length = 0;
    card(routine({ title: "Weekly review", entries: 23 }), []);
    act(() => {
      container.querySelector<HTMLButtonElement>('[data-part="routine-status"]')?.click();
    });
    act(() => {
      [...document.querySelectorAll<HTMLElement>('[data-part="routine-status-choice"]')]
        .find((item) => item.textContent === "Paused")
        ?.click();
    });
    expect(paused).toEqual(["pause Weekly review"]);
    fromMenu("routine-finish");
    const dialog = document.querySelector('[role="alertdialog"]');
    expect(dialog?.textContent).toContain("Finish Weekly review for good?");
    expect(dialog?.textContent).toContain(
      "It stops coming back. Its 23 entries stay with it in Completed.",
    );
    expect(finished).toEqual([]);
    act(() => {
      document.querySelector<HTMLButtonElement>('[data-part="routine-finish-confirm"]')?.click();
    });
    expect(finished).toEqual(["Weekly review"]);
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
  });

  test("a finished routine's card reads its times done and its steps, and offers only Move to Trash", () => {
    trashed.length = 0;
    card(
      routine({ title: "Weekly review", lifecycle: "completed", brief: "Inbox to zero" }),
      [{ due: { date: "2026-12-04" }, state: "done", at: "2026-12-04T15:00:00.000Z", by: "user" }],
      "1. Empty the inbox",
    );
    expect(entryLines()).toEqual(["Fri 4 Dec"]);
    expect(container.querySelector('[data-part="routine-brief"]')?.textContent).toBe(
      "Inbox to zero",
    );
    expect(container.querySelector('[data-part="context"]')?.textContent).toContain(
      "Empty the inbox",
    );
    expect(field("routine-title")).toBeNull();
    expect(promptField(container)).toBeNull();
    expect(container.querySelector('[data-part="pen"]')).toBeNull();
    expect(fromMenu("move-to-trash")).not.toBeNull();
    expect(document.querySelector('[data-part="routine-finish"]')).toBeNull();
    expect(trashed).toEqual(["Weekly review"]);
  });
  test("its facts stand where they were drawn when its times done arrive with the read", () => {
    const water = routine({ title: "Water the plants", entries: 1 });
    const upToActions = () => container.querySelector('[role="group"]')?.outerHTML;
    card(water, undefined);
    const before = upToActions();
    expect(before).toContain("routine-status");
    card(water, [
      { due: { date: "2026-12-05" }, state: "done", at: "2026-12-05T09:00:00.000Z", by: "user" },
    ]);
    expect(container.querySelectorAll('[data-part="routine-entry"]')).toHaveLength(1);
    expect(upToActions()).toEqual(before);
  });

  test("an agent's routine: who does it, Run now, and its words corrected on leaving the field", async () => {
    trashed.length = 0;
    changed.length = 0;
    card(routine({ title: "Read the mail", by: "claude-work", words: "Read the new mail." }), []);
    // An agent not set up on this computer is named so, and stays chosen.
    expect(container.querySelector('[data-part="routine-who"]')?.textContent).toBe(
      "claude-work, not set up on this computer",
    );
    act(() => {
      container.querySelector<HTMLButtonElement>('[data-part="routine-run-now"]')?.click();
    });
    expect(trashed).toEqual(["run Read the mail"]);
    // The words are corrected behind their pen, in the editor the description uses.
    expect(container.querySelector('[data-part="routine-words"]')?.textContent).toContain(
      "Read the new mail.",
    );
    act(() => {
      [...container.querySelectorAll<HTMLButtonElement>("button")]
        .find((b) => (b.getAttribute("aria-label") ?? b.textContent) === "Edit what the agent does")
        ?.click();
    });
    const words = container.querySelector<HTMLTextAreaElement>('[data-part="text-edit"]');
    if (words === null) throw new Error("no words");
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set?.call(
        words,
        "Read the new mail and the calendar.",
      );
      words.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      words.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Enter",
          ctrlKey: true,
          bubbles: true,
          cancelable: true,
        }),
      );
      await Promise.resolve();
    });
    expect(changed).toEqual([JSON.stringify({ words: "Read the new mail and the calendar." })]);
  });

  test("its notes name an agent as a task's thread does: by its instance's label and app mark", () => {
    act(() => {
      live.store.push({
        type: "snapshot",
        space: { id: "sp_0123456789abcdefghjkmnpqrs", name: "Mira", ref_prefix: "M" },
        cursor: { epoch: 1, incarnation: "ai_0123456789abcdefghjkmnpq", seq: 10 },
        tasks: [],
        nodes: nodesOf("sp_0123456789abcdefghjkmnpqrs"),
        instances: [
          { key: "codex-work", app: "Codex", label: "Codex · work", target: "codex-cli" },
        ],
      });
      live.store.flush();
    });
    act(() => {
      root.render(
        <I18n>
          <Session.Provider value={{ api, live }}>
            <RoutineCard
              routine={routine({ title: "Read the mail" })}
              read={{
                entries: [],
                description: "",
                descriptionFiles: [],
                notes: [
                  {
                    kind: "note",
                    ref: "n1",
                    author: "agent:codex-work:se_0123456789abcdefghjkmnpq",
                    at: "2026-11-10T09:00:00Z",
                    text: "Kept the newsletters.",
                    forAgents: false,
                  },
                ],
                base: undefined,
              }}
              failed={false}
              clock={CLOCK}
              actions={cardActions}
              onClose={() => undefined}
            />
          </Session.Provider>
        </I18n>,
      );
    });
    const note = container.querySelector<HTMLElement>('[data-entry="note"]');
    expect(note?.querySelector("[data-mark]")?.getAttribute("data-mark")).toBe("openai");
    expect(note?.querySelector("[dir='auto']")?.textContent).toBe("Codex · work");
  });

  test("a routine you do has neither Run now nor an agent's words", () => {
    card(routine({ title: "Water the plants" }), []);
    expect(container.querySelector('[data-part="routine-run-now"]')).toBeNull();
    expect(container.querySelector('[data-part="routine-words"]')).toBeNull();
  });
});

/** A card's actions that do nothing: the test reads only what it shows. */
const cardless: RoutineCardActions & Pick<RoutineActions, "done" | "skip" | "pause" | "resume"> = {
  done: () => undefined,
  skip: () => undefined,
  pause: () => undefined,
  resume: () => undefined,
  finish: () => undefined,
  toTask: () => undefined,
  trash: () => undefined,
  run: () => undefined,
  change: () => Promise.resolve(true),
  text: () => Promise.resolve(),
};

describe("[A5.routines.web.card] an open routine's card whose read failed", () => {
  test("says so, and reads again when the feed is back: its steps then show", async () => {
    const space = { id: "sp_0123456789abcdefghjkmnpqrs", name: "Mira", ref_prefix: "M" };
    let answer: () => Promise<unknown> = () => Promise.reject(new Error("offline"));
    const api = {
      client: { task: { get: () => answer() } },
      unserved: new Unserved(),
    } as unknown as Api;
    const live = new Live({
      api,
      route: { space: space.id },
      build: "",
      onSpace: () => undefined,
      onSignedOut: () => undefined,
      frames: new FakeFrames(),
    });
    const r = routine({ title: "Weekly review" });
    await act(async () => {
      root.render(
        <I18n>
          <Session.Provider value={{ api, live }}>
            <ReadRoutine routine={r} actions={cardless} onClose={() => undefined} />
          </Session.Provider>
        </I18n>,
      );
      await Promise.resolve();
    });
    const said = () => container.querySelector('[data-part="routine-read-failed"]')?.textContent;
    expect(said()).toContain("could not be read");
    answer = () =>
      Promise.resolve({
        view: "routine",
        as_of: "1.10.01234567",
        say: "",
        routine: { description: "1. Empty the inbox" },
        history: [],
        sections: { notes: [], instructions: [] },
      });
    // The feed is back: a fresh snapshot.
    await act(async () => {
      live.store.push({
        type: "snapshot",
        space,
        cursor: { epoch: 1, incarnation: "ai_0123456789abcdefghjkmnpq", seq: 10 },
        tasks: [],
        nodes: nodesOf(space.id),
        instances: [],
      });
      live.store.flush();
      await Promise.resolve();
    });
    expect(said()).toBeUndefined();
    expect(container.querySelector('[data-part="context"]')?.textContent).toContain(
      "Empty the inbox",
    );
  });
});

const SPACE = "sp_0123456789abcdefghjkmnpqrs";
const draftName = `new.routine.${SPACE}`;
/** The toasts said while a test runs, each with its action's run and what takes it away. */
const toasts: { text: string; run?: () => void; until?: AbortSignal }[] = [];

/** The new routine's frame over an empty space, as its window holds it. */
function frame(
  onMake: (made: RoutineMade) => Promise<boolean>,
  instances: readonly Instance[] = [],
  key = "frame",
) {
  const api = { client: UNWRITTEN, unserved: new Unserved() } as unknown as Api;
  const live = new Live({
    api,
    route: { space: SPACE },
    build: "",
    onSpace: () => undefined,
    onSignedOut: () => undefined,
    frames: new FakeFrames(),
  });
  act(() => {
    root.render(
      <I18n>
        <Session.Provider value={{ api, live }}>
          <ToastContext.Provider
            value={(text, action, how) => {
              toasts.push({
                text,
                ...(action === undefined ? {} : { run: action.run }),
                ...(how?.until === undefined ? {} : { until: how.until }),
              });
            }}
          >
            <NewRoutineFrame
              key={key}
              space={SPACE}
              clock={CLOCK}
              instances={instances}
              onClose={() => undefined}
              onMake={onMake}
            />
          </ToastContext.Provider>
        </Session.Provider>
      </I18n>,
    );
  });
}

/** Types `value` into a field as a person would. */
function set(part: string, value: string) {
  const element = container.querySelector<HTMLInputElement | HTMLTextAreaElement>(
    `[data-part="${part}"]`,
  );
  if (element === null) throw new Error(`no ${part}`);
  act(() => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), "value")?.set?.call(
      element,
      value,
    );
    element.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

const newField = (part: string) =>
  container.querySelector<HTMLInputElement | HTMLTextAreaElement>(
    `[data-part="new-routine-${part}"]`,
  );
const addButton = () => container.querySelector<HTMLButtonElement>('[data-part="new-routine-add"]');
const pressAdd = () =>
  act(async () => {
    addButton()?.click();
    await Promise.resolve();
  });

describe("[A5.routines.web.new] the new routine's window reads its schedule as the person types, keeps what was typed for the tab, and makes the routine", () => {
  beforeEach(() => {
    toasts.length = 0;
    tabKept.keep(draftName, undefined);
  });

  test("each field is named once, Add goes to the field still empty, the words read as a schedule or say they are none, and Add sends the routine", async () => {
    const made: RoutineMade[] = [];
    frame((m) => {
      made.push(m);
      return Promise.resolve(true);
    });
    const names = ["title", "brief", "schedule", "description"].map((part) =>
      newField(part)?.getAttribute("aria-label"),
    );
    expect(names).toEqual(["Title", "Brief", "Schedule", "Description"]);
    // Without an agent that runs here, the routine is the person's: no choice of who does it.
    expect(newField("who")).toBeNull();
    expect(addButton()?.getAttribute("aria-disabled")).toBe("true");
    set("new-routine-title", "Water the plants");
    await pressAdd();
    expect(document.activeElement).toBe(newField("schedule"));
    set("new-routine-schedule", "now and then");
    expect(newField("preview")?.textContent).toBe(
      "Not a schedule: try every saturday or weekdays at 7",
    );
    expect(newField("schedule")?.getAttribute("aria-invalid")).toBe("true");
    set("new-routine-schedule", "every saturday");
    expect(newField("preview")?.textContent).toBe("Every Saturday");
    set("new-routine-brief", "The ferns first");
    await pressAdd();
    expect(made).toEqual([
      {
        routine: { title: "Water the plants", brief: "The ferns first" },
        rule: "FREQ=WEEKLY;BYDAY=SA",
      },
    ]);
    // Made, its words are let go: the next new routine starts empty.
    expect(tabKept.read(draftName)).toBeUndefined();
  });

  test("Add pressed twice while the first is on its way makes one routine, and a refusal keeps the words", async () => {
    const made: string[] = [];
    let settle: (saved: boolean) => void = () => undefined;
    frame(({ routine: r }) => {
      made.push(r.title);
      return new Promise<boolean>((resolve) => {
        settle = resolve;
      });
    });
    set("new-routine-title", "Water the plants");
    set("new-routine-schedule", "every saturday");
    await pressAdd();
    await pressAdd();
    expect(made).toEqual(["Water the plants"]);
    await act(async () => {
      settle(false);
      await Promise.resolve();
    });
    expect(newField("title")?.value).toBe("Water the plants");
    expect(newField("schedule")?.value).toBe("every saturday");
    expect(tabKept.read(draftName)).toBeDefined();
  });

  test("what is typed outlives the window, Discard lets it go, and its Undo brings it back into the window open then, until new words would be replaced", () => {
    frame(() => Promise.resolve(true), [], "first");
    set("new-routine-title", "Water the plants");
    set("new-routine-schedule", "every saturday");
    // Closed and opened again, as Escape, a click beside it or a reload would.
    frame(() => Promise.resolve(true), [], "again");
    expect(newField("title")?.value).toBe("Water the plants");
    expect(newField("schedule")?.value).toBe("every saturday");
    const discard = () => {
      act(() => {
        container.querySelector<HTMLButtonElement>('[data-part="new-routine-discard"]')?.click();
      });
    };
    const undo = () => {
      act(() => {
        toasts.at(-1)?.run?.();
      });
    };
    // Undo with the window still open.
    discard();
    expect(newField("title")?.value).toBe("");
    expect(tabKept.read(draftName)).toBeUndefined();
    expect(container.querySelector('[data-part="new-routine-discard"]')).toBeNull();
    undo();
    expect(newField("title")?.value).toBe("Water the plants");
    expect(newField("schedule")?.value).toBe("every saturday");
    // Undo after the window was closed and opened again: the open one shows the words, and keeps
    // them as the person goes on typing.
    discard();
    frame(() => Promise.resolve(true), [], "third");
    expect(newField("title")?.value).toBe("");
    undo();
    expect(newField("title")?.value).toBe("Water the plants");
    expect(newField("schedule")?.value).toBe("every saturday");
    set("new-routine-brief", "The ferns first");
    expect(tabKept.json(draftName)).toMatchObject({
      title: "Water the plants",
      schedule: "every saturday",
      brief: "The ferns first",
    });
    // Undo with no window open: the next one opens with the words.
    discard();
    act(() => {
      root.render(<div />);
    });
    undo();
    frame(() => Promise.resolve(true), [], "fourth");
    expect(newField("title")?.value).toBe("Water the plants");
    // New words typed after a Discard take its Undo away, which would replace them.
    discard();
    expect(toasts.at(-1)?.until?.aborted).toBe(false);
    set("new-routine-title", "Feed the cat");
    expect(toasts.at(-1)?.until?.aborted).toBe(true);
    expect(newField("title")?.value).toBe("Feed the cat");
  });
});

describe("[A5.routines.web.agent-line] an agent's routine's line: who does it and what its time waits on", () => {
  const daily = (patch: Partial<RoutineRow>) =>
    routine({
      rule: "FREQ=DAILY;BYHOUR=7;BYMINUTE=0",
      by: "claude-work",
      due_date: "2026-12-09",
      due_at: Date.UTC(2026, 11, 9, 6, 0),
      ...patch,
    });
  const said = () =>
    [...container.querySelectorAll('[data-part="routine-run"]')].map((p) => p.textContent);
  test("a start that failed says when it is tried again; one that asked or ended without its done says so; one that works says so", () => {
    show([
      daily({
        title: "Read the mail",
        run_state: "failed",
        run_reason: "spawn_failed",
        run_ended: Date.UTC(2026, 11, 9, 6, 0),
      }),
    ]);
    expect(lines("routines-due")[0]).toContain("claude-work, not set up on this computer");
    expect(said()).toEqual(["could not start 07:00 · tries again 07:15"]);
    show([daily({ run_state: "failed", run_reason: "needs_input", asks: true })]);
    expect(said()).toEqual(["asks you something"]);
    // Answered by the person's note: the writer's rule says no question waits, and the time is one
    // whose run ended without its done.
    show([daily({ run_state: "failed", run_reason: "needs_input" })]);
    expect(said()).toEqual(["ended without finishing"]);
    show([daily({ run_state: "succeeded" })]);
    expect(said()).toEqual(["ended without finishing"]);
    // A time whose run ended without its done, or could not start, offers Run again beside Skip.
    skipped.length = 0;
    act(() => {
      container.querySelector<HTMLButtonElement>('[data-part="routine-run-again"]')?.click();
    });
    expect(skipped).toEqual([expect.stringMatching(/^run /)]);
    show([daily({ run_state: "running" })]);
    expect(said()).toEqual(["working now"]);
    expect(container.querySelector('[data-part="routine-run-again"]')).toBeNull();
    show([daily({})]);
    expect(said()).toEqual([]);
  });

  test("an extra run, or a paused routine's, that could not start is not tried again: it says how it ended, until settled", () => {
    const failed = { run_state: "failed", run_reason: "spawn_failed", run_ended: CLOCK.now };
    show([daily({ ...failed, run_extra: true })]);
    expect(said()).toEqual(["ended without finishing"]);
    show([daily({ ...failed, paused: true, run_extra: true })]);
    expect(said()).toEqual(["ended without finishing"]);
    show([daily({ run_state: "running", paused: true, run_extra: true })]);
    expect(said()).toEqual(["working now"]);
  });
});

describe("[A5.routines.web.choice] an agent's routine chooses its model and access in the prompt bar's picker, in the new routine's window and its own", () => {
  const CODEX = {
    key: "codex-work",
    app: "Codex",
    label: "Codex · work",
    target: "codex-cli",
    runs: true as const,
    models: [
      { id: "model-small", name: "Small", efforts: ["low", "high"] },
      { id: "model-large", name: "Large" },
    ],
  };
  const settle = () =>
    act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  const click = (target: Element | null | undefined) => {
    act(() => {
      target?.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerId: 1 }));
      target?.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerId: 1 }));
      target?.dispatchEvent(
        new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 }),
      );
    });
  };
  /** A pick of a model in the agent chip's menu, by its ID. */
  const pickModel = async (id: string) => {
    click(container.querySelector('[data-part="agent"]'));
    await settle();
    click(document.querySelector(`[data-part="agent-models"] [role="option"][data-key="${id}"]`));
    await settle();
  };
  const chipSays = () =>
    container.querySelector('[data-part="agent"]')?.getAttribute("aria-label") ?? undefined;

  test("the window's chip names the routine's model; a pick is saved with its agent, and a model gone since is said under the chips", async () => {
    const changed: unknown[] = [];
    const api = { client: UNWRITTEN, unserved: new Unserved() } as unknown as Api;
    const live = new Live({
      api,
      route: { space: "sp_0123456789abcdefghjkmnpqrs" },
      build: "",
      onSpace: () => undefined,
      onSignedOut: () => undefined,
      frames: new FakeFrames(),
    });
    act(() => {
      live.store.push({
        type: "snapshot",
        space: { id: "sp_0123456789abcdefghjkmnpqrs", name: "Mira", ref_prefix: "M" },
        cursor: { epoch: 1, incarnation: "ai_0123456789abcdefghjkmnpq", seq: 10 },
        tasks: [],
        nodes: nodesOf("sp_0123456789abcdefghjkmnpqrs"),
        instances: [CODEX],
      });
      live.store.flush();
    });
    const cardActions = {
      ...actions,
      finish: () => undefined,
      toTask: () => undefined,
      trash: () => undefined,
      run: () => undefined,
      change: (_r: RoutineRow, change: unknown) => {
        changed.push(change);
        return Promise.resolve(true);
      },
      text: () => Promise.resolve(),
    };
    const show = (r: RoutineRow) => {
      act(() => {
        root.render(
          <I18n>
            <Session.Provider value={{ api, live }}>
              <RoutineCard
                routine={r}
                read={undefined}
                failed={false}
                clock={CLOCK}
                actions={cardActions}
                onClose={() => undefined}
              />
            </Session.Provider>
          </I18n>,
        );
      });
    };
    const mail = { title: "Read the mail", by: "codex-work", words: "Read the new mail." };
    show(routine({ ...mail, choice: { model: "model-small", effort: "low" } }));
    expect(chipSays()).toBe("Agent: work · Small, Low");
    expect(container.querySelector('[data-part="routine-model-gone"]')).toBeNull();
    await pickModel("model-large");
    expect(changed).toEqual([{ agent: "codex-work", choice: { model: "model-large" } }]);
    // Until the routine has it, the chip shows the pick.
    expect(chipSays()).toBe("Agent: work · Large");

    show(routine({ ...mail, choice: { model: "model-old", permission: "read-only" } }));
    expect(chipSays()).toBe("Agent: Codex · work, Read only");
    expect(container.querySelector('[data-part="routine-model-gone"]')?.textContent).toBe(
      "Codex · work no longer offers model-old: its runs use the default model until you choose another.",
    );
  });

  test("An agent opens its words, named once, with the picker beside who does it, and Add sends the agent with its choice", async () => {
    tabKept.keep(draftName, undefined);
    const made: RoutineMade[] = [];
    frame(
      (m) => {
        made.push(m);
        return Promise.resolve(true);
      },
      [CODEX],
    );
    set("new-routine-title", "Read the mail");
    set("new-routine-schedule", "weekdays at 8");
    expect(container.querySelector('[data-part="agent"]')).toBeNull();
    expect(newField("words")).toBeNull();
    act(() => {
      container.querySelector<HTMLButtonElement>('[data-part="new-routine-who"]')?.click();
    });
    act(() => {
      [...document.querySelectorAll<HTMLElement>('[data-part="new-routine-who-choice"]')]
        .find((item) => item.textContent === "An agent")
        ?.click();
    });
    // Until it chooses, the agent's runs take the app's default model and full access.
    expect(chipSays()).toBe("Agent: Codex · work");
    expect([...(newField("words")?.labels ?? [])].map((l) => l.textContent)).toEqual([
      "What the agent does each time",
    ]);
    expect(newField("words")?.getAttribute("aria-label")).toBeNull();
    // Without its words an agent has nothing to do: Add goes to them.
    await pressAdd();
    expect(document.activeElement).toBe(newField("words"));
    set("new-routine-words", "Read my new mail and add a task for what needs me.");
    await pickModel("model-small");
    await pressAdd();
    expect(made).toEqual([
      {
        routine: { title: "Read the mail" },
        rule: "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR;BYHOUR=8;BYMINUTE=0",
        agent: {
          key: "codex-work",
          words: "Read my new mail and add a task for what needs me.",
          choice: { model: "model-small" },
        },
      },
    ]);
  });

  test("a kept routine whose agent is gone waits for another or You, and Add sends the choice as kept", async () => {
    const made: unknown[] = [];
    const open = (key: string, instances: readonly (typeof CODEX)[]) => {
      frame(
        ({ agent }) => {
          made.push(agent);
          return Promise.resolve(true);
        },
        instances,
        key,
      );
    };
    const kept = (agent: string) => {
      tabKept.keep(
        draftName,
        JSON.stringify({
          title: "Read the mail",
          schedule: "weekdays at 8",
          agent,
          words: "Read my new mail.",
          choice: { model: "model-small", options: { fast: true } },
        }),
      );
    };

    kept("codex-old");
    open("gone", [CODEX]);
    expect(newField("missing")?.textContent).toBe(
      "The agent chosen is not set up on this computer: choose another, or You.",
    );
    expect(newField("words")?.value).toBe("Read my new mail.");
    expect(addButton()?.getAttribute("aria-disabled")).toBe("true");
    await pickModel("model-large");
    expect(newField("missing")).toBeNull();
    await pressAdd();
    expect(made).toEqual([
      { key: "codex-work", words: "Read my new mail.", choice: { model: "model-large" } },
    ]);

    // Its models not known yet, the agent's chip shows no Fast, and Add still sends it.
    made.length = 0;
    kept("codex-work");
    open("unknown", [{ ...CODEX, models: undefined } as unknown as typeof CODEX]);
    await pressAdd();
    expect(made).toEqual([
      {
        key: "codex-work",
        words: "Read my new mail.",
        choice: { model: "model-small", options: { fast: true } },
      },
    ]);
  });
});
