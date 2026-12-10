import { describe, expect, test } from "vitest";
import { Latest } from "./latest.ts";
import type { Instance } from "@ttasks/contracts/runs";
import {
  afterRun,
  agentFor,
  busyByTask,
  chosenRun,
  offeredModels,
  picked,
  replyChoice,
  runAgent,
  runAsked,
  runFor,
  sameLast,
  startsRun,
  tileClick,
  tileState,
} from "./row/launch.ts";
import type { TaskRow } from "@ttasks/client/store";

describe("[A5.3.6.web.tile] the launch tile's states and clicks", () => {
  test("the tile shows what busies its agent app with the task here, as the service says, else Ready", () => {
    const busy = busyByTask(
      [
        { task: "t1", instance: "cx", state: "running" },
        { task: "t1", instance: "cc", state: "opening" },
        { task: "t2", instance: "cx", state: "opening" },
      ],
      new Map(),
    );
    expect(tileState(busy.get("t1"), "cx")).toBe("running");
    expect(tileState(busy.get("t1"), "cc")).toBe("opening");
    expect(tileState(busy.get("t2"), "cx")).toBe("opening");
    expect(tileState(busy.get("t2"), "cc")).toBe("ready");
    expect(tileState(busy.get("t3"), "cx")).toBe("ready");
  });

  test("a task whose apps are busy as before keeps its object, so its row does not render again", () => {
    const before = busyByTask(
      [
        { task: "t1", instance: "cx", state: "running" },
        { task: "t2", instance: "cx", state: "opening" },
      ],
      new Map(),
    );
    const after = busyByTask(
      [
        { task: "t1", instance: "cx", state: "running" },
        { task: "t2", instance: "cx", state: "running" },
      ],
      before,
    );
    expect(after.get("t1")).toBe(before.get("t1"));
    expect(after.get("t2")).toEqual({ cx: "running" });
    expect(busyByTask([], after).size).toBe(0);
  });

  test("Ready opens; Running expands to the thread and the strip, where another opens", () => {
    expect(tileClick("ready")).toBe("open");
    expect(tileClick("opening")).toBe("none");
    expect(tileClick("running")).toBe("expand");
    // The states the place and the area decide.
    expect(tileClick("unavailable")).toBe("expand");
    expect(tileClick("copy_only")).toBe("copy");
    expect(tileClick("elsewhere")).toBe("none");
    expect(tileClick("none")).toBe("none");
  });
});

describe("[A5.3.6.web.tile] the agent a task's Open uses by default", () => {
  test("the task's last choice, else the space's, else the first; an instance that is gone counts as none", () => {
    const list: Instance[] = [
      { key: "codex", app: "Codex", label: "Codex", target: "codex-cli", route: "terminal" },
      { key: "t3-codex", app: "T3 Code", label: "T3 Code", target: "t3", route: "t3-mcp" },
    ];
    const task = (last?: TaskRow["last"]): TaskRow =>
      ({
        id: "t1",
        ref: "M-1",
        title: "Fixture",
        ...(last === undefined ? {} : { last }),
      }) as TaskRow;
    const space = { open: "t3-codex" } as const;
    expect(agentFor(list, "open", task(), space)?.key).toBe("t3-codex");
    expect(agentFor(list, "open", task({ open: "codex" }), space)?.key).toBe("codex");
    expect(agentFor(list, "open", task({ open: "claude-old" }), {})?.key).toBe("codex");
  });
});

