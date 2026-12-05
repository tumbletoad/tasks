import { describe, expect, test } from "vitest";
import { Pending } from "./pending.ts";
import type { TaskRow } from "./rows.ts";

const starred: TaskRow = {
  id: "t_1",
  ref: "M-1",
  title: "Fix appointment time zones",
  status: "open",
  inbox: false,
  lifecycle: "active",
  position: "a0",
  created_at: 1,
  version: 3,
  parent: "sp_a",
  focus_on: "2026-11-10",
};

describe("[A5.3.15.web.overlay-clear] an overlay that clears fields", () => {
  test("unstarring clears focus_on at once, and the confirmed row returns when the write settles", () => {
    const pending = new Pending();
    const confirmed = new Map([[starred.id, starred]]);
    pending.add("r1", { tasks: [{ id: starred.id, set: {}, clear: ["focus_on"] }] });
    const shown = pending.view(confirmed).get(starred.id);
    expect(shown).toBeDefined();
    expect(shown && "focus_on" in shown).toBe(false);
    expect(shown?.title).toBe(starred.title);
    // The confirmed rows are never changed by an overlay.
    expect(confirmed.get(starred.id)).toBe(starred);
    expect(pending.refused("r1")).toBe(true);
    expect(pending.view(confirmed).get(starred.id)).toBe(starred);
  });

  test("a set and a clear in one overlay both apply", () => {
    const pending = new Pending();
    pending.add("r2", {
      tasks: [{ id: starred.id, set: { priority: 1 }, clear: ["focus_on"] }],
    });
    const shown = pending.view(new Map([[starred.id, starred]])).get(starred.id);
    expect(shown?.priority).toBe(1);
    expect(shown?.focus_on).toBeUndefined();
  });
});

describe("[A5.3.15.web.overlay-move] a move's overlay puts the task where the service does", () => {
  const task = (id: string, parent: string, position: string): TaskRow => ({
    ...starred,
    id,
    ref: `M-${id}`,
    parent,
    position,
  });
  const under = (rows: ReadonlyMap<string, TaskRow>, parent: string) =>
    [...rows.values()]
      .filter((row) => row.parent === parent)
      .sort((a, b) => (a.position < b.position ? -1 : a.position > b.position ? 1 : 0))
      .map((row) => row.id);
  const confirmed = new Map(
    [
      task("t_a", "p_to", "a0"),
      task("t_b", "p_to", "a1V"),
      task("t_m", "p_from", "a0"),
      task("t_n", "p_from", "Zz"),
    ].map((row) => [row.id, row]),
  );

  test("into a project it goes after every task there, a second move after the first", () => {
    const pending = new Pending();
    pending.add("r1", { tasks: [{ id: "t_m", set: { parent: "p_to" } }] });
    expect(under(pending.view(confirmed), "p_to")).toEqual(["t_a", "t_b", "t_m"]);
    pending.add("r2", { tasks: [{ id: "t_n", set: { parent: "p_to" } }] });
    expect(under(pending.view(confirmed), "p_to")).toEqual(["t_a", "t_b", "t_m", "t_n"]);
  });

  test("its steps, at any depth, show with it in the new project and keep their places; a step moved to a project is a task there", () => {
    const step = (id: string, above: string, position: string): TaskRow => ({
      ...task(id, "p_from", position),
      above,
    });
    const family = new Map(confirmed);
    for (const row of [
      step("t_s1", "t_m", "a0"),
      step("t_s2", "t_m", "a1"),
      step("t_s3", "t_s1", "a0"),
    ]) {
      family.set(row.id, row);
    }
    const pending = new Pending();
    pending.add("r1", { tasks: [{ id: "t_m", set: { parent: "p_to" } }] });
    const shown = pending.view(family);
    expect(under(shown, "p_from")).toEqual(["t_n"]);
    expect(new Set(under(shown, "p_to"))).toEqual(
      new Set(["t_a", "t_b", "t_m", "t_s1", "t_s2", "t_s3"]),
    );
    expect(["t_s1", "t_s2", "t_s3"].map((id) => shown.get(id)?.position)).toEqual([
      "a0",
      "a1",
      "a0",
    ]);
    expect(shown.get("t_s3")?.above).toBe("t_s1");

    pending.add("r2", { tasks: [{ id: "t_s2", set: { parent: "p_empty" } }] });
    const alone = pending.view(family).get("t_s2");
    expect(alone?.parent).toBe("p_empty");
    expect(alone !== undefined && "above" in alone).toBe(false);
  });

  test("a move into an empty project, or to where it already is, keeps its place", () => {
    const pending = new Pending();
    pending.add("r1", { tasks: [{ id: "t_m", set: { parent: "p_empty" } }] });
    pending.add("r2", { tasks: [{ id: "t_a", set: { parent: "p_to" } }] });
    const shown = pending.view(confirmed);
    expect(shown.get("t_m")?.position).toBe("a0");
    expect(shown.get("t_a")?.position).toBe("a0");
  });
});
