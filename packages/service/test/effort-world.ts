// A tree space served in this thread for tests of the effort scale: the person's calls, an agent's
// tools as MCP renders them, a raw row for states no build of this version writes, and the readable
// file of a task as the files render it. Fixture text only.
import { join } from "node:path";
import { AppError, type ErrorBody } from "@ttasks/contracts";
import { readSnapshot as readFiles, renderTree } from "@ttasks/projection";
import { toolCaller } from "../src/mcp/index.ts";
import type { Caller } from "../src/ops/caller.ts";
import { opCall, type OpsHost } from "../src/ops/index.ts";
import { tempRoot } from "./harness.ts";
import { TREE_MACHINE, treeHost, type TreeHost } from "./tree-host.ts";

export type Json = Record<string, unknown>;

/** Fresh tree spaces, each without its levels stored yet, and the folder they live in. */
export function effortSpaces(label: string): {
  next: () => Promise<EffortWorld>;
  cleanup: () => void;
} {
  // Made at the first space, not when a test file is loaded: collecting the tests runs no hook.
  let temp: ReturnType<typeof tempRoot> | undefined;
  let k = 0;
  const open: TreeHost[] = [];
  return {
    next: async () => {
      temp ??= tempRoot(label);
      const space = await treeHost(join(temp.root, String((k += 1))), Date.now, {
        defaults: false,
      });
      open.push(space);
      return effortWorld(space);
    },
    cleanup: () => {
      for (const space of open.splice(0)) space.close();
      temp?.cleanup();
    },
  };
}

const person: Caller = { class: "cli-interactive", env: {} };

export interface EffortWorld {
  /** The tree space, with its writer and its connection. */
  readonly space: TreeHost;
  /** An operation as the person calls it from a terminal. */
  call(op: string, input: Json): Promise<Json>;
  /** The refusal an operation of the person's ends in. */
  refusal(op: string, input: Json): Promise<ErrorBody>;
  /** An agent's tool, as the text MCP sends back. */
  tool(name: string, args: Json): Promise<string>;
  /** `ttasks prefs set tasks.effort_scale <names>` as the person. */
  setScale(names: readonly string[]): Promise<void>;
  /** The preference's row as some build wrote it, past every check of this one. */
  store(value: string, schemaVer: number): void;
  base(): Promise<string>;
  rid(): string;
  /** The readable file of the task `ref`. */
  file(ref: string): string;
}

function effortWorld(space: TreeHost): EffortWorld {
  const host: OpsHost = space.host({
    now: () => Date.UTC(2026, 10, 23, 9, 0, 0),
    timeZone: () => "UTC",
    homes: {
      may: (_, id) => id === space.spaceId,
      spaceOf: () => space.spaceId,
      machineDefault: () => space.spaceId,
    },
  });
  const agent = toolCaller({
    ops: host,
    context: { instance: "effort-agent", app: "test", env: {} },
    conn: 1,
    binding: { kind: "none", space: space.spaceId },
  });
  let n = 0;
  const call = async (op: string, input: Json): Promise<Json> =>
    (await opCall(host, person, { op, input })) as Json;
  const base = async (): Promise<string> => (await call("space.status", {}))["as_of"] as string;
  const rid = (): string => `fixture-effort-${String((n += 1)).padStart(8, "0")}`;
  return {
    space,
    call,
    refusal: async (op, input) => {
      try {
        await call(op, input);
      } catch (error) {
        if (error instanceof AppError) return error.toBody();
        throw error;
      }
      throw new Error(`${op} was not refused`);
    },
    tool: async (name, args) => (await agent(name, args)).content[0].text,
    setScale: async (names) => {
      await call("prefs.manage", {
        action: "set",
        set: [{ key: "tasks.effort_scale", value: names.join(",") }],
        base: await base(),
        request_id: rid(),
      });
    },
    store: (value, schemaVer) => {
      space.conn
        .prepare(
          "INSERT INTO preferences (key, value, schema_ver, policy, created_seq, version) " +
            "VALUES ('tasks.effort_scale', $value, $ver, 0, 0, 0) " +
            "ON CONFLICT (key) DO UPDATE SET value = $value, schema_ver = $ver",
        )
        .run({ value, ver: schemaVer });
    },
    base,
    rid,
    file: (ref) => {
      const files = renderTree(readFiles(space.conn, TREE_MACHINE.id), "UTC");
      const found = [...files].find(([path]) =>
        (path.split("/").at(-1) ?? "").startsWith(`${ref}-`),
      );
      if (found === undefined) throw new Error(`no readable file for ${ref}`);
      return found[1];
    },
  };
}
