// Nothing a test starts can name the person's home: a service a test starts in its own process
// reads this worker's environment, and one in a child reads testEnv's, and both take their home
// from TTASKS_TEST_HOME, the run's scratch folder (packages/testkit scratch-home.ts).
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { hostFacts as bridgeFacts, installFolders } from "@ttasks/bridge/mcp";
import { describe, expect, test } from "vitest";
import { envVar } from "@ttasks/brand";
import { homeFolder, hostFacts } from "../src/hub/paths.ts";
import { realHome } from "../../testkit/src/real-home.ts";
import { serviceEnv } from "./harness.ts";

/** The homes a child names: the hub's and Node's. */
const CHILD = `
const { homedir } = await import("node:os");
const { homeFolder, hostFacts } = await import(${JSON.stringify(
  new URL("../src/hub/paths.ts", import.meta.url).href,
)});
process.stdout.write(JSON.stringify({ hub: homeFolder(hostFacts()), node: homedir() }));
`;

describe("[A7.testkit.scratch-home] a test's service names a scratch home, never the person's", () => {
  test("in the test's own process and in a child started with a test's environment", () => {
    const scratch = process.env[envVar("TEST_HOME")];
    expect(scratch).toBeDefined();
    expect(scratch).not.toBe(realHome());
    expect(homeFolder(hostFacts(process.env))).toBe(scratch);
    expect(installFolders(bridgeFacts(process.env, process.platform)).state).toContain(
      scratch ?? "",
    );

    const child = spawnSync(process.execPath, ["--input-type=module", "-e", CHILD], {
      env: serviceEnv(fileURLToPath(new URL("./no-such-home", import.meta.url))),
      encoding: "utf8",
    });
    expect(child.stderr).toBe("");
    const named = JSON.parse(child.stdout) as { hub: string; node: string };
    expect(named).toEqual({ hub: scratch, node: scratch });
  });
});
