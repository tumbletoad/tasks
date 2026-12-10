// The agent apps' switches as the page holds them: the first start proposes the usual choice,
// Settings shows them as they stand, Apply sends only what can be turned over, and a view that came
// back newer keeps the person's choices that can still be made.
import { describe, expect, test } from "vitest";
import {
  appOn,
  appTurnable,
  chooseApp,
  appliedOf,
  carryChoices,
  choose,
  chooseMore,
  chooseOff,
  moreChosen,
  offChosen,
  initialChoices,
  pendingOf,
  shownOn,
  switchKey,
  viewOf,
  type AppsView,
} from "./apps.ts";

const part = (on: boolean, change: "add" | "remove" | null, plan = "0123456789abcdef") => ({
  on,
  change,
  file: "~/.claude.json",
  detail: ['+ mcpServers.ttasks.command = "ttasks"'],
  plan,
});

const VIEW: AppsView = viewOf({
  rows: [
    {
      key: "claude",
      app: "claude-code",
      label: "Claude Code",
      home: "~/.claude",
      also: ["t3", "elsewhere"],
      open: part(false, "add"),
      tools: part(false, "add"),
    },
    {
      key: "codex",
      app: "codex",
      label: "Codex",
      home: "~/.codex",
      also: [],
      open: part(true, null),
      tools: part(true, "remove"),
    },
    {
      key: "desktop",
      app: "claude-desktop",
      label: "Claude Desktop",
      home: "~/.config/Claude",
      also: [],
      tools: { ...part(false, null), why: "not_set_up" },
    },
  ],
});

