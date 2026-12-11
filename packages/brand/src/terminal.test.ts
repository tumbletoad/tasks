import { PassThrough } from "node:stream";
import { describe, expect, test } from "vitest";
import {
  askYesNo,
  labelledRows,
  PLAIN_STYLE,
  showsColor,
  terminalStyle,
  wrapLine,
  wrapText,
} from "./terminal.ts";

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

describe("[A7.3.2.brand.wrap] a terminal's lines fit 80 columns", () => {
  const long = `when you sign in. To turn that off: ${"x".repeat(20)} service uninstall, said at length`;

  test("a terminal wraps a row under its column, a long word stands whole, and a pipe keeps it whole", () => {
    for (const style of [terminalStyle(true, {}), terminalStyle(true, { NO_COLOR: "1" })]) {
      const lines = labelledRows(style, [
        ["Starts", [long]],
        ["Empty", []],
      ]).map((line) => line.replace(ANSI, ""));
      expect(lines.length).toBeGreaterThan(1);
      expect(lines[0]).toMatch(/^ {2}Starts {5}when/);
      for (const line of lines.slice(1)) expect(line).toMatch(/^ {13}\S/);
      expect(lines.filter((line) => line.length > 80)).toEqual([]);
      expect(lines.join(" ").replace(/ +/g, " ")).toBe(`Starts ${long}`.replace(/^/, " "));
    }
    expect(wrapLine(terminalStyle(true, {}), "", "", `a ${"y".repeat(90)} b`)).toEqual([
      "a",
      "y".repeat(90),
      "b",
    ]);
    expect(labelledRows(terminalStyle(false, {}), [["Starts", [long]]])).toEqual([
      `  Starts     ${long}`,
    ]);
  });

  test("a bracketed group and a command are never broken, a colour code takes no column, and a terminal says its width", () => {
    const usage = `${"w".repeat(70)} [--task <ref>] <id or name>`;
    expect(wrapText("", "    ", usage)).toEqual([
      "w".repeat(70),
      "    [--task <ref>] <id or name>",
    ]);
    // A command stays whole to the end of its clause, by its name or a path to it.
    const told = `${"x".repeat(40)} run ttasks log M-1 <text>. Or ~/.local/bin/ttasks reopen M-1.`;
    expect(wrapText("", "", told, 60)).toEqual([
      "x".repeat(40) + " run",
      "ttasks log M-1 <text>. Or ~/.local/bin/ttasks reopen M-1.",
    ]);
    expect(terminalStyle(true, {}, 60).width).toBe(60);
    expect(terminalStyle(true, {}).width).toBe(80);
    const dim = (text: string) => `\u001b[2m${text}\u001b[22m`;
    const said = wrapText("", "", `${dim("a".repeat(70))} b c [d]`);
    expect(said.map((line) => line.replace(ANSI, ""))).toEqual(["a".repeat(70) + " b c [d]"]);
  });
});
