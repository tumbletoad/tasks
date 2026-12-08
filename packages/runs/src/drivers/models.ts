// Asking an agent program which models a run of it can choose, through its own protocol, for the
// account its environment names. Neither ask starts a session or sends a prompt: Claude Code
// answers `initialize` with its models, and Codex's app server answers `model/list` without a
// thread. T3 Code asks both the same way. An ask settles once, with the models, or with undefined
// when the program could not say; whoever started the program ends it.
import type { Readable, Writable } from "node:stream";
import { PRODUCT_ID, PRODUCT_NAME } from "@ttasks/brand";
import { MODEL_ID, type RunModel } from "@ttasks/contracts/runs";
import { JsonLines } from "../streams/json-lines.ts";
import { array, record, string, type Json } from "../streams/values.ts";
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
function modelOf(id: unknown, name: unknown, efforts: readonly unknown[]): RunModel | undefined {
  if (typeof id !== "string" || !MODEL_ID.test(id)) return undefined;
  const shown = typeof name === "string" && name.trim() !== "" ? name.trim() : id;
  const levels = efforts.filter((e): e is string => typeof e === "string" && MODEL_ID.test(e));
  return {
    id,
    name: shown.length > NAME_MAX ? `${shown.slice(0, NAME_MAX - 1)}…` : shown,
    ...(levels.length === 0 ? {} : { efforts: levels }),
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

/**
 * Claude Code in print mode with JSON lines both ways, without the person's MCP servers: a list
 * needs none of them started. Its `initialize` answer lists the account's models; the entry
 * `default` is the app's own choice, which a run takes by naming no model.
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
  ask: ({ stdin, stdout }) =>
    new Promise((resolve) => {
      const id = `${PRODUCT_ID}-models`;
      const lines = new JsonLines();
      let done = false;
      const settle = (models: readonly RunModel[] | undefined): void => {
        if (done) return;
        done = true;
        stdin.end();
        resolve(models);
      };
      const take = (value: unknown): void => {
        const message = record(value);
        const response = record(message?.["response"]);
        if (message?.["type"] !== "control_response" || response?.["request_id"] !== id) return;
        if (response["subtype"] !== "success") {
          settle(undefined);
          return;
        }
        const listed = array(record(response["response"])?.["models"]) ?? [];
        settle(
          known(
            listed.map((m) => {
              const model = record(m) ?? {};
              if (model["value"] === "default") return undefined;
              const efforts =
                model["supportsEffort"] === true
                  ? (array(model["supportedEffortLevels"]) ?? [])
                  : [];
              return modelOf(model["value"], model["displayName"], efforts);
            }),
          ),
        );
      };
      stdout.on("data", (chunk: Buffer) => {
        for (const line of lines.push(chunk)) if (line.kind === "json") take(line.value);
      });
      stdout.once("end", () => {
        settle(undefined);
      });
      stdout.once("close", () => {
        settle(undefined);
      });
      stdout.once("error", () => {
        settle(undefined);
      });
      stdin.on("error", () => undefined);
      stdin.write(
        `${JSON.stringify({ type: "control_request", request_id: id, request: { subtype: "initialize" } })}\n`,
      );
    }),
};

/** At most this many pages of Codex's list are read: a server that never ends its list is cut. */
const CODEX_PAGES = 20;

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
            models.push(modelOf(model["model"], model["displayName"], efforts));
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
