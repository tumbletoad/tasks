// What a command says when the service is slow rather than gone: a handshake it does not answer is
// tried again, and then nothing is in doubt.
import { randomBytes } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { endpointRoot, listen } from "@ttasks/bridge/test/endpoint";
import { EXIT_CODES } from "@ttasks/contracts";
import { tempRoot } from "@ttasks/service/test/harness";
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

});