describe("[A5.3.6.web.run-options] what Run remembers of the options and access", () => {
  const claude: Instance = {
    key: "claude",
    app: "Claude Code",
    label: "Claude Code",
    target: "claude-cli",
    runs: true,
    models: [
      { id: "model-large", name: "Large", options: { fast: false, ultracode: false } },
      { id: "model-small", name: "Small", options: { ultracode: false } },
    ],
  };
  const last = {
    run: "claude",
    model: "model-large",
    options: { fast: true, ultracode: true },
    permission: "read-only",
  } as const;

  test("the task's last run's options and access come back while its model offers them", () => {
    expect(runFor([claude], { last }, {}, [])).toEqual({
      instance: claude,
      model: "model-large",
      options: { fast: true, ultracode: true },
      permission: "read-only",
    });
    // A model that no longer offers fast drops it without a word; the access always stays.
    const fewer = {
      ...claude,
      models: [{ id: "model-large", name: "Large", options: { ultracode: false } }],
    };
    expect(runFor([fewer], { last }, {}, [])).toEqual({
      instance: fewer,
      model: "model-large",
      options: { ultracode: true },
      permission: "read-only",
    });
    // A model that is gone goes with its options, and the run keeps its access.
    expect(runFor([{ ...claude, models: [] }], { last }, {}, [])).toEqual({
      instance: { ...claude, models: [] },
      permission: "read-only",
    });
  });

  test("another model picked in Run's menu keeps the access, and the options that model offers", () => {
    const choice = runFor([claude], { last }, {}, []);
    if (choice === undefined) throw new Error("no choice");
    expect(picked(choice, claude, "model-small")).toEqual({
      instance: claude,
      model: "model-small",
      options: { ultracode: true },
      permission: "read-only",
    });
    expect(afterRun({ open: "codex" }, picked(choice, claude, "model-small"))).toEqual({
      open: "codex",
      run: "claude",
      model: "model-small",
      options: { ultracode: true },
      permission: "read-only",
    });
    // A model the list knows that offers no options keeps none of the earlier switches.
    const bare = { ...claude, models: [{ id: "model-bare", name: "Bare" }] };
    expect(picked(choice, bare, "model-bare")).toEqual({
      instance: bare,
      model: "model-bare",
      permission: "read-only",
    });
    // The app's default model, and an app without a model list, offer none: none is sent.
    expect(picked(choice, claude)).toEqual({ instance: claude, permission: "read-only" });
    const codex: Instance = {
      key: "codex",
      app: "Codex",
      label: "Codex",
      target: "codex-cli",
      runs: true,
    };
    expect(picked(choice, codex, "model-large")).toEqual({
      instance: codex,
      model: "model-large",
      permission: "read-only",
    });
  });

  test("the chip's choice is Run's until a run takes it, and its access stays when its agent is gone", () => {
    const kept = { run: "claude", model: "model-small", permission: "auto-edit" } as const;
    expect(chosenRun([claude], kept, { last }, {}, [])).toEqual({
      instance: claude,
      model: "model-small",
      permission: "auto-edit",
    });
    const codex: Instance = {
      key: "codex",
      app: "Codex",
      label: "Codex",
      target: "codex-cli",
      runs: true,
    };
    expect(chosenRun([codex], kept, { last }, {}, [])).toEqual({
      instance: codex,
      permission: "auto-edit",
    });
    expect(chosenRun([claude], undefined, { last }, {}, [])).toEqual(
      runFor([claude], { last }, {}, []),
    );
  });

  test("a task keeps its access when its last instance is gone, and has the space's when it never ran", () => {
    const codex: Instance = {
      key: "codex",
      app: "Codex",
      label: "Codex",
      target: "codex-cli",
      runs: true,
    };
    expect(runFor([codex], { last }, {}, [])).toEqual({ instance: codex, permission: "read-only" });
    expect(runFor([codex], {}, { run: "claude", permission: "auto-edit" }, [])).toEqual({
      instance: codex,
      permission: "auto-edit",
    });
  });

  test("a reply runs as the run whose question it answers, with the narrower of its access and the chip's", () => {
    const asking = {
      model: "model-large",
      effort: "low",
      options: { fast: false, ultracode: true },
      permission: "auto-edit",
    } as const;
    expect(runAgent(replyChoice(claude, asking))).toEqual({
      instance: "claude",
      ...asking,
    });
    expect(replyChoice(claude, asking, "read-only").permission).toBe("read-only");
    expect(replyChoice(claude, asking, "full-access").permission).toBe("auto-edit");
  });

  test("a choice changed only in its access or one option is another choice, and a queued run is what the choice may follow", () => {
    expect(sameLast(last, { ...last, options: { fast: true, ultracode: true } })).toBe(true);
    expect(sameLast(last, { ...last, permission: "full-access" })).toBe(false);
    expect(sameLast(last, { ...last, options: { fast: true } })).toBe(false);
    expect(startsRun({ type: "run", created: true })).toBe(true);
    expect(startsRun({ type: "run", created: false })).toBe(false);
  });

  test("Run on the default access asks the same before and after the service recorded its run", () => {
    const codex: Instance = {
      key: "codex",
      app: "Codex",
      label: "Codex",
      target: "codex-cli",
      runs: true,
    };
    const before = runFor([codex], {}, {}, []);
    const after = runFor([codex], { last: { run: "codex", permission: "full-access" } }, {}, []);
    if (before === undefined || after === undefined) throw new Error("no choice");
    expect(runAsked(after, "Only the guest network")).toBe(
      runAsked(before, "Only the guest network"),
    );
    expect(runAsked({ ...after, permission: "read-only" }, "Only the guest network")).not.toBe(
      runAsked(before, "Only the guest network"),
    );
  });
});

describe("[A5.3.9.web.refetch] a late answer never replaces a newer one", () => {
  test("only the newest read of a key may apply, whatever order the answers come in", () => {
    const reads = new Latest();
    const first = reads.begin("ts_a");
    const other = reads.begin("ts_b");
    const second = reads.begin("ts_a");
    // The second read answers first and applies; the first answers late and does not.
    expect(second()).toBe(true);
    expect(first()).toBe(false);
    // Each key keeps its own generations.
    expect(other()).toBe(true);
  });
});

describe("[M6.page.hidden-models] a model switched off in Settings", () => {
  const claude: Instance = {
    key: "claude",
    app: "Claude Code",
    label: "Claude Code",
    target: "claude-cli",
    runs: true,
    models: [
      { id: "model-large", name: "Large" },
      { id: "model-small", name: "Small" },
    ],
  };
  const hidden = ["claude/model-large"];
  const ran = { run: "claude", model: "model-large", permission: "read-only" } as const;

  test("is offered only where it is the choice already, on this account alone", () => {
    expect(offeredModels(claude, hidden, undefined).map((m) => m.id)).toEqual(["model-small"]);
    expect(offeredModels(claude, hidden, "model-large").map((m) => m.id)).toEqual([
      "model-large",
      "model-small",
    ]);
    expect(offeredModels({ ...claude, key: "claude-work" }, hidden, undefined)).toHaveLength(2);
  });

  test("passes to a run from the task's own run or choice, never from the space's last run", () => {
    // A task that never ran starts on the app's default, with the space's access.
    expect(runFor([claude], {}, ran, hidden)).toEqual({
      instance: claude,
      permission: "read-only",
    });
    expect(chosenRun([claude], undefined, {}, ran, hidden)).toEqual({
      instance: claude,
      permission: "read-only",
    });
    // The task's own run, or the choice kept on its chip, keeps it.
    expect(runFor([claude], { last: ran }, {}, hidden)).toMatchObject({ model: "model-large" });
    expect(chosenRun([claude], ran, {}, {}, hidden)).toMatchObject({ model: "model-large" });
  });
});
