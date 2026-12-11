// A fake TTAM Core (`ttam-core query`), built from one of TTAM's recorded conversations
// (fixtures/ttam/): it writes the recording's hello, answers the n-th request it serves with the
// recording's n-th snapshot (the last one again after that), after the `waiting` lines the recording
// wrote before it, and keeps TTAM's rules: one request served and one waiting, `busy` for a further
// one, the recorded errors for a line that is no request, `cached` for a `live` request without
// --live-usage or when the recording had usage queries off, no account of a provider that keeps no
// usage of its own (Antigravity, Cursor, Grok) without --live-usage, and exit 0 when its input ends
// or `end` comes, with no answer to a request still served. It runs as
// `node ttam.ts --conversation=<file> [--mode=<mode>] query [--live-usage]`.
//
// --mode makes it misbehave:
//   no_query     exits 2 at once, as a build that does not understand its arguments does
//   silent       writes no hello
//   not_hello    writes a snapshot line where the hello belongs
//   version=S,Q  its hello names schema version S and query version Q
//   busy         answers its first request with `busy`, then as usual
//   garbage      answers with a line that is no JSON
//   long         answers with a line of 9 MiB
//   bad_shape    answers with a snapshot whose `agents` is no list
//   slow=MS      every pass takes MS
//   stall        writes half an answer, then reads no input and writes nothing more
//   deaf         writes its hello, then reads no input and never ends by itself
//   die          writes half an answer, then exits 1
//   after_end    at its end writes one more answer and half a line before it exits
//   settling     answers every request with the recording's first snapshot, which is settling
//   no_agents    answers with snapshots that hold no agent
//   no_plans     answers with snapshots that hold no account's usage
//   reasons      answers with reasons on its accounts, in TTAM's own words: Grok's check turned
//                away with the time it asks again, Antigravity's sign-in expired, and the Codex
//                home `codex` signed in to the same account as `spare`
//   none         TTAM taken away: exits 1 without a line, at its start or at its next request,
//                so the next start finds no TTAM (the end-to-end world's `none`)
//   hold         stays where it is, before its hello or before an answer, until the mode is
//                another (--control), then goes on in that one: a test holds a state until it
//                has checked it
//
// --control=<file> holds the mode instead: read when it starts and again for each request it
// serves, so a test changes how a running fake answers. A file that cannot be read is no mode.
//
// --agents=<file> holds more of the snapshot, `{"homes": [...], "agents": [...]}` in TTAM's own
// shape (ttamAgent builds an agent): read again for each request, and added to the recording's
// homes and agents, so a test makes an agent whose session TTasks started appear and go.
//
// --home=ID:LABEL=PATH, repeated, adds a home as TTAM Core does: a home of the snapshot at the same
// path takes the label, and its agents and account with it; another is added under the ID
// ttamHomeId gives, with an account that reads as the provider's first one in the recording.
//
// --log=<file> gets a JSON line at the start with its PID, so a test can see that it is gone, and
// whether it got --live-usage and which homes; and one with each `get`'s ID and usage. Fixture data
// only. No fake outlives its test: it ends after --max-ms (default 120 s) whatever it does.
import { appendFileSync, readFileSync } from "node:fs";
import { ttamHomeId } from "./ttam-home.ts";

const options = new Map(
  process.argv
    .slice(2)
    .filter((arg) => arg.startsWith("--"))
    .map((arg) => {
      const at = arg.indexOf("=");
      return at === -1 ? [arg.slice(2), ""] : [arg.slice(2, at), arg.slice(at + 1)];
    }),
);
const control = options.get("control");
const extra = options.get("agents");
/** The mode now: what --control's file says, else --mode. */
function modeNow(): string {
  if (control === undefined) return options.get("mode") ?? "";
  try {
    return readFileSync(control, "utf8").trim();
  } catch {
    return "";
  }
}
const log = options.get("log");
const liveUsage = options.has("live-usage");
/** The homes given with --home, as TTAM reads them: the ID before the first colon. */
const given = process.argv
  .slice(2)
  .filter((arg) => arg.startsWith("--home="))
  .map((arg) => {
    const value = arg.slice("--home=".length);
    const colon = value.indexOf(":");
    const equals = value.indexOf("=", colon);
    return {
      provider: value.slice(0, colon),
      label: value.slice(colon + 1, equals),
      path: value.slice(equals + 1),
    };
  });
