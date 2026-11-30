// Setup's record file as it is on disk, for tests that check what setup keeps there. Product code
// reads it only through setupRecords (state.ts).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setupDir, type HomeRecord } from "../src/setup/index.ts";

export const SETUP_FILE = "agents.json";

/** The records, as written there; none when the file is not there. */
export function readRecords(stateDir: string): HomeRecord[] {
  const path = join(setupDir(stateDir), SETUP_FILE);
  if (!existsSync(path)) return [];
  return (JSON.parse(readFileSync(path, "utf8")) as { homes: HomeRecord[] }).homes;
}

/** Writes the record file as setup writes it. */
export function writeRecords(stateDir: string, records: readonly HomeRecord[]): void {
  mkdirSync(setupDir(stateDir), { recursive: true, mode: 0o700 });
  writeFileSync(
    join(setupDir(stateDir), SETUP_FILE),
    `${JSON.stringify({ format: 2, homes: records }, null, 2)}\n`,
    { mode: 0o600 },
  );
}