describe("[A7.3.12.m5-12.web-apps] The agent apps' switches in the page", () => {
  test("the first start turns on every switch that can be turned on, and Settings shows them as they stand", () => {
    const first = initialChoices(VIEW, true);
    expect(shownOn(first, VIEW.rows[0], "open")).toBe(true);
    expect(shownOn(first, VIEW.rows[0], "tools")).toBe(true);
    // One that cannot be turned on here stays as it is.
    expect(shownOn(first, VIEW.rows[2], "tools")).toBe(false);
    expect(pendingOf(VIEW, first).map((p) => [p.row.key, p.part, p.on])).toEqual([
      ["claude", "open", true],
      ["claude", "tools", true],
    ]);
    const later = initialChoices(VIEW, false);
    expect(pendingOf(VIEW, later)).toEqual([]);
    expect(VIEW.rows[0]?.also).toEqual(["t3"]);
    expect(VIEW.rows[2]?.tools?.why).toBe("not_set_up");
  });

  test("an entry an older build wrote shows its repair chosen on every visit, so one Apply writes each again", () => {
    const view = viewOf({
      rows: [
        {
          key: "codex",
          app: "codex",
          label: "Codex",
          home: "~/.codex",
          also: [],
          tools: { ...part(false, "add"), why: "outdated" },
        },
        {
          key: "claude",
          app: "claude-code",
          label: "Claude Code",
          home: "~/.claude",
          also: [],
          tools: part(false, "add"),
        },
      ],
    });
    const later = initialChoices(view, false);
    expect(shownOn(later, view.rows[0], "tools")).toBe(true);
    expect(shownOn(later, view.rows[1], "tools")).toBe(false);
    expect(pendingOf(view, later).map((p) => [p.row.key, p.part, p.on])).toEqual([
      ["codex", "tools", true],
    ]);
  });

  test("Apply sends only switches turned over that can be: off where it can be taken out", () => {
    const choices = new Map(initialChoices(VIEW, false))
      .set(switchKey("codex", "tools"), "remove")
      .set(switchKey("codex", "open"), "remove")
      .set(switchKey("desktop", "tools"), "add");
    expect(pendingOf(VIEW, choices).map((p) => [p.row.key, p.part, p.on])).toEqual([
      ["codex", "tools", false],
    ]);
  });

  test("a newer view keeps the person's choices that can still be made", () => {
    const choices = new Map(initialChoices(VIEW, true)).set(switchKey("codex", "tools"), "remove");
    const newer = viewOf({
      ...VIEW,
      rows: [
        { ...VIEW.rows[0], tools: part(false, null) },
        { ...VIEW.rows[1], tools: part(true, "remove", "fedcba9876543210") },
      ],
    });
    const carried = carryChoices(newer, choices);
    expect(pendingOf(newer, carried).map((p) => [p.row.key, p.part, p.on, p.plan])).toEqual([
      ["claude", "open", true, "0123456789abcdef"],
      ["codex", "tools", false, "fedcba9876543210"],
    ]);
  });

  test("the first start leaves off a folder found by its name alone and a home whose tools were turned off", () => {
    const view = viewOf({
      ...VIEW,
      rows: [
        VIEW.rows[0],
        { ...VIEW.rows[0], key: "backup", home: "~/.claude-backup", byName: true },
        {
          ...VIEW.rows[1],
          open: part(false, "add"),
          tools: { ...part(false, "add"), why: "access_off" },
        },
      ],
    });
    expect(pendingOf(view, initialChoices(view, true)).map((p) => [p.row.key, p.part])).toEqual([
      ["claude", "open"],
      ["claude", "tools"],
      ["codex", "open"],
    ]);
    expect(view.rows[1]?.byName).toBe(true);
    expect(view.rows[0]?.byName).toBe(false);
  });

  test("a newer view takes every switch the person did not touch as it stands now", () => {
    const [claude] = VIEW.rows;
    if (claude === undefined) throw new Error("no rows");
    const offCodex = { ...VIEW.rows[1], open: part(false, "add"), tools: part(false, "add") };
    const view = viewOf({ ...VIEW, rows: [VIEW.rows[0], offCodex] });
    const touched = choose(view, initialChoices(view, false), claude, "tools", true);
    // Another window turned Codex's tools on meanwhile.
    const newer = viewOf({
      ...VIEW,
      rows: [VIEW.rows[0], { ...offCodex, tools: part(true, "remove", "fedcba9876543210") }],
    });
    const carried = carryChoices(newer, touched);
    expect(pendingOf(newer, carried).map((p) => [p.row.key, p.part, p.on])).toEqual([
      ["claude", "tools", true],
    ]);
    expect(shownOn(carried, newer.rows[1], "tools")).toBe(true);
  });

  test("several Claude Desktop files: none is proposed, and turning one on turns off the others that are off", () => {
    const desktop = (key: string, tools: ReturnType<typeof part> & { why?: string }) => ({
      key,
      app: "claude-desktop",
      label: "Claude Desktop",
      home: `~/${key}`,
      also: [],
      tools,
    });
    const view = viewOf({
      rows: [
        desktop("a", { ...part(false, "add"), why: "several" }),
        desktop("b", { ...part(false, "add"), why: "several" }),
        desktop("c", part(true, "remove")),
      ],
    });
    expect(pendingOf(view, initialChoices(view, true))).toEqual([]);
    const [a, b] = view.rows;
    if (a === undefined || b === undefined) throw new Error("no rows");
    const one = choose(view, initialChoices(view, false), a, "tools", true);
    const other = choose(view, one, b, "tools", true);
    // The last one turned on is the one applied; one that has the tools keeps them.
    expect(pendingOf(view, other).map((p) => [p.row.key, p.on])).toEqual([["b", true]]);
    expect(shownOn(other, view.rows[2], "tools")).toBe(true);
  });

  test("a switch that shows off while its access is live can be turned off beside it, or turned on", () => {
    const broken = viewOf({
      ...VIEW,
      rows: [
        {
          ...VIEW.rows[0],
          tools: {
            ...part(false, "add"),
            why: "missing",
            off: { detail: [], plan: "aaaaaaaaaaaaaaaa" },
          },
        },
      ],
    });
    const [row] = broken.rows;
    if (row === undefined) throw new Error("no rows");
    const off = chooseOff(initialChoices(broken, false), row, "tools", true);
    expect(offChosen(off, row, "tools")).toBe(true);
    expect(shownOn(off, row, "tools")).toBe(false);
    expect(pendingOf(broken, off).map((p) => [p.part, p.on, p.plan])).toEqual([
      ["tools", false, "aaaaaaaaaaaaaaaa"],
    ]);
    // A newer view that still offers it keeps it; taking it back leaves nothing to send.
    expect(pendingOf(broken, carryChoices(broken, off))).toHaveLength(1);
    expect(pendingOf(broken, chooseOff(off, row, "tools", false))).toEqual([]);
    // Turning the switch on instead mends it.
    const on = choose(broken, off, row, "tools", true);
    expect(pendingOf(broken, on).map((p) => [p.part, p.on, p.plan])).toEqual([
      ["tools", true, "0123456789abcdef"],
    ]);
    // A switch that shows off with no access left offers no turning off.
    const [plain] = VIEW.rows;
    if (plain === undefined) throw new Error("no rows");
    expect(pendingOf(VIEW, chooseOff(new Map(), plain, "tools", true))).toEqual([]);
  });

  test("an answer of another shape is refused, and an applied one is read with its outcomes", () => {
    expect(() => viewOf({ rows: "no" })).toThrow();
    // Setup's own record that cannot be read is named once, for the whole page.
    expect(viewOf({ rows: [], record: "~/state/setup/agents.json" }).record).toBe(
      "~/state/setup/agents.json",
    );
    expect(viewOf({ rows: [] }).record).toBeUndefined();
    const applied = appliedOf({
      applied: true,
      view: VIEW,
      outcomes: [
        { key: "claude", part: "tools", result: "failed", reason: "command_failed" },
        { key: "claude", part: "open", result: "done" },
      ],
    });
    expect(applied.applied && applied.outcomes.map((o) => o.result)).toEqual(["failed", "done"]);
    expect(appliedOf({ applied: false, view: VIEW }).applied).toBe(false);
  });

  test("a home with two settings files: each file's need is read, the entry is written beside an On switch, and a file a turning on left out is said", () => {
    const view = viewOf({
      rows: [
        {
          key: "claude",
          app: "claude-code",
          label: "Claude Code",
          home: "~/.claude",
          also: [],
          tools: {
            ...part(true, "remove"),
            files: [
              { file: "~/.claude/.claude.json", why: "missing", on: "add" },
              { file: "~/elsewhere.json", why: "not a word!", on: "sideways" },
            ],
            more: { detail: ["# ~/.claude/.claude.json", "+ x"], plan: "fedcba9876543210" },
          },
        },
      ],
    });
    const [row] = view.rows;
    if (row === undefined) throw new Error("no rows");
    expect(row.tools?.files).toEqual([
      { file: "~/.claude/.claude.json", why: "missing", on: "add" },
      { file: "~/elsewhere.json", why: undefined, on: undefined },
    ]);
    // Beside the On switch: chosen, it is what Apply sends, and the switch still shows on.
    const more = chooseMore(new Map(), row, "tools", true);
    expect(moreChosen(more, row, "tools")).toBe(true);
    expect(shownOn(more, row, "tools")).toBe(true);
    expect(pendingOf(view, more).map((p) => [p.on, p.plan, p.detail])).toEqual([
      [true, "fedcba9876543210", ["# ~/.claude/.claude.json", "+ x"]],
    ]);
    expect(pendingOf(view, chooseMore(more, row, "tools", false))).toEqual([]);
    const applied = appliedOf({
      applied: true,
      view,
      outcomes: [
        {
          key: "claude",
          part: "tools",
          result: "done",
          files: [{ file: "~/.claude/.claude.json", why: "invalid_file" }],
        },
      ],
    });
    expect(applied.applied && applied.outcomes[0]?.files).toEqual([
      { file: "~/.claude/.claude.json", why: "invalid_file" },
    ]);
  });
});