if (log !== undefined) {
  const homes = given.map((h) => `${h.provider}:${h.label}=${h.path}`);
  appendFileSync(log, `${JSON.stringify({ pid: process.pid, liveUsage, homes })}\n`);
}
setTimeout(() => process.exit(3), Number(options.get("max-ms") ?? "120000")).unref();

/** `hold`: waits until the mode is another, and returns that one. */
async function released(): Promise<string> {
  for (let now = modeNow(); ; now = modeNow()) {
    if (now !== "hold") return now;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

// Held before its hello it reads no request, and still ends with its input, as TTAM does.
const endHeld = (): void => process.exit(0);
process.stdin.once("end", endHeld);
process.stdin.resume();
const mode = await released();
process.stdin.off("end", endHeld);
if (mode === "none") process.exit(1);

const words = process.argv.slice(2).filter((arg) => !arg.startsWith("--"));
if (words.length !== 1 || words[0] !== "query" || mode === "no_query") {
  process.stderr.write("error: unrecognized subcommand\n");
  process.exit(2);
}

interface Entry {
  readonly from: "ttam" | "consumer";
  readonly line?: string;
}

const records = readFileSync(options.get("conversation") ?? "", "utf8")
  .split("\n")
  .filter((line) => line !== "")
  .map((line) => JSON.parse(line) as Entry);
const written = records.flatMap((r) =>
  r.from === "ttam" && r.line !== undefined ? [JSON.parse(r.line) as Record<string, unknown>] : [],
);
const hello = written.find((line) => line["type"] === "hello") ?? {};
const snapshots = written.filter((line) => line["type"] === "snapshot");
/** Per snapshot, the `waiting` lines the recording wrote before it. */
const waits = snapshots.map((snapshot) => {
  const at = written.indexOf(snapshot);
  const from = written.findLastIndex((line, i) => i < at && line["type"] === "snapshot") + 1;
  return written.slice(from, at).filter((line) => line["type"] === "waiting");
});
// Usage queries are off without --live-usage, or when the recording's own configuration had them
// off: a `live` request got `cached`.
const asked = new Map<unknown, unknown>();
for (const r of records) {
  if (r.from !== "consumer" || r.line === undefined) continue;
  try {
    const request = JSON.parse(r.line) as Record<string, unknown>;
    asked.set(request["id"], request["usage"]);
  } catch {
    // The recording's line that is no JSON.
  }
}
const usageOff =
  !liveUsage || snapshots.some((s) => asked.get(s["id"]) === "live" && s["usage"] === "cached");

const write = (value: unknown): void => {
  process.stdout.write(`${JSON.stringify(value)}\n`);
};
const half = (value: unknown): void => {
  const text = JSON.stringify(value);
  process.stdout.write(text.slice(0, Math.floor(text.length / 2)));
};

let served = 0;
let busyOnce = mode === "busy";
let ended = false;

/** What --agents' file adds now: none when it cannot be read. */
function added(): { homes: unknown[]; agents: unknown[] } {
  if (extra === undefined) return { homes: [], agents: [] };
  try {
    const value = JSON.parse(readFileSync(extra, "utf8")) as { homes?: unknown; agents?: unknown };
    return {
      homes: Array.isArray(value.homes) ? value.homes : [],
      agents: Array.isArray(value.agents) ? value.agents : [],
    };
  } catch {
    return { homes: [], agents: [] };
  }
}

/** The `waiting` lines of the answer `answer` gives next, for request `id`. */
function waitsFor(id: number, now = mode): Record<string, unknown>[] {
  const index = now === "settling" ? 0 : Math.min(served, snapshots.length - 1);
  return (waits[index] ?? []).map((line) => ({ ...line, id }));
}

/** The providers whose apps save their plan usage, which TTAM Core reads without asking. */
const SAVES_USAGE = new Set<unknown>(["claude", "codex"]);

function answer(id: number, usage: "cached" | "live", now = mode): Record<string, unknown> {
  const recorded =
    (now === "settling" ? snapshots[0] : snapshots[Math.min(served, snapshots.length - 1)]) ?? {};
  served += 1;
  const line: Record<string, unknown> = { ...recorded, id, usage: usageOff ? "cached" : usage };
  const more = added();
  if (more.homes.length > 0 || more.agents.length > 0) {
    const snapshot = recorded["snapshot"] as { homes: unknown[]; agents: unknown[] };
    line["snapshot"] = {
      ...snapshot,
      homes: [...snapshot.homes, ...more.homes],
      agents: [...snapshot.agents, ...more.agents],
    };
  }
  if (given.length > 0) line["snapshot"] = withGiven(line["snapshot"] as Record<string, unknown>);
  if (!liveUsage) {
    const snapshot = line["snapshot"] as { account_usage: { provider: unknown }[] };
    line["snapshot"] = {
      ...snapshot,
      account_usage: snapshot.account_usage.filter((a) => SAVES_USAGE.has(a.provider)),
    };
  }
  if (now === "bad_shape") {
    line["snapshot"] = { ...(line["snapshot"] as object), agents: {} };
  } else if (now === "no_agents") {
    line["snapshot"] = { ...(line["snapshot"] as object), agents: [] };
  } else if (now === "no_plans") {
    line["snapshot"] = { ...(line["snapshot"] as object), account_usage: [] };
  } else if (now === "reasons") {
    line["snapshot"] = withReasons(line["snapshot"] as Record<string, unknown>);
  }
  return line;
}

/** The snapshot with the homes given (--home), as TTAM Core lists them. */
function withGiven(snapshot: Record<string, unknown>): Record<string, unknown> {
  type Row = Record<string, unknown>;
  const homes = [...(snapshot["homes"] as Row[])];
  const accounts = [...(snapshot["account_usage"] as Row[])];
  const labels = new Map<unknown, string>();
  for (const home of given) {
    const found = homes.findIndex((h) => h["path"] === home.path);
    if (found !== -1) {
      const id = homes[found]?.["id"];
      homes[found] = { ...homes[found], label: home.label };
      labels.set(id, home.label);
      continue;
    }
    const id = ttamHomeId(home.provider, home.path);
    homes.push({ id, provider: home.provider, label: home.label, path: home.path, present: true });
    labels.set(id, home.label);
    const like = accounts.find((a) => a["provider"] === home.provider);
    if (like !== undefined) accounts.push({ ...like, home_id: id, same_account: null });
  }
  const relabel = (row: Row): Row => {
    const label = labels.get(row["home_id"]);
    return label === undefined ? row : { ...row, profile: label };
  };
  return {
    ...snapshot,
    homes,
    agents: (snapshot["agents"] as Row[]).map(relabel),
    account_usage: accounts.map(relabel),
  };
}

/** `reasons`: the snapshot with the reasons its mode names. */
function withReasons(snapshot: Record<string, unknown>): Record<string, unknown> {
  type Account = Record<string, unknown> & { status: Record<string, unknown> };
  const captured = snapshot["captured_at_ms"] as number;
  const accounts = snapshot["account_usage"] as Account[];
  const spare = accounts.find((a) => a["profile"] === "spare")?.["home_id"] ?? null;
  return {
    ...snapshot,
    account_usage: accounts.map((a): Account => {
      if (a["provider"] === "grok") {
        return {
          ...a,
          status: {
            ...a.status,
            error: "Grok's billing service turned the request away (a rate limit).",
            retry_at_ms: captured + 30 * 60_000,
          },
        };
      }
      if (a["provider"] === "antigravity") {
        return {
          ...a,
          windows: [],
          observed_at_ms: null,
          status: {
            ...a.status,
            unavailable:
              "Sign-in expired: start Antigravity. Any Antigravity launch renews the saved sign-in, agy models among them, without a model turn.",
            unusable_sign_in: "expired",
          },
        };
      }
      if (a["profile"] === "spare" || a["profile"] === "codex") {
        return { ...a, same_account: spare };
      }
      return a;
    }),
  };
}

interface Request {
  readonly id: number;
  readonly usage: "cached" | "live";
}

let serving: Request | undefined;
let waiting: Request | undefined;

function serve(request: Request): void {
  serving = request;
  void released().then((now) => {
    if (!ended) pass(request, now);
  });
}

function pass(request: Request, now: string): void {
  if (now === "none") process.exit(1);
  const passMs = now.startsWith("slow=") ? Number(now.slice(5)) : 10;
  setTimeout(() => {
    if (ended) return;
    for (const wait of waitsFor(request.id, now)) write(wait);
    const line = answer(request.id, request.usage, now);
    if (now === "garbage") process.stdout.write("this is not json\n");
    else if (now === "long") process.stdout.write(`"${"x".repeat(9 * 1024 * 1024)}"\n`);
    else if (now === "stall") {
      half(line);
      deafen();
      return;
    } else if (now === "die") {
      half(line);
      process.exit(1);
    } else write(line);
    serving = undefined;
    const next = waiting;
    waiting = undefined;
    if (next !== undefined) serve(next);
  }, passMs);
}

function request(text: string): void {
  if (text.trim() === "") return;
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    write({ id: null, type: "error", code: "bad_json" });
    return;
  }
  const r = (typeof value === "object" && value !== null ? value : {}) as Record<string, unknown>;
  const id = Number.isSafeInteger(r["id"]) ? (r["id"] as number) : null;
  if (r["type"] === "end") {
    end();
    return;
  }
  if (typeof r["type"] !== "string") {
    write({ id, type: "error", code: "bad_request" });
    return;
  }
  if (r["type"] !== "get") {
    write({ id, type: "error", code: "unknown_type" });
    return;
  }
  const usage = r["usage"] ?? "cached";
  if (id === null || (usage !== "cached" && usage !== "live")) {
    write({ id, type: "error", code: "bad_request" });
    return;
  }
  if (log !== undefined)
    appendFileSync(
      log,
      `${JSON.stringify({ pid: process.pid, get: id, usage })}
`,
    );
  if (busyOnce || (serving !== undefined && waiting !== undefined)) {
    busyOnce = false;
    write({ id, type: "error", code: "busy" });
    return;
  }
  if (serving === undefined) serve({ id, usage });
  else waiting = { id, usage };
}

function end(): void {
  if (ended) return;
  ended = true;
  if (mode === "after_end") {
    write(answer(0, "cached"));
    half(answer(0, "cached"));
  }
  process.stdout.write("", () => process.exit(0));
}

/** Reads nothing more and stays: only a kill ends it. */
function deafen(): void {
  process.stdin.pause();
  process.stdin.removeAllListeners("data");
  process.stdin.removeAllListeners("end");
  setInterval(() => undefined, 60_000);
}

if (mode === "not_hello") write(snapshots[0]);
else if (mode.startsWith("version=")) {
  const [schema, query] = mode.slice(8).split(",").map(Number);
  write({ ...hello, schema_version: schema, query_version: query });
} else if (mode !== "silent") write(hello);

if (mode === "deaf") deafen();
else {
  let buffered = "";
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (chunk: string) => {
    buffered += chunk;
    for (let at = buffered.indexOf("\n"); at !== -1; at = buffered.indexOf("\n")) {
      const line = buffered.slice(0, at);
      buffered = buffered.slice(at + 1);
      if (!ended) request(line);
    }
  });
  process.stdin.on("end", end);
}
