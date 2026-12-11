// How the product's own lines look in a terminal: colour only where it has a job, in the terminal's
// own colours, so a light, a dark and a blue console each keep them readable. The words carry the
// meaning without it. Colour is on only for a terminal: never in a pipe, a file or a log, with
// NO_COLOR set, or with TERM=dumb. A terminal's lines are wrapped at its width, 80 columns when it
// does not say; a pipe's are whole. A question is asked one way everywhere (askYesNo).
import { CLI_NAME } from "./index.ts";

export interface TerminalStyle {
  /** What was done: the result a person came for. */
  readonly done: (text: string) => string;
  /** Something a person should know that did not go as planned. */
  readonly warn: (text: string) => string;
  /** What failed. */
  readonly fail: (text: string) => string;
  /** What is secondary: paths, labels, the build. A command inside it stays set apart. */
  readonly dim: (text: string) => string;
  /** A command a person can type. */
  readonly command: (text: string) => string;
  /** The columns a line is wrapped at: a terminal's; none for a pipe, a file or a log. */
  readonly width?: number;
}

const ESC = "\u001b[";
/** Ends bold and dim alike. */
const NORMAL = `${ESC}22m`;

const plain = (text: string): string => text;

export const PLAIN_STYLE: TerminalStyle = {
  done: plain,
  warn: plain,
  fail: plain,
  dim: plain,
  command: plain,
};

/** The width the product lays its lines out for: a terminal's narrowest common width. */
export const TEXT_WIDTH = 80;

const COLORED_STYLE: TerminalStyle = {
  done: (text) => `${ESC}32m${text}${ESC}39m`,
  warn: (text) => `${ESC}33m${text}${ESC}39m`,
  fail: (text) => `${ESC}31m${text}${ESC}39m`,
  dim: (text) => `${ESC}2m${text.replaceAll(NORMAL, `${NORMAL}${ESC}2m`)}${NORMAL}`,
  command: (text) => `${NORMAL}${ESC}1m${text}${NORMAL}`,
};

/** Whether a stream shows colour: a terminal, without NO_COLOR, whose TERM is not dumb. */
export function showsColor(
  terminal: boolean,
  env: Readonly<Record<string, string | undefined>>,
): boolean {
  return terminal && (env["NO_COLOR"] ?? "") === "" && env["TERM"] !== "dumb";
}

/**
 * The style for a stream: coloured for a terminal that shows colour, else the words alone, wrapped
 * at the terminal's `columns` for any terminal.
 */
export function terminalStyle(
  terminal: boolean,
  env: Readonly<Record<string, string | undefined>>,
  columns?: number,
): TerminalStyle {
  if (!terminal) return PLAIN_STYLE;
  const width = columns !== undefined && columns > 0 ? columns : TEXT_WIDTH;
  return { ...(showsColor(terminal, env) ? COLORED_STYLE : PLAIN_STYLE), width };
}

const ANSI = new RegExp(String.raw`\u001b\[[0-9;]*m`, "g");

/** How many columns a line takes: its colour codes take none. */
const columns = (text: string): number => text.replace(ANSI, "").length;

/** The command, by its name or a path to it, opening a command a person may paste. */
const COMMAND = new RegExp(`^\`?(?:\\S*[/\\\\])?${CLI_NAME}(?:\\.exe)?$`, "u");
/** A word of prose, or a command's subcommand or a flag's value: lowercase letters alone. */
const PLAIN = /^[a-z]+$/u;

/**
 * A word. A bracketed group (`[--task <ref>]`, `<id or name>`) is one, so a usage line never breaks
 * inside one; a colour code's own bracket opens no group.
 */
const WORD = new RegExp(String.raw`(?:(?<!\u001b)\[[^\]\n]*\]|<[^>\n]*>|\S)+`, "gu");

/**
 * Text as groups of words that stay together on a line. A command is one group, so a person pastes
 * it whole (half of one, pasted, would run): its name, at most two subcommands, then its arguments,
 * a plain word only as a flag's value, up to the end of its clause.
 */
