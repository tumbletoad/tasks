import { describe, expect, it } from "vitest";
import { areaNode, projectNode, treeOf } from "../../test/nodes.ts";
import type { TaskRow } from "../store/rows.ts";
import { searchOf } from "./search.ts";

const garden = areaNode({ id: "p_garden", title: "Garden", position: "a" });
const roses = projectNode("p_garden", { id: "p_roses", title: "Rosés", position: "a" });
const shelf = areaNode({ id: "p_shelf", title: "Old roses", position: "b", state: "archived" });
const nodes = treeOf(garden, roses, shelf);

const task = (id: string, title: string, parent: string): TaskRow => ({
  id,
  ref: id,
  title,
  status: "open",
  inbox: false,
  lifecycle: "active",
  parent,
  position: id,
  created_at: 0,
  version: 1,
});

const tasks = [
  task("t_1", "Water the beds", "p_roses"),
  task("t_2", "Prune the roses", "p_garden"),
  task("t_3", "Call the vet", "p_garden"),
];

const titles = (query: string) => searchOf(query, tasks, nodes).tasks.map((t) => t.title);

describe("[S5.phone.search] search finds the open tasks and projects the phone holds", () => {
  it("finds a task by its title first, then by its project's name, whatever the case or accents", () => {
    expect(titles("ROSES")).toEqual(["Prune the roses", "Water the beds"]);
  });

  it("finds by every word typed, across a task's title and its project", () => {
    expect(titles("water roses")).toEqual(["Water the beds"]);
    expect(titles("vet garden")).toEqual(["Call the vet"]);
    expect(titles("vet roses")).toEqual([]);
  });

  it("finds a task by the project it sits in, not by a project further up", () => {
    expect(titles("garden")).toEqual(["Call the vet", "Prune the roses"]);
  });

  it("finds live projects by name, an archived one not", () => {
    const found = searchOf("roses", tasks, nodes).projects.map((entry) => entry.node.title);
    expect(found).toEqual(["Rosés"]);
  });

  it("finds nothing for no words", () => {
    expect(searchOf("  ", tasks, nodes)).toEqual({ tasks: [], projects: [] });
  });
});
