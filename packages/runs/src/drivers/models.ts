// Asking an agent program which models a run of it can choose, and the options of each, through
// its own protocol, for the account its environment names. Neither ask starts a session or sends a
// prompt: Claude Code answers `initialize` with its models, and Codex's app server answers
// `model/list` without a thread. T3 Code asks both the same way. An ask settles once, with the models, or with undefined
// when the program could not say; whoever started the program ends it.
import type { Readable, Writable } from "node:stream";
import { PRODUCT_ID, PRODUCT_NAME } from "@ttasks/brand";
import { MODEL_ID, type RunModel, type RunOptions } from "@ttasks/contracts/runs";
import { JsonLines } from "../streams/json-lines.ts";
import { array, record, string, type Json } from "../streams/values.ts";
import { SLOWER_TIERS } from "./codex.ts";
import { LineRpc } from "./json-rpc.ts";

export interface ModelAsk {
  /** The arguments after the program. */
  readonly args: readonly string[];
  /** Asks over the program's pipes and ends its input once answered. */
  readonly ask: (pipes: {
    readonly stdin: Writable;
    readonly stdout: Readable;
  }) => Promise<readonly RunModel[] | undefined>;
}

/** A program's name of a model is shown in a menu: a longer one is cut. */
const NAME_MAX = 80;

/** A model as a run may name it, or undefined when its ID could not be one argument. */
function modelOf(
  id: unknown,
  name: unknown,
  efforts: readonly unknown[],
  options: RunOptions,
): RunModel | undefined {
  if (typeof id !== "string" || !MODEL_ID.test(id)) return undefined;
  const shown = typeof name === "string" && name.trim() !== "" ? name.trim() : id;
  const levels = efforts.filter((e): e is string => typeof e === "string" && MODEL_ID.test(e));
  return {
    id,
    name: shown.length > NAME_MAX ? `${shown.slice(0, NAME_MAX - 1)}…` : shown,
    ...(levels.length === 0 ? {} : { efforts: levels }),
    ...(Object.keys(options).length === 0 ? {} : { options }),
  };
}

const known = (models: readonly (RunModel | undefined)[]): RunModel[] => {
  const seen = new Set<string>();
  return models.filter((m): m is RunModel => {
    if (m === undefined || seen.has(m.id)) return false;
    seen.add(m.id);
    return true;
  });
};

/** Claude Code's control requests over its input, each settled once with its answer. */
function claudeControl(stdin: Writable, stdout: Readable) {
  const lines = new JsonLines();
  const waiting = new Map<string, (answer: Json | undefined) => void>();
  let next = 0;
  let closed = false;
  const close = (): void => {
    closed = true;
    for (const settle of waiting.values()) settle(undefined);
    waiting.clear();
  };
  stdout.on("data", (chunk: Buffer) => {
    for (const line of lines.push(chunk)) {
      if (line.kind !== "json") continue;
      const message = record(line.value);
      const response = record(message?.["response"]);
      const id = string(response?.["request_id"]);
      const settle = id === undefined ? undefined : waiting.get(id);
      if (message?.["type"] !== "control_response" || id === undefined || settle === undefined) {
        continue;
      }
      waiting.delete(id);
      settle(
        response?.["subtype"] === "success" ? (record(response["response"]) ?? {}) : undefined,
      );
    }
  });
  stdout.once("end", close);
  stdout.once("close", close);
  stdout.once("error", close);
  stdin.on("error", () => undefined);
  return {
    /** The answer to a request, or undefined when the program refused it or ended. */
    request: (request: Json): Promise<Json | undefined> =>
      new Promise((resolve) => {
        if (closed) {
          resolve(undefined);
          return;
        }
        next += 1;
        const id = `${PRODUCT_ID}-models-${String(next)}`;
        waiting.set(id, resolve);
        stdin.write(`${JSON.stringify({ type: "control_request", request_id: id, request })}\n`);
      }),
  };
}

