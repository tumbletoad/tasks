// A run as a task's card on the phone says it: its one line, and what its agent said; and the
// task's steps as the card reads them.
import { describe, expect, test } from "vitest";
import { runGoes, runLine, runsOf, stepsRead, type PhoneRun } from "./card.ts";

const run = (state: string, more: Partial<PhoneRun> = {}): PhoneRun => ({
  id: "ru_1",
  state,
  reason: null,
  queued_at: 1,
  answer: null,
  answer_final: false,
  answer_cut: false,
  ...more,
});

describe("[S5.phone.run-line] a card says how a run stands and shows what its agent said", () => {
  test("waiting, working, stopping, done with its answer, needing the person with its question, failed and stopped", () => {
    expect(runLine(run("queued"))).toEqual({ tone: "waiting" });
    expect(runLine(run("running", { answer: "Still looking." }))).toEqual({
      tone: "working",
      said: { kind: "last", text: "Still looking.", cut: false },
    });
    expect(runLine(run("cancelling", { answer: "Half way." }))).toEqual({ tone: "stopping" });
    expect(runLine(run("succeeded", { answer: "Found it.", answer_final: true }))).toEqual({
      tone: "done",
      said: { kind: "answer", text: "Found it.", cut: false },
    });
    expect(
      runLine(run("failed", { reason: "needs_input", answer: "Which export?", answer_cut: true })),
    ).toEqual({ tone: "needs_you", said: { kind: "question", text: "Which export?", cut: true } });
    expect(runLine(run("failed", { reason: "spawn_failed" }))).toEqual({ tone: "failed" });
    expect(runLine(run("cancelled"))).toEqual({ tone: "stopped" });
    expect(runLine(run("something new"))).toEqual({ tone: "unknown" });
  });

  test("a run that waits, works or is stopping goes on; one that ended does not", () => {
    const goes = (state: string, reason: string | null = null) =>
      runGoes(runLine(run(state, { reason })).tone);
    expect(["queued", "starting", "running", "cancelling"].map((s) => goes(s))).toEqual([
      true,
      true,
      true,
      true,
    ]);
    expect([goes("succeeded"), goes("cancelled"), goes("failed", "needs_input")]).toEqual([
      false,
      false,
      false,
    ]);
  });

  test("the runs a phone reads come newest first", () => {
    const read = runsOf({
      result: {
        runs: [
          { id: "ru_old", state: "succeeded", queued_at: 1 },
          { id: "ru_new", state: "running", queued_at: 2 },
        ],
      },
    });
    expect(read?.value.map((r) => r.id)).toEqual(["ru_new", "ru_old"]);
  });
});

describe("[S5.phone.steps-read] a card reads its task's steps from the task's digest", () => {
  test("each step with its state, open first, and how many the read did not list; another view names none", () => {
    expect(
      stepsRead({
        result: {
          view: "digest",
          task: {
            subtasks: [
              { ref: "M-2", title: "Book the train", lifecycle: "active" },
              { ref: "M-3", title: "Renew the passport", lifecycle: "completed" },
            ],
            subtasks_more: 4,
          },
        },
      })?.value,
    ).toEqual({
      steps: [
        { ref: "M-2", title: "Book the train", lifecycle: "active" },
        { ref: "M-3", title: "Renew the passport", lifecycle: "completed" },
      ],
      more: 4,
    });
    expect(stepsRead({ result: { view: "digest", task: {} } })?.value).toEqual({
      steps: [],
      more: 0,
    });
    expect(stepsRead({ result: { view: "sections", task: {} } })).toBeUndefined();
  });
});
