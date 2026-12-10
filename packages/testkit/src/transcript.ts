// A transcript of what a run answered, kept in the repository and held to on later runs: the net
// under a change that must leave every answer as it was. A run with TTASKS_RECORD=1 writes its
// transcripts; any other run compares, line by line, and fails at the first line that differs
// with both lines in the failure. What differs from run to run without meaning anything (an ID's
// random body, a temporary folder) is normalised before a line is written or compared; a time is
// kept, unless the test names its key as one that a clock it does not pin gives. Fixture text only.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { expect } from "vitest";
import { scratchHome } from "./scratch-home.ts";

/** Whether this run writes its transcripts rather than holding to them. */
const RECORDING = process.env["TTASKS_RECORD"] === "1";

/** An ID: its prefix, then a 26-character body. */
const ID = /\b([a-z]{1,2})_[0-7][0-9a-hjkmnp-tv-z]{25}\b/gu;
/** An as_of: its epoch and seq stay, its incarnation's tag does not. */
const AS_OF = /\b(\d+)\.(\d+)\.[0-9a-z]{8}\b/gu;
/** A random token in an ID body's alphabet, as a generated request ID carries one. */
const BODY = /\b[0-9a-hjkmnp-tv-z]{26}\b/gu;
/** A launch's reference: `L`, four random symbols and their check. */
const REFERENCE = /\bL[0-9A-HJKMNP-TV-Z]{5}\b/gu;
/** A named folder and the path below it, up to a blank, a quote or a bracket. */
const BELOW = /<[a-z]+>[^\s"'`<>()]*/gu;

/**
 * Makes values of one run comparable with another's: each ID by its prefix and the order it was
 * first seen in (`t#1`, a launch's reference `L#1`), each of `paths` by its name, and the value of
 * each `unpinned` key by `<unpinned>`. One normaliser serves one transcript, so the order IDs are
 * first seen in is the transcript's.
 */
export class Normaliser {
  readonly #ids = new Map<string, string>();
  readonly #counts = new Map<string, number>();
  readonly #paths: [string, string][];
  readonly #unpinned: ReadonlySet<string>;

  /**
   * `paths`: each folder a run makes anew, by the name it is written as, also as a person reads it
   * under their home (`~/…`). What follows such a folder is written with `/`, as on every OS.
   * `unpinned`: the keys whose value a clock the test does not pin gives, such as a run's times.
   */
  constructor(paths: Readonly<Record<string, string>> = {}, unpinned: readonly string[] = []) {
    this.#unpinned = new Set(unpinned);
    const home = scratchHome();
    const spellings = Object.entries(paths).flatMap(([name, path]) => {
      const shown = path.startsWith(home) ? [`~${path.slice(home.length)}`] : [];
      return [path, ...shown].flatMap((p): [string, string][] => [
        [p, name],
        [p.replaceAll("\\", "/"), name],
        [JSON.stringify(p).slice(1, -1), name],
      ]);
    });
    // The longest first, so a folder inside another is named by its own name.
    this.#paths = spellings.sort((a, b) => b[0].length - a[0].length);
  }

  #id(id: string, prefix: string): string {
    const known = this.#ids.get(id);
    if (known !== undefined) return known;
    const n = (this.#counts.get(prefix) ?? 0) + 1;
    this.#counts.set(prefix, n);
    const named = `${prefix}#${String(n)}`;
    this.#ids.set(id, named);
    return named;
  }

  #text(text: string): string {
    let out = text;
    for (const [path, name] of this.#paths) out = out.replaceAll(path, `<${name}>`);
    return out
      .replace(BELOW, (path) => path.replace(/\\{1,2}/gu, "/"))
      .replace(ID, (id, prefix: string) => this.#id(id, prefix))
      .replace(BODY, (body) => this.#id(body, "id"))
      .replace(REFERENCE, (reference) => this.#id(reference, "L"))
      .replace(AS_OF, "$1.$2.<inc>");
  }

  /** `value` with its IDs, folders and unpinned times named. Keys keep their order. */
  value(value: unknown, key = ""): unknown {
    if (this.#unpinned.has(key) && value !== null && value !== undefined) return "<unpinned>";
    if (typeof value === "string") return this.#text(value);
    if (Array.isArray(value)) return value.map((v) => this.value(v));
    if (typeof value === "object" && value !== null) {
      return Object.fromEntries(
        Object.entries(value).map(([k, v]) => [this.#text(k), this.value(v, k)]),
      );
    }
    return value;
  }
}

/**
 * One transcript file: its lines as a run writes them, or held to the lines a recording run wrote.
 * `add` holds each line as it comes, so a failure names the first line that differs and what led
 * to it; `close` writes a recording, and holds that a compared run said every recorded line.
 */
export class Transcript {
  readonly #file: string;
  readonly #want: string[] | undefined;
  readonly #lines: string[] = [];

  /** `required`: a missing file fails a comparing run; else that run holds to nothing. */
  constructor(file: string, required: boolean) {
    this.#file = file;
    if (RECORDING) return;
    if (!existsSync(file)) {
      if (required) throw new Error(`No transcript at ${file}: record it with TTASKS_RECORD=1`);
      return;
    }
    this.#want = readFileSync(file, "utf8")
      .split("\n")
      .filter((line) => line !== "");
  }

  /** Whether this run holds to a recording. */
  get compares(): boolean {
    return this.#want !== undefined;
  }

  /** `meaning`: what a difference on this line says, when it says more than the line itself. */
  add(line: unknown, meaning?: string): void {
    const text = JSON.stringify(line);
    const at = this.#lines.length;
    this.#lines.push(text);
    if (this.#want === undefined) return;
    const want = this.#want[at];
    if (text === want) return;
    const where = `${this.#file}, line ${String(at + 1)}`;
    const why = meaning === undefined ? "" : `: ${meaning}`;
    const differs = `${where} differs from its recording${why}`;
    expect(line, differs).toEqual(
      want === undefined ? "<no more lines>" : (JSON.parse(want) as unknown),
    );
    // Equal as values, other as text: a key moved.
    expect(text, `${where}: the same values, in another order`).toBe(want);
  }

  close(): void {
    if (RECORDING) {
      mkdirSync(dirname(this.#file), { recursive: true });
      writeFileSync(this.#file, this.#lines.map((line) => `${line}\n`).join(""));
      return;
    }
    if (this.#want !== undefined) {
      expect(this.#lines.length, `${this.#file}: every recorded line said`).toBe(this.#want.length);
    }
  }
}
