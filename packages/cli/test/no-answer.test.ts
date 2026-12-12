// What a command says when the service is slow rather than gone: a handshake it does not answer is
// tried again, and then nothing is in doubt; a call that runs past its limit may have applied.
import { randomBytes } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { LocalError } from "@ttasks/bridge/protocol";
import { endpointRoot, listen } from "@ttasks/bridge/test/endpoint";
import { EXIT_CODES } from "@ttasks/contracts";
import { tempRoot } from "@ttasks/service/test/harness";
import { bodyOf } from "../src/output.ts";
import { asAppError } from "../src/verbs.ts";
import { runMain } from "./cli-harness.ts";

describe("[A2.3.10.cli.no-answer] a slow service is not a lost connection", () => {
  test("a service that accepts and never sends its challenge: tried again, then nothing was sent", async () => {
    const temp = tempRoot("na");
    const root = endpointRoot();
    const path = root.path("silent");
    let connections = 0;
    const fake = await listen(path, () => {
      connections += 1;
    }).catch((error: unknown) => {
      root.remove();
      temp.cleanup();
      throw error;
    });
    try {
      const home = join(temp.root, "h");
      const state = join(home, "state");
      mkdirSync(state, { recursive: true, mode: 0o700 });
      writeFileSync(join(state, "ipc.key"), randomBytes(32).toString("base64url"));
      writeFileSync(
        join(state, "service.json"),
        JSON.stringify({ state: "ready", pid: process.pid, endpoint: { kind: "unix", path } }),
      );
      // A write with its request ID: had anything been sent, the command would name the ID to
      // retry with.
      const ran = await runMain(
        ["set", "M-1", "brief=Fixture brief", "--request-id", "fixture-no-answer-0001"],
        { home },
      );
      expect(connections).toBeGreaterThanOrEqual(2);
      expect(ran.code).toBe(EXIT_CODES.service);
      expect(ran.stderr).toBe(
        "error service_unavailable: TTasks's service did not answer. Nothing was sent. Try again in a moment.\n",
      );
    } finally {
      await fake.close();
      root.remove();
      temp.cleanup();
    }
  }, 60_000);

  test("a call past its limit says the service was slow, and that the call may have applied", () => {
    const late = bodyOf(asAppError(new LocalError("connection_lost", "timeout")));
    expect(late).toMatchObject({
      code: "service_unavailable",
      message: "TTasks's service did not answer in time. The call may or may not have applied.",
      hint: "Run the same command again with the same --request-id.",
      data: { reason: "connection_lost", retryable: true, detail: "timeout" },
    });
    const lost = bodyOf(asAppError(new LocalError("connection_lost", "closed")));
    expect(lost.message).toBe(
      "The connection to TTasks's service was lost. The call may or may not have applied.",
    );
  });
});
