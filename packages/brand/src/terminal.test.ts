import { PassThrough } from "node:stream";
import { describe, expect, test } from "vitest";
import { askYesNo, PLAIN_STYLE, showsColor, terminalStyle } from "./terminal.ts";

const ANSI = new RegExp(String.raw`\u001b\[[0-9;]*m`, "g");

describe("[A7.3.2.brand.terminal] the product's lines in a terminal", () => {
  test("colour only for a terminal that shows it: never in a pipe, with NO_COLOR or with TERM=dumb", () => {
    expect(showsColor(true, {})).toBe(true);
    expect(showsColor(false, {})).toBe(false);
    expect(showsColor(true, { NO_COLOR: "1" })).toBe(false);
    expect(showsColor(true, { NO_COLOR: "" })).toBe(true);
    expect(showsColor(true, { TERM: "dumb" })).toBe(false);
    expect(terminalStyle(false, {})).toBe(PLAIN_STYLE);
  });

  test("the words are the same with and without colour, and a command inside dim text stays set apart", () => {
    const style = terminalStyle(true, {});
    const line = style.dim(
      `To remove it: ${style.command("ttasks uninstall")}. It keeps your data.`,
    );
    expect(line.replace(ANSI, "")).toBe("To remove it: ttasks uninstall. It keeps your data.");
    // After the command, the rest of the line is dim again.
    expect(line).toContain("ttasks uninstall\u001b[22m\u001b[2m. It keeps");
    for (const say of [style.done, style.warn, style.fail, style.command]) {
      expect(say("TTasks").replace(ANSI, "")).toBe("TTasks");
    }
  });
});

describe("[A7.3.2.brand.ask] a yes-or-no question", () => {
  const asked = async (typed: string | undefined): Promise<boolean> => {
    const input = new PassThrough();
    const output = new PassThrough();
    const answer = askYesNo("Go on? [y/N] ", { input, output });
    if (typed === undefined) input.end();
    else input.write(typed);
    return answer;
  };

  test("y or yes is yes; anything else, and the end of input (Ctrl+D), is no", async () => {
    expect(await asked("y\n")).toBe(true);
    expect(await asked("Yes\n")).toBe(true);
    expect(await asked("\n")).toBe(false);
    expect(await asked("n\n")).toBe(false);
    expect(await asked(undefined)).toBe(false);
  });
});
