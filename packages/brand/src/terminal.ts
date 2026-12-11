// How the product's own lines look in a terminal: colour only where it has a job, in the terminal's
// own colours, so a light, a dark and a blue console each keep them readable. The words carry the
// meaning without it. Colour is on only for a terminal: never in a pipe, a file or a log, with
// NO_COLOR set, or with TERM=dumb. A terminal's lines are wrapped at 80 columns; a pipe's are
// whole. A question is asked one way everywhere (askYesNo).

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
  width: TEXT_WIDTH,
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
 * for any terminal.
 */
export function terminalStyle(
  terminal: boolean,
  env: Readonly<Record<string, string | undefined>>,
): TerminalStyle {
  if (showsColor(terminal, env)) return COLORED_STYLE;
  return terminal ? { ...PLAIN_STYLE, width: TEXT_WIDTH } : PLAIN_STYLE;
}

const ANSI = new RegExp(String.raw`\u001b\[[0-9;]*m`, "g");

/** How many columns a line takes: its colour codes take none. */
const columns = (text: string): number => text.replace(ANSI, "").length;

/**
 * Splits text into words for wrapping. A bracketed group (`[--task <ref>]`, `<id or name>`) is one
 * word, so a usage line never breaks inside one; a colour code's own bracket opens no group.
 */
const words = (text: string): string[] =>
  text.match(/(?:(?<!\u001b)\[[^\]\n]*\]|<[^>\n]*>|\S)+/gu) ?? [];

/**
 * `text` in lines of at most `width` columns: `lead` before the first line and `hang` before each
 * line after it, and the text's own indent kept on each. A word wider than the room, such as a long
 * path, stands whole on a line of its own.
 */
export function wrapText(lead: string, hang: string, text: string, width = TEXT_WIDTH): string[] {
  const indent = /^ */.exec(text)?.[0] ?? "";
  const lines: string[] = [];
  let line = lead + indent;
  let first = true;
  for (const word of words(text)) {
    if (!first && columns(line) + 1 + columns(word) > width) {
      lines.push(line);
      line = hang + indent + word;
    } else {
      line = first ? line + word : `${line} ${word}`;
    }
    first = false;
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