describe("[A7.3.12.m5-12.web-apps-one] The first opening's one switch per app", () => {
  test("one switch turns an app's switches over together, and on proposes only what the first start would", () => {
    const [claude, codex, desktop] = VIEW.rows;
    if (claude === undefined || codex === undefined || desktop === undefined)
      throw new Error("rows");
    const first = initialChoices(VIEW, true);
    expect(appOn(first, claude)).toBe(true);
    const off = chooseApp(VIEW, first, claude, false);
    expect(appOn(off, claude)).toBe(false);
    expect(pendingOf(VIEW, off)).toEqual([]);
    expect(chooseApp(VIEW, off, claude, true)).toEqual(first);
    // Codex: Open cannot be turned over here, so off takes only the tools away.
    const codexOff = chooseApp(VIEW, new Map(), codex, false);
    expect(pendingOf(VIEW, codexOff).map((p) => [p.row.key, p.part, p.on])).toEqual([
      ["codex", "tools", false],
    ]);
    // Codex's Open cannot change here, so the one switch shows only the tools: off once they go.
    expect(appOn(codexOff, codex)).toBe(false);
    expect(appOn(chooseApp(VIEW, codexOff, codex, true), codex)).toBe(true);
    // Claude Desktop needs a step of its own first: its one switch cannot be turned over.
    expect(appTurnable(desktop)).toBe(false);
    expect(chooseApp(VIEW, new Map(), desktop, true)).toEqual(new Map());
  });
});
