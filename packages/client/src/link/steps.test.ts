// A task's steps as its card on the phone shows them, and when the card reads them again.
import { describe, expect, test } from "vitest";
import type { TaskRow } from "../store/rows.ts";
import type { Entry } from "./outbox.ts";
import { cardSteps, stepsKey } from "./steps.ts";

const step = (n: number): TaskRow =>
  ({
    id: `t_${String(n)}`,
    ref: `M-${String(n)}`,
    title: `Step ${String(n)}`,
    lifecycle: "active",
    above: "t_0",
    parent: "t_0",
    position: String(n).padStart(3, "0"),
    version: 1,
  }) as unknown as TaskRow;

const listed = (n: number, more: number) => ({
  steps: Array.from({ length: n }, (_, i) => ({
    ref: `M-${String(i + 1)}`,
    title: `Step ${String(i + 1)}`,
    lifecycle: "active",
  })),
  more,
});

describe("[S5.phone.card-steps] a card shows each step once, and says only what it does not show", () => {
  test("eleven open steps, ten listed by the read: all eleven show and nothing more is said", () => {
    const rows = Array.from({ length: 11 }, (_, i) => step(i + 1));
    const shown = cardSteps("t_0", rows, new Set(), [], listed(10, 1));
    expect(shown.open).toHaveLength(11);
    expect(shown.more).toBe(0);
  });

  test("steps the read did not list and the card does not show are counted", () => {
    const shown = cardSteps("t_0", [step(1), step(2)], new Set(), [], listed(10, 5));
    expect(shown.more).toBe(5);
  });

  test("a finished step shows once, quiet; one open now is not finished, whatever the read said", () => {
    const read = {
      steps: [
        { ref: "M-1", title: "Step 1", lifecycle: "completed" },
        { ref: "M-2", title: "Step 2", lifecycle: "archived" },
      ],
      more: 0,
    };
    const shown = cardSteps("t_0", [step(1)], new Set(), [], read);
    expect(shown.open.map((r) => r.ref)).toEqual(["M-1"]);
    expect(shown.finished).toEqual([{ ref: "M-2", title: "Step 2", dropped: true }]);
  });

  test("a step the computer added and the feed does not show yet stands with its task's open steps", () => {
    const landing = [
      { request: "r1-0000000000000000", task: "t_0", title: "Buy the soil" },
      { request: "r2-0000000000000000", task: "t_9", title: "Another task's step" },
    ];
    expect(cardSteps("t_0", [], new Set(), landing, undefined).landing).toEqual([landing[0]]);
  });

  test("the card reads its steps again when a check-off leaves what waits, also when its step was already hidden", () => {
    const finish = {
      kind: "finish",
      task: "t_1",
      title: "Step 1",
      base: "1.4.abcdefgh",
      request: "r1-0000000000000000",
      at: 1,
      tried: true,
    } as Entry;
    const waitingTwo = [finish, { ...finish, task: "t_2", request: "r2-0000000000000000" }];
    const before = stepsKey("t_0", [], waitingTwo, true);
    // The first lands: its step left the open ones long ago, but what waits changed.
    const after = stepsKey("t_0", [], waitingTwo.slice(1), true);
    expect(after).not.toBe(before);
    expect(stepsKey("t_0", [], [], true)).not.toBe(after);
    // An open step leaving changes it too.
    expect(stepsKey("t_0", [step(1)], [], true)).not.toBe(stepsKey("t_0", [], [], true));
  });
});
