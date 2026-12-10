// The models each instance that runs offers, as its program lists them for its account. The ask
// starts the program as the instance's runs start it (instanceProgram: the same environment and
// config home), in the machine's state folder, which is no project of the person's. Neither
// program keeps a conversation, a history line or a project of an ask.
//
// Answers are kept in memory. A listing, and each poll of the feed while a page looks, gets what
// is known at once; an answer older than ASK_AGAIN_MS, or none, asks again in the background, and
// the new answer is told as a change that reaches the open pages. One ask per instance at a time;
// an ask that fails keeps the answer before it, and is tried again only once ASK_AGAIN_MS passed.
import type { RunModel } from "@ttasks/contracts/runs";
import type { Instance } from "@ttasks/launch";
import { startHelper, type Helper } from "@ttasks/launch/helpers";
import { CLAUDE_MODELS, codexModels, type ModelAsk } from "@ttasks/runs";
import { instanceProgram, type InstanceProgram, type RunAgents } from "./agent.ts";
import { runAdapter, runsWith } from "./drivers.ts";

/** How long an answer serves before the next listing asks again. */
export const ASK_AGAIN_MS = 30 * 60_000;

/** How long an ask may take before its program is ended and the ask counts as failed. */
const ASK_MS = 30_000;

/** Runs one ask: starts `program` with the ask's arguments in `cwd`, and ends it once answered. */
export type AskProgram = (
  program: InstanceProgram,
  ask: ModelAsk,
  cwd: string,
) => Promise<readonly RunModel[] | undefined>;

interface Known {
  /** The instance as it was asked: a change of its program, `env` or home asks anew. */
  readonly as: string;
  models: readonly RunModel[] | undefined;
  askedAt: number;
  asking: boolean;
}

export interface InstanceModelsOptions {
  readonly agents: RunAgents;
  /** Where the program is started: a folder of TTasks's own. */
  readonly cwd: string;
  /** Hears that an instance's models changed. */
  readonly changed: () => void;
  readonly now?: () => number;
  readonly askProgram?: AskProgram;
}

export class InstanceModels {
  readonly #options: InstanceModelsOptions;
  readonly #known = new Map<string, Known>();

  constructor(options: InstanceModelsOptions) {
    this.#options = options;
  }

  /** The models of the instance with this key as last known; asks in the background when due. */
  of(key: string): readonly RunModel[] | undefined {
    const instance = this.#options.agents.instances().find((i) => i.id === key);
    if (instance === undefined || !runsWith(instance)) return undefined;
    const as = JSON.stringify([
      instance.target,
      instance.exec,
      instance.argsPrefix,
      instance.env,
      instance.configHome ?? null,
    ]);
    const now = (this.#options.now ?? Date.now)();
    let known = this.#known.get(key);
    if (known?.as !== as) {
      known = { as, models: undefined, askedAt: -Infinity, asking: false };
      this.#known.set(key, known);
    }
    if (!known.asking && now - known.askedAt >= ASK_AGAIN_MS) {
      known.asking = true;
      known.askedAt = now;
      void this.#ask(instance, known);
    }
    return known.models;
  }

  /** Whether the instance's first ask is on its way: none of its models is known yet. */
  asking(key: string): boolean {
    const known = this.#known.get(key);
    return known !== undefined && known.models === undefined && known.asking;
  }

  /** Asks each instance that runs whose answer is due: called while a page looks. */
  askDue(): void {
    for (const instance of this.#options.agents.instances()) this.of(instance.id);
  }

  async #ask(instance: Instance, known: Known): Promise<void> {
    const { agents, cwd } = this.#options;
    let models: readonly RunModel[] | undefined;
    try {
      const program = await instanceProgram(agents, instance, {}, cwd);
      const ask = runAdapter(instance) === "codex" ? codexModels(agents.version) : CLAUDE_MODELS;
      if (program !== undefined) {
        models = await (this.#options.askProgram ?? askProgram)(program, ask, cwd);
      }
    } catch {
      models = undefined;
    }
    known.asking = false;
    if (models === undefined || this.#known.get(instance.id) !== known) return;
    if (JSON.stringify(models) === JSON.stringify(known.models)) return;
    known.models = models;
    this.#options.changed();
  }
}

/** At most this much output is read from an ask: a program that sends more has no answer. */
const ASK_OUTPUT_BYTES = 8 * 1024 * 1024;

/** After its answer, how long a program may take to exit by itself before it is ended. */
const EXIT_MS = 5_000;

/**
 * Starts the program through the helper runner, asks, and ends it with everything it started:
 * once it answered and had EXIT_MS to exit, or at ASK_MS. An ask whose program sends more than
 * ASK_OUTPUT_BYTES has no answer.
 */
export const askProgram: AskProgram = async (program, ask, cwd) => {
  let helper: Helper;
  try {
    helper = startHelper([program.command, ...program.args, ...ask.args], {
      env: program.env,
      cwd,
      deadlineMs: ASK_MS,
      stdin: true,
      stdout: true,
    });
  } catch {
    return undefined;
  }
  const { stdin, stdout } = helper.child;
  if (stdin === null || stdout === null) {
    helper.stop();
    return undefined;
  }
  let read = 0;
  stdout.on("data", (chunk: Buffer) => {
    read += chunk.length;
    if (read > ASK_OUTPUT_BYTES) helper.stop();
  });
  const answer = await ask.ask({ stdin, stdout }).catch(() => undefined);
  let wait: NodeJS.Timeout | undefined;
  await Promise.race([
    helper.ended,
    new Promise((resolve) => {
      wait = setTimeout(resolve, EXIT_MS);
    }),
  ]);
  clearTimeout(wait);
  helper.stop();
  return read > ASK_OUTPUT_BYTES ? undefined : answer;
};
