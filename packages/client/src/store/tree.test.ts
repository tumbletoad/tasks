// The space's tree as the store holds it: a node's place above its tasks, the order of siblings,
// a task's place (its top project and its own), and a node found by the names a read gives.
import { describe, expect, test } from "vitest";
import { areaNode, projectNode, TEST_SPACE, treeOf } from "../../test/nodes.ts";
import {
  aboveTitle,
  childrenOf,
  isUnder,
  nodeAt,
  nodeFor,
  placeOf,
  topLevel,
  trail,
} from "./tree.ts";

const lumen = areaNode({ id: "a_lumen", title: "Lumen", position: "a1" });
const home = areaNode({ id: "a_home", title: "Home", position: "a0" });
const shed = areaNode({ id: "p_shed", title: "Shed", position: "~a0" });
const portal = projectNode("a_lumen", { id: "p_portal", title: "Portal", position: "b1" });
const sync = projectNode("a_lumen", { id: "p_sync", title: "Sync", position: "b0" });
const nodes = treeOf(lumen, home, shed, portal, sync);

describe("[A5.tree.client.tree] the space's tree in the store", () => {
  test("a node's trail runs from the top down to it; the space and an unknown node have none", () => {
    expect(trail(nodes, "p_portal").map((n) => n.id)).toEqual(["a_lumen", "p_portal"]);
    expect(trail(nodes, "a_home").map((n) => n.id)).toEqual(["a_home"]);
    expect(trail(nodes, TEST_SPACE)).toEqual([]);
    expect(trail(nodes, "p_gone")).toEqual([]);
    expect(isUnder(nodes, "p_portal", "a_lumen")).toBe(true);
    expect(isUnder(nodes, "a_lumen", "a_lumen")).toBe(true);
    expect(isUnder(nodes, "a_home", "a_lumen")).toBe(false);
  });

  test("siblings in their order; a project made without an area after every area", () => {
    expect(topLevel(nodes).map((n) => n.title)).toEqual(["Home", "Lumen", "Shed"]);
    expect(childrenOf(nodes, "a_lumen").map((n) => n.title)).toEqual(["Sync", "Portal"]);
  });

  test("a task's place is its top project and its own project at any depth", () => {
    const home = areaNode({ id: "p_home", title: "Home", position: "a0" });
    const reno = projectNode("p_home", { id: "p_reno", title: "Renovation", position: "b0" });
    const kitchen = projectNode("p_reno", { id: "p_kitchen", title: "Kitchen", position: "c0" });
    const deep = treeOf(home, reno, kitchen);
    expect(placeOf(deep, "p_kitchen").map((n) => n?.id)).toEqual(["p_home", "p_kitchen"]);
    expect(placeOf(deep, "p_home").map((n) => n?.id)).toEqual(["p_home", undefined]);
    expect(placeOf(deep, TEST_SPACE)).toEqual([undefined, undefined]);
    // A read names a task's project by its path from the top.
    expect(nodeAt(deep, "Home/Renovation/Kitchen")).toBe("p_kitchen");
    expect(nodeAt(deep, "Home/Renovation")).toBe("p_reno");
    expect(nodeAt(deep, "Home")).toBe("p_home");
  });

  test("a project at the top and one inside another of one name, and a top project named as the space: the read's path names one", () => {
    // Areas Work and Design, and a project Design under Work.
    const design = areaNode({ id: "a_design", title: "Design", position: "a0" });
    const work = areaNode({ id: "a_work", title: "Work", position: "a1" });
    const inWork = projectNode("a_work", { id: "p_design", title: "Design", position: "b0" });
    const twins = treeOf(design, work, inWork);
    expect(nodeAt(twins, "Work/Design")).toBe("p_design");
    expect(nodeAt(twins, "Design")).toBe("a_design");
    // A project at the top named as a project of an area named as the space ("Mira").
    const top = areaNode({ id: "p_top", title: "Design", position: "a0" });
    const mira = areaNode({ id: "a_mira", title: "Mira", position: "a1" });
    const inMira = projectNode("a_mira", { id: "p_inmira", title: "Design", position: "b0" });
    expect(nodeAt(treeOf(top, mira, inMira), "Mira/Design")).toBe("p_inmira");
  });

  test("a read's path finds its project, as far as the path is found, else the space", () => {
    expect(nodeAt(nodes, "Lumen/Portal")).toBe("p_portal");
    expect(nodeAt(nodes, "Lumen")).toBe("a_lumen");
    expect(nodeAt(nodes, "Lumen/Gone")).toBe("a_lumen");
    expect(nodeAt(nodes, "Shed")).toBe("p_shed");
    // A read names a project by its ID where its path would name another, or several.
    expect(nodeAt(nodes, "p_portal")).toBe("p_portal");
    expect(nodeFor(nodes, "p_portal")).toBe("p_portal");
    expect(nodeFor(nodes, "Lumen/Gone")).toBeUndefined();
    expect(nodeFor(nodes, "M-1")).toBeUndefined();
    expect(nodeAt(nodes, "Gone")).toBe(TEST_SPACE);
    expect(nodeAt(nodes)).toBe(TEST_SPACE);
  });
});

describe("[S5.store.above-title] a subtask in a list names its task", () => {
  test("by the title of the task it is a step of, while the list holds that task", () => {
    const tasks = new Map([["t_1", { title: "Fixture task" }]]);
    expect(aboveTitle({ above: "t_1" }, tasks)).toBe("Fixture task");
    expect(aboveTitle({ above: "t_2" }, tasks)).toBeUndefined();
    expect(aboveTitle({}, tasks)).toBeUndefined();
  });
});
