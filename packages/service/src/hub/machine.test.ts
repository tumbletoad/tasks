// This machine's identity: two first starts at once end with one machine ID.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, test } from "vitest";
import { loadOrCreateMachine, MACHINE_FILE } from "./machine.ts";

const state = mkdtempSync(join(tmpdir(), "machine-"));
afterAll(() => {
  rmSync(state, { recursive: true, force: true });
});

describe("[A2.machine.first] this machine's identity", () => {
  test("a first start that another one beats takes the machine ID that one made", () => {
    const path = join(state, MACHINE_FILE);
    const theirs = { machine_id: "m_0000000000000000000000000a", name: "other start" };
    // The other start writes its record after this one found none, before this one writes.
    const { machine, created } = loadOrCreateMachine(state, "linux", () => {
      writeFileSync(path, JSON.stringify(theirs));
      return new Date();
    });
    expect(created).toBe(false);
    expect(machine).toEqual({ id: theirs.machine_id, name: theirs.name, os: "linux" });
    expect(JSON.parse(readFileSync(path, "utf8"))).toEqual(theirs);
    expect(loadOrCreateMachine(state, "linux").machine.id).toBe(theirs.machine_id);
  });
});
