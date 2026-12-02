// How the product's own lines look in a terminal: colour only where it has a job, in the terminal's
// own colours, so a light, a dark and a blue console each keep them readable. The words carry the
// meaning without it. Colour is on only for a terminal: never in a pipe, a file or a log, with
// NO_COLOR set, or with TERM=dumb.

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

/** The style for a stream: coloured for a terminal that shows colour, else the words alone. */
export function terminalStyle(
  terminal: boolean,
  env: Readonly<Record<string, string | undefined>>,
): TerminalStyle {
  return showsColor(terminal, env) ? COLORED_STYLE : PLAIN_STYLE;
}
