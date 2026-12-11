// The real process as the CLI's Io (io.ts): argv, environment, terminals, stdout and stderr.
import { writeSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { askYesNo } from "@ttasks/brand/terminal";
import type { Io } from "./io.ts";

/** A stream that is no terminal has no `isTTY` at run time, whatever its type says. */
const isTty = (stream: { readonly isTTY?: boolean }): boolean => stream.isTTY === true;

/** A command run from a folder that was removed meanwhile still runs: only what needs it fails. */
function currentOrNone(): string | undefined {
  try {
    return process.cwd();
  } catch {
    return undefined;
  }
}

/** The terminal's width, from the stream that is one. */
function terminalColumns(): { columns?: number } {
  const stream = [process.stdout, process.stderr].find((s) => isTty(s));
  return stream === undefined ? {} : { columns: stream.columns };
}

/** The process's Io, and what Ctrl+C prints before the process ends (run.ts). */
export function processIo(): Io & { readonly interrupted: () => void } {
  let stdin: Promise<string> | undefined;
  let note: string | undefined;
  return {
    argv: process.argv.slice(2),
    env: process.env,
    cwd: currentOrNone(),
    platform: process.platform,
    tty: {
      stdin: isTty(process.stdin),
      stdout: isTty(process.stdout),
      stderr: isTty(process.stderr),
    },
    ...terminalColumns(),
    pid: process.pid,
    stdout: (text) => {
      process.stdout.write(text);
    },
    stderr: (text) => {
      process.stderr.write(text);
    },
    readStdin: () =>
      (stdin ??= (async () => {
        const chunks: Buffer[] = [];
        for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
        return Buffer.concat(chunks).toString("utf8");
      })()),
    readFile: (path) => readFile(path, "utf8"),
    ...(isTty(process.stdin) ? { ask: (question: string) => askYesNo(question) } : {}),
    onInterrupt: (text) => {
      note = text;
    },
    interrupted: () => {
      if (note === undefined) return;
      // Written at once: the process ends right after, and a write to a pipe may still be queued.
      try {
        writeSync(2, `\n${note}`);
      } catch {
        // stderr is gone: nothing to tell.
      }
    },
  };
}
