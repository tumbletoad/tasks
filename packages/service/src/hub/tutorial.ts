// The tutorial space filled as the person would fill it in the page: each write is the page's own
// operation, under the person's name, into the copy just made. It is the space's own setup, not
// something the person did, so none of it is a step on Undo. Once made it is the person's space
// like any other: nothing here runs again on it.
import { randomUUID } from "node:crypto";
import { opCall, principalOf, type OpsHost } from "../ops/index.ts";
import {
  TUTORIAL_BRIEF,
  TUTORIAL_CHAPTERS,
  TUTORIAL_FOR_AGENTS,
  TUTORIAL_LAST,
  TUTORIAL_PAGE,
} from "./tutorial-steps.ts";

export async function fillTutorial(ops: OpsHost, space: string, copy?: string): Promise<void> {
  const write = (op: string, input: Record<string, unknown>) =>
    opCall(
      ops,
      {
        class: "ui",
        env: {},
        principal: { ...principalOf("ui", ops.machine.id), system: true },
        ...(copy === undefined ? {} : { copy }),
      },
      { space, op, input: { ...input, request_id: randomUUID() } },
    );
  // The space's write is what the text for agents is written on top of.
  const { as_of: base } = (await write("page.write", {
    action: "set",
    target: "space",
    brief: TUTORIAL_BRIEF,
  })) as { as_of: string };
  await write("node.instruct", { target: "space", text: TUTORIAL_FOR_AGENTS, base });
  for (const chapter of TUTORIAL_CHAPTERS) {
    await write("group.manage", { action: "create", path: chapter.name });
    await write("page.write", { action: "set", target: chapter.name, brief: chapter.brief });
    const added = (await write("task.add", {
      tasks: chapter.steps.map(({ title, brief, description }) => ({
        title,
        brief,
        description,
        under: chapter.name,
        status: "open",
      })),
    })) as { tasks: readonly { ref?: string }[] };
    // A list puts the task touched last first: the notes go last step first, so the steps keep
    // their written order.
    for (const [i, step] of [...chapter.steps.entries()].reverse()) {
      const task = added.tasks[i]?.ref;
      if (step.toAgents === undefined || task === undefined) continue;
      await write("entry.add", { task, kind: "note", text: step.toAgents, for_agents: true });
    }
  }
  await write("task.add", { tasks: [{ ...TUTORIAL_LAST, status: "open" }] });
  await write("page.write", { action: "create", on: "space", ...TUTORIAL_PAGE });
}
