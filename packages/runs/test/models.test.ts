import { PassThrough } from "node:stream";
import { createInterface } from "node:readline";
import { describe, expect, test } from "vitest";
import { CLAUDE_MODELS, codexModels } from "../src/drivers/models.ts";

/** A program on the other end of a pair of pipes: `answer` hears each line and may reply. */
function program(answer: (message: Record<string, unknown>, say: (line: unknown) => void) => void) {
  const stdin = new PassThrough();
  const stdout = new PassThrough();
  const heard: Record<string, unknown>[] = [];
  let ended = (): void => undefined;
  const inputEnded = new Promise<void>((resolve) => {
    ended = resolve;
  });
  const say = (line: unknown): void => {
    stdout.write(`${JSON.stringify(line)}\n`);
  };
  createInterface({ input: stdin })
    .on("line", (line) => {
      const message = JSON.parse(line) as Record<string, unknown>;
      heard.push(message);
      answer(message, say);
    })
    .on("close", () => {
      ended();
      stdout.end();
    });
  return { pipes: { stdin, stdout }, heard, inputEnded };
}

describe("[A4.3.11.models] asking an agent program which models a run can choose", () => {
  test("Claude Code: its initialize answer lists the models without its own default, each with fast mode, on as the account's session is, and ultracode as the program offers them, and the input ends", async () => {
    let model = "";
    const claude = program((message, say) => {
      const request = message["request"] as Record<string, unknown>;
      if (message["type"] !== "control_request") return;
      const answer = (response: Record<string, unknown>): void => {
        say({
          type: "control_response",
          response: { subtype: "success", request_id: message["request_id"], response },
        });
      };
      if (request["subtype"] === "initialize") {
        say({ type: "system", subtype: "status" });
        answer({
          commands: [],
          fast_mode_state: "on",
          models: [
            { value: "default", displayName: "Default", supportsEffort: true },
            {
              value: "model-large",
              displayName: "Large",
              supportsEffort: true,
              supportedEffortLevels: ["low", "high"],
              supportsFastMode: true,
            },
            { value: "model-small[1m]", displayName: "Small", supportsEffort: false },
            { value: "--model", displayName: "Not one argument" },
          ],
        });
      } else if (request["subtype"] === "set_model") {
        model = String(request["model"]);
        answer({});
      } else if (request["subtype"] === "get_settings") {
        answer({
          applied: {
            model,
            ultracodeAvailable: model === "model-large",
            ultracode: false,
          },
        });
      }
    });
    expect(await CLAUDE_MODELS.ask(claude.pipes)).toEqual([
      {
        id: "model-large",
        name: "Large",
        efforts: ["low", "high"],
        options: { fast: true, ultracode: false },
      },
      { id: "model-small[1m]", name: "Small" },
    ]);
    expect(claude.heard.map((m) => (m["request"] as Record<string, unknown>)["subtype"])).toEqual([
      "initialize",
      "set_model",
      "get_settings",
      "set_model",
      "get_settings",
    ]);
    await claude.inputEnded;
    expect(CLAUDE_MODELS.args).toContain("--strict-mcp-config");
  });

  test("Claude Code: a program that does not take set_model offers no ultracode, and still lists its models", async () => {
    const claude = program((message, say) => {
      const request = message["request"] as Record<string, unknown>;
      say({
        type: "control_response",
        response:
          request["subtype"] === "initialize"
            ? {
                subtype: "success",
                request_id: message["request_id"],
                response: { models: [{ value: "model-large", displayName: "Large" }] },
              }
            : { subtype: "error", request_id: message["request_id"], error: "Unknown request" },
      });
    });
    expect(await CLAUDE_MODELS.ask(claude.pipes)).toEqual([{ id: "model-large", name: "Large" }]);
  });

  test("Claude Code: a program that ends or refuses before it lists its models says nothing", async () => {
    const ends = program(() => undefined);
    const asked = CLAUDE_MODELS.ask(ends.pipes);
    ends.pipes.stdout.end();
    expect(await asked).toBeUndefined();
    const refuses = program((message, say) => {
      say({
        type: "control_response",
        response: { subtype: "error", request_id: message["request_id"], error: "No" },
      });
    });
    expect(await CLAUDE_MODELS.ask(refuses.pipes)).toBeUndefined();
  });

  test("Codex: initialize, then model/list page by page, with fast where a model has a faster tier and on where that is its default, and the input ends", async () => {
    const pages: Record<string, unknown> = {
      first: {
        data: [
          {
            model: "model-large",
            displayName: "Large",
            supportedReasoningEfforts: [{ reasoningEffort: "low" }, { reasoningEffort: "high" }],
            serviceTiers: [{ id: "priority", name: "Fast" }],
            defaultServiceTier: null,
          },
          {
            model: "model-quick",
            displayName: "Quick",
            supportedReasoningEfforts: [],
            serviceTiers: [{ id: "priority", name: "Fast" }],
            defaultServiceTier: "priority",
          },
        ],
        nextCursor: "page-2",
      },
      "page-2": {
        data: [
          {
            model: "model-small",
            displayName: "",
            supportedReasoningEfforts: [],
            serviceTiers: [{ id: "flex", name: "Slow" }],
          },
        ],
        nextCursor: null,
      },
    };
    const codex = program((message, say) => {
      if (message["method"] === "initialize") say({ id: message["id"], result: {} });
      if (message["method"] === "model/list") {
        const cursor = (message["params"] as { cursor?: string }).cursor ?? "first";
        say({ id: message["id"], result: pages[cursor] });
      }
    });
    expect(await codexModels("1.2.3").ask(codex.pipes)).toEqual([
      { id: "model-large", name: "Large", efforts: ["low", "high"], options: { fast: false } },
      { id: "model-quick", name: "Quick", options: { fast: true } },
      { id: "model-small", name: "model-small" },
    ]);
    expect(codex.heard.map((m) => m["method"])).toEqual([
      "initialize",
      "initialized",
      "model/list",
      "model/list",
    ]);
    expect(codex.heard[0]?.["params"]).toMatchObject({ clientInfo: { version: "1.2.3" } });
    await codex.inputEnded;
  });

  test("Codex: a server without model/list says nothing", async () => {
    const codex = program((message, say) => {
      if (message["method"] === "initialize") say({ id: message["id"], result: {} });
      if (message["method"] === "model/list") {
        say({ id: message["id"], error: { code: -32601, message: "Method not found" } });
      }
    });
    expect(await codexModels("1.2.3").ask(codex.pipes)).toBeUndefined();
    await codex.inputEnded;
  });
});