function groups(text: string): string[][] {
  const split = text.match(WORD) ?? [];
  const out: string[][] = [];
  /** The command being read: its subcommands so far, and whether its last word was a flag. */
  let command: { group: string[]; subcommands: number; flag: boolean; args: boolean } | undefined;
  for (const word of split) {
    const plain = word.replace(ANSI, "");
    const bare = plain.replace(/[`.,;:)]+$/u, "");
    if (command !== undefined) {
      if (!PLAIN.test(bare)) {
        command.flag = bare.startsWith("-");
        command.args = true;
      } else if (command.flag) {
        command.flag = false;
      } else if (!command.args && command.subcommands < 2) {
        command.subcommands += 1;
      } else {
        command = undefined;
      }
    }
    if (command === undefined) {
      const group = [word];
      out.push(group);
      if (COMMAND.test(plain)) command = { group, subcommands: 0, flag: false, args: false };
    } else {
      command.group.push(word);
    }
    if (command !== undefined && /[`.,;:)]$/u.test(plain) && !COMMAND.test(plain)) {
      command = undefined;
    }
  }
  return out;
}

/**
 * `text` in lines of at most `width` columns: `lead` before the first line and `hang` before each
 * line after it, and the text's own indent kept on each. A group too wide for a line is set word by
 * word, and a word wider than the room, such as a long path, stands whole on a line of its own.
 */
export function wrapText(lead: string, hang: string, text: string, width = TEXT_WIDTH): string[] {
  const indent = /^ */.exec(text)?.[0] ?? "";
  const room = width - columns(hang + indent);
  const lines: string[] = [];
  let line = lead + indent;
  let first = true;
  for (const group of groups(text)) {
    const whole = group.join(" ");
    for (const word of columns(whole) <= room ? [whole] : group) {
      if (!first && columns(line) + 1 + columns(word) > width) {
        lines.push(line);
        line = hang + indent + word;
      } else {
        line = first ? line + word : `${line} ${word}`;
      }
      first = false;
    }
  }
  lines.push(line);
  return lines;
}

/** One line of words as `style` lays it out: wrapped at its width (wrapText), or whole in a pipe. */
export function wrapLine(style: TerminalStyle, lead: string, hang: string, text: string): string[] {
  return wrapText(lead, hang, text, style.width ?? Infinity);
}

/**
 * Labelled rows, as the install and the uninstall say what they did: each label once, dim, in a
 * column beside its first line, every line wrapped under the column. A row without lines is left
 * out.
 */
export function labelledRows(
  style: TerminalStyle,
  rows: readonly (readonly [string, readonly string[]])[],
): string[] {
  const hang = " ".repeat(13);
  return rows.flatMap(([label, lines]) =>
    lines.flatMap((line, n) =>
      wrapLine(style, n === 0 ? `  ${style.dim(label.padEnd(9))}  ` : hang, hang, line),
    ),
  );
}

/**
 * A yes-or-no question at the terminal, on stderr so output piped elsewhere stays clean. No is the
 * default, and the end of input (Ctrl+D) answers it too. Ctrl+C ends the command as anywhere
 * else: the terminal hands it to the question, which passes it on to the process.
 */
export async function askYesNo(
  question: string,
  streams: { input: NodeJS.ReadableStream; output: NodeJS.WritableStream } = {
    input: process.stdin,
    output: process.stderr,
  },
): Promise<boolean> {
  const { createInterface } = await import("node:readline");
  return new Promise((resolve) => {
    const rl = createInterface(streams);
    let answered = false;
    rl.once("close", () => {
      if (answered) return;
      streams.output.write("\n");
      resolve(false);
    });
    rl.on("SIGINT", () => {
      rl.close();
      process.emit("SIGINT", "SIGINT");
    });
    rl.question(question, (answer) => {
      answered = true;
      rl.close();
      resolve(/^(y|yes)$/i.test(answer.trim()));
    });
  });
}