/**
 * Claude Code in print mode with JSON lines both ways, without the person's MCP servers: a list
 * needs none of them started. Its `initialize` answer lists the account's models and whether each
 * has fast mode, and whether a session such as a run's is fast without asking
 * (`fast_mode_state`); the entry `default` is the app's own choice, which a run takes by naming no
 * model.
 * Whether a model can take ultracode is the program's `get_settings` answer once the ask's own
 * session is on that model (`set_model`): ultracode also needs the person's workflows switched on.
 * Neither request starts a turn or writes the person's settings.
 */
export const CLAUDE_MODELS: ModelAsk = {
  args: [
    "-p",
    "--input-format",
    "stream-json",
    "--output-format",
    "stream-json",
    "--verbose",
    "--strict-mcp-config",
  ],
  ask: async ({ stdin, stdout }) => {
    const control = claudeControl(stdin, stdout);
    try {
      const answer = await control.request({ subtype: "initialize" });
      if (answer === undefined) return undefined;
      const fast = answer["fast_mode_state"] === "on";
      const models: (RunModel | undefined)[] = [];
      for (const m of array(answer["models"]) ?? []) {
        const model = record(m) ?? {};
        const id = model["value"];
        if (id === "default" || typeof id !== "string" || !MODEL_ID.test(id)) continue;
        const efforts =
          model["supportsEffort"] === true ? (array(model["supportedEffortLevels"]) ?? []) : [];
        const set = await control.request({ subtype: "set_model", model: id });
        const applied =
          set === undefined
            ? undefined
            : record((await control.request({ subtype: "get_settings" }))?.["applied"]);
        const options: RunOptions = {
          ...(model["supportsFastMode"] === true ? { fast } : {}),
          ...(applied?.["ultracodeAvailable"] === true
            ? { ultracode: applied["ultracode"] === true }
            : {}),
        };
        models.push(modelOf(id, model["displayName"], efforts, options));
      }
      return known(models);
    } finally {
      stdin.end();
    }
  },
};

/** At most this many pages of Codex's list are read: a server that never ends its list is cut. */
const CODEX_PAGES = 20;

/**
 * Codex offers `fast` on a model that lists a faster service tier, on when the model's own default
 * tier is one.
 */
function codexOptions(model: Json): RunOptions {
  const tiers = (array(model["serviceTiers"]) ?? []).map((t) => string(record(t)?.["id"]));
  const faster = tiers.some((tier) => tier !== undefined && !SLOWER_TIERS.has(tier));
  if (!faster) return {};
  const standard = string(model["defaultServiceTier"]);
  return { fast: standard !== undefined && !SLOWER_TIERS.has(standard) };
}

/** Codex's app server: `initialize`, then `model/list` page by page, the hidden models left out. */
export function codexModels(version: string): ModelAsk {
  return {
    args: ["app-server"],
    ask: async ({ stdin, stdout }) => {
      const rpc = new LineRpc(stdout, stdin);
      try {
        await rpc.request("initialize", {
          clientInfo: { name: PRODUCT_ID, title: PRODUCT_NAME, version },
          capabilities: { experimentalApi: true },
        });
        rpc.notify("initialized");
        const models: (RunModel | undefined)[] = [];
        let cursor: string | undefined;
        for (let page = 0; page < CODEX_PAGES; page += 1) {
          const answer = record(
            await rpc.request("model/list", cursor === undefined ? {} : { cursor }),
          );
          for (const m of array(answer?.["data"]) ?? []) {
            const model: Json = record(m) ?? {};
            const efforts = (array(model["supportedReasoningEfforts"]) ?? []).map(
              (e) => record(e)?.["reasoningEffort"],
            );
            models.push(
              modelOf(model["model"], model["displayName"], efforts, codexOptions(model)),
            );
          }
          cursor = string(answer?.["nextCursor"]);
          if (cursor === undefined) break;
        }
        return known(models);
      } catch {
        return undefined;
      } finally {
        stdin.end();
      }
    },
  };
}
