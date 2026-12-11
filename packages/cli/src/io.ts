// What the CLI touches of its process, as one value: the real process in bin.ts, a recording in
// tests. Output for people goes to stdout, diagnostics to stderr.
import { isAgentMarker } from "@ttasks/bridge/protocol";
import { AppError } from "@ttasks/contracts";
import { homeFolder, hostFacts, shownPath } from "@ttasks/service/paths";

/** Whether this command runs in an agent's shell: an agent marker in the environment. */
export const agentShell = (io: Pick<Io, "env">): boolean =>
  Object.entries(io.env).some(([n, v]) => v !== undefined && isAgentMarker(n));

/**
 * Whether a person runs this command, as the service will class the connection: no agent marker in
 * the environment, and a terminal on at least one standard stream.
 */
export function personAtTerminal(io: Pick<Io, "env" | "tty">): boolean {
  return !agentShell(io) && (io.tty.stdin || io.tty.stdout || io.tty.stderr);
}

/** The folder the command runs in, for a command that needs it: one sentence when it is gone. */
export function currentFolder(io: Pick<Io, "cwd">): string {
  if (io.cwd !== undefined) return io.cwd;
  throw new AppError({
    code: "not_found",
    message: "The folder you are in no longer exists.",
    hint: "Go to another folder and run the command again.",
    data: { reason: "cwd_gone" },
  });
}

/** The person's home folder, or undefined when it cannot be read. */
export function homeOf(io: Pick<Io, "env" | "platform">): string | undefined {
  try {
    return homeFolder(hostFacts(io.env, io.platform));
  } catch {
    return undefined;
  }
}

/** A folder as the person reads it: the home folder as `~`. */
export function shownFolder(io: Pick<Io, "env" | "platform">): (folder: string) => string {
  const home = homeOf(io);
  return (folder) => shownPath(io.platform, home, folder);
}

/** Where a helper program runs: the current folder, or the home folder once that is gone. */
export const helperFolder = (io: Pick<Io, "cwd" | "env" | "platform">): string =>
  io.cwd ?? homeFolder(hostFacts(io.env, io.platform));

export interface Io {
  readonly argv: readonly string[];
  readonly env: Readonly<Record<string, string | undefined>>;
  /** The folder the command runs in; undefined once it was removed. */
  readonly cwd: string | undefined;
  readonly platform: NodeJS.Platform;
  /**
   * Which standard streams are terminals. The service decides the connection's class from it: a
   * person when any one is, so output piped or redirected still counts as theirs.
   */
  readonly tty: { readonly stdin: boolean; readonly stdout: boolean; readonly stderr: boolean };
  /** How wide the person's terminal is, when it says: their lines wrap there. */
  readonly columns?: number;
  readonly pid: number;
  stdout(text: string): void;
  stderr(text: string): void;
  /** All of stdin, as text, read once. */
  readStdin(): Promise<string>;
  /**
   * Asks the person a yes-or-no question on the terminal: the question on stderr, the answer from
   * stdin. Absent when stdin is no terminal, where no one can answer.
   */
  readonly ask?: (question: string) => Promise<boolean>;
  /**
   * What to print on stderr if the person presses Ctrl+C from now on, or undefined for nothing: a
   * write that may already have gone through says how to retry it without doing it twice.
   */
  readonly onInterrupt?: (note: string | undefined) => void;
  /** A file's text (`--input <file>`). */
  readFile(path: string): Promise<string>;
}
