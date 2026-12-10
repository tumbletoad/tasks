// The way from a task's window to its neighbours in the list beneath.
import { describe, expect, test } from "vitest";
import { arrive, neighbours } from "./walk.ts";

describe("[A7.3.12.web.walk] the window's next and previous task in the list beneath", () => {
  test("they are the rows around the task, and none past an end", () => {
    const order = ["a", "b", "c"];
    const walk = arrive(undefined, "b", order);
    expect(walk && neighbours(walk, order)).toEqual({ previous: "a", next: "c" });
    const first = arrive(walk, "a", order);
    expect(first && neighbours(first, order)).toEqual({ previous: undefined, next: "b" });
    const last = arrive(first, "c", order);
    expect(last && neighbours(last, order)).toEqual({ previous: "b", next: undefined });
  });

  test("a task that left the list or moved in it keeps its place: its neighbours are the rows that stood around it", () => {
    const walk = arrive(undefined, "b", ["a", "b", "c", "d"]);
    if (walk === undefined) throw new Error("no walk");
    // Checked off: the list no longer shows it.
    expect(neighbours(walk, ["a", "c", "d"])).toEqual({ previous: "a", next: "c" });
    // Started by an agent, it moved up; the row that followed it has left too.
    const now = ["b", "a", "d"];
    expect(arrive(walk, "b", now)).toBe(walk);
    expect(neighbours(walk, now)).toEqual({ previous: "a", next: "d" });
  });

  test("a task the list does not show has no walk until the list shows it", () => {
    expect(arrive(undefined, "x", ["a", "b"])).toBeUndefined();
    expect(arrive(undefined, "x", undefined)).toBeUndefined();
    expect(arrive(undefined, undefined, ["a"])).toBeUndefined();
    // A reload: the window is there before the list's rows.
    expect(arrive(undefined, "b", ["a", "b"])).toEqual({ task: "b", order: ["a", "b"] });
  });
});
