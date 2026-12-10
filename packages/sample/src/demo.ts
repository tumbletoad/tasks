// The demo space: the product as it is meant to be used, for the site's pictures and for trying it.
// One invented person, Maren Holt, an independent developer, with a week of believable work: the
// web shop she builds for two bookshops, her own studio, and home. Every word is written by hand.
// Its dates hang on the local day it is made: the week before it is history, and so is that day's
// morning once it has passed, so no routine reads as missed. Due dates fall around it, so a picture
// taken on any day looks current. The same day after its morning gives the same space.
//
// Every row comes from a request through the tree's writer, as the person, an agent, a routine's
// claim or the page sends it, in the order of the week.
import { Readable } from "node:stream";
import {
  newId,
  receiveFile,
  type Credential,
  type Id,
  type MachineInfo,
  type RunResultRow,
  type WriteResult,
} from "@ttasks/storage";
import { DEMO_FOLDER } from "@ttasks/brand";
import { buildSpace, Builder, type SeededSpace } from "./builder.ts";
import { Rng } from "./rng.ts";
import { CHECKOUT_JPEG } from "./demo-picture.ts";

/** The demo's person, space and machine. */
export const DEMO = {
  name: "Maren",
  folder: DEMO_FOLDER,
  owner: "Maren Holt",
  machine: { name: "maren-laptop", os: "macos" },
} as const;

/** What the pictures of the demo open: its rows by their titles, and a word to search for. */
export const DEMO_TITLES = {
  space: DEMO.name,
  project: "Wrenfield Books",
  page: "How the shop takes payments",
  answered: "Fix the checkout on small phones",
  asking: "Stop preorders showing as sold out",
  routine: "Read the morning's mail",
  search: "till",
} as const;

/**
 * The model names the demo's runs ran on: stand-ins a visitor reads as models, which name no real
 * model that ages.
 */
export const DEMO_MODELS = { codex: "orbit-5", claude: "quill-4" } as const;

export interface DemoOptions {
  /** The instant the demo is made: its history ends before it. Default: now. */
  now?: number;
  /** IDs of its own for the space and its first actors, from the OS, as a person's space has. */
  fresh?: boolean;
  /** The app version written into space.json. */
  appVersion?: string;
  /** The space's authority machine, as far as given. */
  machine?: Partial<MachineInfo>;
}

/** Builds the demo at `<spacesRoot>/maren` (`DEMO.folder`), which must not exist yet. */
export async function seedDemo(
  spacesRoot: string,
  options: DemoOptions = {},
): Promise<SeededSpace> {
  return buildSpace(spacesRoot, DEMO.folder, (folder) => fill(folder, options));
}

const MINUTE = 60_000;

/** The local calendar of the day the demo is made. */
class Calendar {
  readonly #y: number;
  readonly #m: number;
  readonly #d: number;

  constructor(now: number) {
    const day = new Date(now);
    this.#y = day.getFullYear();
    this.#m = day.getMonth();
    this.#d = day.getDate();
  }

  /** The local instant `days` after the day it is made, at `time` (HH:MM). */
  at(days: number, time: string): number {
    const [h, min] = time.split(":").map(Number);
    return new Date(this.#y, this.#m, this.#d + days, h ?? 0, min ?? 0).getTime();
  }

  /** The local date `days` after the day it is made, as YYYY-MM-DD. */
  date(days: number): string {
    const day = new Date(this.#y, this.#m, this.#d + days);
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${String(day.getFullYear())}-${pad(day.getMonth() + 1)}-${pad(day.getDate())}`;
  }

  /** The weekday of the day `days` after it, as a schedule names it (MO … SU). */
  weekday(days: number): string {
    const day = new Date(this.#y, this.#m, this.#d + days).getDay();
    return ["SU", "MO", "TU", "WE", "TH", "FR", "SA"][day] ?? "MO";
  }
}

async function fill(folder: string, options: DemoOptions): Promise<Omit<SeededSpace, "folder">> {
  const now = options.now ?? Date.now();
  const cal = new Calendar(now);
  const rng = new Rng(`demo:${cal.date(0)}`);
  const drawn = newId("m", (bytes) => {
    rng.fill(bytes);
  });
  const os = options.machine?.os ?? DEMO.machine.os;
  const b = await Builder.open(folder, {
    name: DEMO.name,
    owner: DEMO.owner,
    refPrefix: "M",
    machine: {
      id: options.machine?.id ?? drawn,
      name: options.machine?.name ?? DEMO.machine.name,
      os,
    },
    start: cal.at(-21, "09:00"),
    rng,
    fresh: options.fresh === true,
    appVersion: options.appVersion,
    scope: "maren",
    // Requests sent one after another are a minute apart.
    tick: (builder) => {
      builder.now += MINUTE;
    },
  });
  try {
    const picture = await receiveFile(b.folder, Readable.from([CHECKOUT_JPEG]));
    new Week(b, cal, now, picture).play();
    return b.close();
  } catch (error) {
    b.abandon();
    throw error;
  }
}

/** A task as the demo writes it: its words, with `{key}` for the reference of another row. */
interface TaskWords {
  title: string;
  brief?: string;
  description?: string;
  status?: "open" | "blocked" | "review" | "backlog";
  priority?: 1 | 2 | 3;
  effort?: "XS" | "S" | "M" | "L";
  /** Due this many days after the day it is made. */
  due?: number;
  /** Starred since this many days after the day it is made. */
  star?: number;
  blockedOn?: string;
  /** In the Inbox, not yet sorted. */
  inbox?: true;
  /** What it came from: a mail, as an agent files one. */
  sources?: Record<string, unknown>[];
}

/** A background run as the demo writes it. */
interface RunWords {
  task: string;
  agent: "claude" | "codex";
  request: string;
  effort: string;
  /** When it starts, and how many minutes it works. */
  at: number;
  minutes: number;
  /** What the agent writes while it works, at `at` plus the minutes given. */
  work?: (as: Credential, minute: (m: number) => void) => void;
  /** Its answer, or the question it stops with. */
  answer?: string | (() => string);
  question?: string;
  permission?: "full-access" | "auto-edit" | "read-only";
}

/** A file received into the space's store, not yet published. */
type Received = Awaited<ReturnType<typeof receiveFile>>;

const ADAPTER = { claude: "claude-print", codex: "codex" } as const;

const LIMITS = { max_turns: 50 };

/** The demo's week, request by request. */
class Week {
  readonly #b: Builder;
  readonly #cal: Calendar;
  readonly #now: number;
  readonly #ids = new Map<string, string>();
  readonly #refs = new Map<string, string>();
  #pid = 40_210;
  #claude!: Credential;
  #codex!: Credential;

  readonly #screenshot: Received;

  constructor(b: Builder, cal: Calendar, now: number, picture: Received) {
    this.#b = b;
    this.#screenshot = picture;
    this.#cal = cal;
    this.#now = now;
  }

  /** A request that saw everything before it: the demo is the space's one writer. */
  #send(by: Credential, sent: Parameters<Builder["send"]>[1]): WriteResult {
    return this.#b.send(by, sent, true);
  }

  /** The ID of a row the demo made, by its key. */
  id(key: string): string {
    const id = this.#ids.get(key);
    if (id === undefined) throw new Error(`the demo has no row ${key}`);
    return id;
  }

  /** Text with each `{key}` replaced by that row's reference. */
  words(text: string): string {
    return text.replace(/\{([a-z-]+)\}/gu, (_, key: string) => {
      const ref = this.#refs.get(key);
      if (ref === undefined) throw new Error(`the demo has no reference ${key}`);
      return ref;
    });
  }

  /** Moves the clock to `days` after the day it is made, at `time`. */
  at(days: number, time: string): void {
    const to = this.#cal.at(days, time);
    // The writer's clock only goes forward.
    this.#b.now = Math.max(this.#b.now, to - MINUTE);
  }

  #remember(key: string, id: string, table: "tasks" | "pages"): void {
    if (this.#ids.has(key)) throw new Error(`the demo has two rows ${key}`);
    this.#ids.set(key, id);
    const ref = this.#b.conn.prepare(`SELECT ref FROM ${table} WHERE id = $id`).get({ id })?.[
      "ref"
    ];
    this.#refs.set(key, `M-${String(ref)}`);
  }

  project(key: string, title: string, brief: string, under?: string): void {
    const id = this.#b.id("p");
    this.#send(this.#b.human, {
      command: "project.make",
      input: { id, title, brief, ...(under === undefined ? {} : { under: this.id(under) }) },
    });
    this.#ids.set(key, id);
  }

  /** Tasks under `under` (a project's key, or the space), made by one request of `by`. */
  tasks(by: Credential, under: string | undefined, list: Record<string, TaskWords>): void {
    const made = Object.entries(list).map(([key, t]) => ({ key, id: this.#b.id("t"), t }));
    this.#send(by, {
      command: "tasks.add",
      input: {
        tasks: made.map(({ id, t }) => ({
          id,
          title: t.title,
          ...(t.brief === undefined ? {} : { brief: this.words(t.brief) }),
          ...(t.description === undefined ? {} : { description: this.words(t.description) }),
          ...(t.inbox === true ? { inbox: true } : { status: t.status ?? "open" }),
          ...(t.priority === undefined ? {} : { priority: t.priority }),
          ...(t.effort === undefined ? {} : { effort: t.effort }),
          ...(t.due === undefined ? {} : { due: { date: this.#cal.date(this.#workday(t.due)) } }),
          ...(t.star === undefined ? {} : { focus: this.#cal.date(t.star) }),
          ...(t.blockedOn === undefined ? {} : { blocked_on: t.blockedOn }),
          ...(t.sources === undefined ? {} : { sources: t.sources }),
          ...(under === undefined ? {} : { under: this.id(under) }),
        })),
      },
    });
    for (const { key, id } of made) this.#remember(key, id, "tasks");
  }

  set(by: Credential, task: string, set: Record<string, unknown>, run?: Id<"ru">): void {
    for (const field of ["brief", "description"]) {
      const text = set[field];
      if (typeof text === "string") set[field] = this.words(text);
    }
    this.#send(this.#as(by, run), {
      command: "task.patch",
      input: { task: this.words(`{${task}}`), set },
    });
  }

  /** A note of the person's, or an agent's log entry of `kind`. */
  note(by: Credential, task: string, body: string, more: Record<string, unknown> = {}): void {
    this.#b.now += MINUTE;
    this.#b.note(by, this.id(task), { body: this.words(body), ...more }, this.#b.id("op").slice(3));
  }

  page(by: Credential, key: string, on: string, title: string, brief: string, body: string): void {
    const id = this.#b.id("pg");
    this.#send(by, {
      command: "page.create",
      input: { id, on: this.id(on), title, brief, body: this.words(body) },
    });
    this.#remember(key, id, "pages");
  }

  /** A due date ahead that falls on a weekend moves to the Monday after it. */
  #workday(days: number): number {
    if (days <= 0) return days;
    const weekday = this.#cal.weekday(days);
    return weekday === "SA" ? days + 2 : weekday === "SU" ? days + 1 : days;
  }

  /** A source on a project or a task. */
  source(by: Credential, on: string, source: Record<string, unknown>, brief?: string): void {
    this.#send(by, {
      command: "source.add",
      input: { on: this.id(on), source, ...(brief === undefined ? {} : { brief }) },
    });
  }

  complete(by: Credential, task: string, outcome?: string, run?: Id<"ru">): void {
    const as = this.#as(by, run);
    this.#send(as, { command: "task.complete", input: { task: this.id(task) } });
    if (outcome !== undefined) {
      this.#send(as, {
        command: "task.wrap_up",
        input: { task: this.id(task), outcome: this.words(outcome) },
      });
    }
  }

  /** The credential of an agent at work in a run: what it writes names the run. */
  #as(by: Credential, run: Id<"ru"> | undefined): Credential {
    return run === undefined ? by : { ...by, run_id: run };
  }

  /** A background run the person starts from the task's window, from its queue to its end. */
  run(r: RunWords): Id<"ru"> {
    const b = this.#b;
    b.now = Math.max(b.now, r.at - MINUTE);
    const run = b.page("run.create", {
      task: this.id(r.task),
      instance: r.agent,
      adapter: ADAPTER[r.agent],
      folder: null,
      request: this.words(r.request),
      brief_hash: (r.agent === "claude" ? "4e7a1c90" : "b21d6f38").repeat(8),
      permission: r.permission ?? "full-access",
      limits: LIMITS,
      model: DEMO_MODELS[r.agent],
      effort: r.effort,
    }) as Id<"ru">;
    this.#through(run, r);
    return run;
  }

  /** A run's way from the queue to its end, with what its agent writes while it works. */
  #through(run: Id<"ru">, r: RunWords): void {
    const b = this.#b;
    const started = b.now;
    this.#pid += 37;
    b.run(run, "queued", "starting");
    b.run(run, "starting", "running", { evidence: { pid: this.#pid, pid_started_at: b.now } });
    const as = { ...(r.agent === "claude" ? this.#claude : this.#codex), run_id: run };
    r.work?.(as, (m) => {
      b.now = Math.max(b.now, started + m * MINUTE);
    });
    b.now = Math.max(b.now, started + r.minutes * MINUTE);
    const asks = r.question !== undefined;
    const result: RunResultRow = {
      ok: !asks,
      outcome: asks ? "needs_input" : "success",
      exit_code: 0,
      signal: null,
      native_id: null,
      text: this.words(
        r.question ?? (typeof r.answer === "function" ? r.answer() : r.answer) ?? "",
      ),
      error: null,
      usage: { input_tokens: 21_400, cached_input_tokens: 15_800, output_tokens: 2_300 },
      app_tools: null,
      declined: 0,
      permission_denials: 0,
      duration_ms: r.minutes * MINUTE,
    };
    b.run(
      run,
      "running",
      asks ? "failed" : "succeeded",
      asks ? { reason: "needs_input" } : {},
      result,
    );
  }

  /** The routine's time at `days` 07:00: the service claims it, its agent works and marks it. */
  sweep(routine: string, days: number, minutes: number, work: (as: Credential) => string): void {
    this.routineRun(routine, "claude", days, "07:01", minutes, work);
  }

  /**
   * A time of an agent's routine: the service claims it a minute after it is due, and the agent
   * says what it did as the time's entry.
   */
  routineRun(
    routine: string,
    agent: RunWords["agent"],
    days: number,
    time: string,
    minutes: number,
    work: (as: Credential) => string,
  ): void {
    const b = this.#b;
    this.at(days, time);
    const claim = this.#send(
      { ...b.human, scope_id: "routines:maren", origin: "system" },
      {
        command: "routine.claim",
        input: {
          routine: this.id(routine),
          run: {
            adapter: ADAPTER[agent],
            folder: null,
            brief_hash: (agent === "claude" ? "9c03e5b7" : "5a1d0e62").repeat(8),
            permission: "read-only",
            limits: LIMITS,
          },
        },
      },
    );
    const run = (claim.results[0] as { id?: string } | undefined)?.id;
    const claimed = b.conn
      .prepare("SELECT id FROM runs WHERE node_id = $routine ORDER BY created_seq DESC LIMIT 1")
      .get({ routine: this.id(routine) })?.["id"];
    const id = String(run ?? claimed) as Id<"ru">;
    let said = "";
    this.#through(id, {
      task: routine,
      agent,
      request: "",
      effort: "",
      at: b.now,
      minutes,
      work: (as) => {
        said = work(as);
        this.#send(as, {
          command: "routine.done",
          input: { routine: this.id(routine), run: id, note: this.words(said) },
        });
      },
      answer: () => said,
    });
  }

  /** The demo's week: the tree and its pages three weeks back, then day by day up to today. */
  play(): void {
    const b = this.#b;
    const me = b.human;
    const claude = (this.#claude = b.agent("claude"));
    this.#codex = b.agent("codex");
    const space = b.space;
    this.#ids.set("space", space);

    // Three weeks back: Maren sets up her space, its projects and their pages.
    this.#send(me, {
      commands: [
        {
          command: "node.set",
          input: {
            node: space,
            brief: "My work: the bookshops' web shop, my studio, and home",
            description:
              "I am an independent developer. Most weeks go to Wrenfield Books, the rest to my " +
              "own studio. Home is in here too, so one list holds everything.",
          },
        },
        {
          command: "node.instruct",
          input: {
            node: space,
            text: [
              "Write as you would to a colleague: plain and short.",
              "Put what you learn on the project it holds for, not on the task.",
              "When you finish, say what you changed and what is left to do.",
            ].join("\n"),
          },
        },
      ],
    });
    this.project(
      "wrenfield",
      DEMO_TITLES.project,
      "Two bookshops in town; I build and run their web shop",
    );
    this.project(
      "shop",
      "Web shop",
      "The catalogue, the checkout and the order mails",
      "wrenfield",
    );
    this.project(
      "sync",
      "Stock sync",
      "Both shops' stock from the till into the web shop",
      "wrenfield",
    );
    this.project("studio", "Studio", "My own business: invoices, taxes and the talk");
    this.project("talk", "Meetup talk", "Twenty minutes on handing work to agents", "studio");
    this.project("home", "Home", "The flat, the bike and the trip to Lisbon");
    this.project(
      "lisbon",
      "Trip to Lisbon",
      "Five days with Jonas; where we stay is still open",
      "home",
    );
    this.#send(me, {
      commands: [
        {
          command: "node.set",
          input: {
            node: this.id("wrenfield"),
            description:
              "Ada Wren owns both shops. Tom Bakker runs the one at the station. I bill the " +
              "shop's upkeep each month, and quote for anything new.",
          },
        },
        {
          command: "node.instruct",
          input: {
            node: this.id("wrenfield"),
            text:
              "Prices are in euros and include VAT. Never write to a customer or to Ada " +
              "yourself: draft the words in a note, and I send them.",
          },
        },
      ],
    });

    this.page(
      me,
      "week",
      "space",
      "How my week runs",
      "When I do what, and how work reaches me",
      [
        "Monday to Thursday are for Wrenfield Books, Friday for the studio and home.",
        "",
        "- Mail is read once, in the morning: what needs me becomes a task.",
        "- Calls only after lunch.",
        "- Anything for a customer or for Ada waits until I send it myself.",
        "",
      ].join("\n"),
    );
    this.page(
      me,
      "voice",
      "wrenfield",
      "Writing for customers",
      "How anything a customer reads should sound",
      [
        "Short sentences. Say what happened, then what happens next.",
        "",
        "- Name the book and the shop, never an order number alone.",
        "- No exclamation marks, no *unfortunately*.",
        "- Sign as the shop, not as a person.",
        "",
      ].join("\n"),
    );
    this.page(
      me,
      "people",
      "wrenfield",
      "Who's who at Wrenfield",
      "Who decides what, and how to reach them",
      [
        "## Ada Wren",
        "",
        "Owns both shops. Decides on money, prices and anything a customer sees. A short mail with",
        "one question gets the quickest answer.",
        "",
        "## Tom Bakker",
        "",
        "Runs the shop at the station, and the till system in both. Ask him about stock and",
        "opening hours.",
        "",
      ].join("\n"),
    );
    this.page(
      me,
      "invoicing",
      "studio",
      "Invoicing",
      "When I invoice, and what each client pays",
      [
        "Invoices go out on the last working day of the month, paid within 30 days.",
        "",
        "| Client | What | Rate |",
        "| --- | --- | --- |",
        "| Wrenfield Books | Upkeep of the web shop | € 900 a month |",
        "| Wrenfield Books | New work, by quote | € 95 an hour |",
        "",
        "The numbering runs on from the last invoice: never reuse a number.",
        "",
      ].join("\n"),
    );
    this.page(
      me,
      "checklist",
      "shop",
      "Release checklist",
      "What every release of the shop goes through",
      [
        "1. Run the tests, the checkout's at 360 px too.",
        "2. Release in the morning, and never on a Friday.",
        "3. Place a test order for pickup at each shop.",
        "4. Tell Tom what changed.",
        "",
      ].join("\n"),
    );
    this.page(
      claude,
      "till",
      "sync",
      "The till's nightly export",
      "Its fields, its timing and its quirks",
      [
        "The till writes `stock.csv` at 02:00 to the shared folder, one row per title and shop.",
        "",
        "| Field | What it holds |",
        "| --- | --- |",
        "| `isbn` | The ISBN-13, without dashes |",
        "| `shop` | `market` or `station` |",
        "| `on_hand` | Copies on the shelf |",
        "",
        "The sync reads it at 02:30 and updates the web shop's stock.",
        "",
      ].join("\n"),
    );
    this.source(
      claude,
      "sync",
      {
        kind: "doc",
        title: "Tillbox: the stock export",
        url: "https://docs.tillbox.example/export/stock",
        at: b.now,
      },
      "The till maker's description of stock.csv",
    );

    // The work as it stood two weeks ago.
    this.at(-20, "10:00");
    this.tasks(me, "shop", {
      giftcards: {
        title: "Add gift cards to the checkout",
        brief: "A card bought online, spent in either shop",
        description:
          "Ada wants gift cards before the spring. A card bought online must be spendable at " +
          "both tills, so its code has to reach the till system too.",
        priority: 2,
        effort: "L",
        due: 12,
      },
      authors: {
        title: "Find authors by their last name",
        brief: "Searching a last name alone finds nothing today",
        status: "backlog",
        priority: 3,
        effort: "M",
      },
      hours: {
        title: "Update the opening hours on the shop",
        brief: "The station shop opens at 8 from now on",
        priority: 2,
        effort: "XS",
      },
    });
    this.tasks(me, "sync", {
      skipped: {
        title: "Find why the sync skipped a night",
        brief: "No stock update on the night after the till's update",
        priority: 2,
        effort: "S",
      },
      hourly: {
        title: "Sync the stock every hour, not each night",
        brief: "Tom would like the shop to match the till by lunchtime",
        priority: 3,
        effort: "M",
      },
    });
    this.tasks(me, "studio", {
      vat: {
        title: "File the VAT return",
        brief: "The figures are in the bookkeeping; enter them on the tax site",
        priority: 2,
        effort: "S",
        due: 5,
      },
      invoices: {
        title: "Send this month's invoices",
        brief: "Wrenfield's upkeep, and the hours of the payment move",
        priority: 2,
        effort: "XS",
        due: 3,
      },
      domain: {
        title: "Renew the studio's domain",
        priority: 3,
        effort: "XS",
        due: 9,
      },
      contract: {
        title: "Update the contract template",
        brief: "Add a line on work done by agents, and who owns it",
        status: "backlog",
        effort: "S",
      },
    });
    this.tasks(me, "talk", {
      slot: { title: "Ask Lena for a slot at the meetup", priority: 2, effort: "XS" },
      outline: {
        title: "Write the talk's outline",
        brief: "Five parts in twenty minutes, with one live hand-over",
        priority: 2,
        effort: "M",
        due: 4,
      },
      slides: {
        title: "Make the slides",
        brief: "After the outline: few words, big screenshots",
        priority: 3,
        effort: "L",
        due: 16,
      },
    });
    this.tasks(me, "home", {
      dentist: {
        title: "Book the dentist",
        brief: "A check-up, not urgent",
        priority: 3,
        effort: "XS",
        due: 2,
      },
      brake: {
        title: "Fix the back brake on the bike",
        brief: "The pads are worn; new ones are in the hall",
        priority: 3,
        effort: "S",
        star: -2,
      },
    });
    this.tasks(me, "lisbon", {
      stay: {
        title: "Find a place to stay",
        brief: "A flat for two, five nights, near a tram stop",
        priority: 2,
        effort: "M",
        due: 8,
      },
      days: {
        title: "Ask Jonas which days he can take off",
        priority: 3,
        effort: "XS",
        status: "blocked",
        blockedOn: "Jonas",
      },
    });
    this.at(-18, "11:30");
    this.tasks(me, "shop", {
      payments: {
        title: "Move the shop to the new payment provider",
        brief: "Cards and refunds through the new provider; the old one ends this month",
        description:
          "The old provider stops at the end of the month. Keys for the new one are in the " +
          "password manager under *Wrenfield, payments*.",
        priority: 1,
        effort: "L",
        due: -2,
      },
    });

    // Maren's weekly review, on the weekday the demo is made.
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const review = b.id("t");
    this.#send(me, {
      command: "routine.set",
      input: {
        id: review,
        title: "Weekly review",
        brief: "Empty the Inbox, check each project's next step, look at the coming week",
        rule: `FREQ=WEEKLY;BYDAY=${this.#cal.weekday(0)}`,
        tz: zone,
        start: this.#cal.date(-14),
      },
    });
    this.#remember("review", review, "tasks");
    this.at(-14, "16:30");
    this.#send(me, {
      command: "routine.done",
      input: { routine: review, note: "Inbox empty. Next: the payment move and the talk." },
    });
    this.at(-14, "16:45");
    this.#send(me, {
      commands: [
        {
          command: "routine.set",
          input: {
            id: this.#routine("backup"),
            under: this.id("home"),
            title: "Back up the laptop",
            brief: "To the drive in the drawer, and check that last week's opens",
            rule: "FREQ=WEEKLY;BYDAY=FR",
            tz: zone,
            start: this.#cal.date(-14),
          },
        },
        {
          command: "routine.set",
          input: {
            id: this.#routine("links"),
            under: this.id("shop"),
            title: "Check the shop's links",
            brief: "Codex follows every link on the shop and lists the ones that fail",
            rule: "FREQ=WEEKLY;BYDAY=MO;BYHOUR=6;BYMINUTE=0",
            tz: zone,
            start: this.#cal.date(-14),
            instance: "codex",
            choice: { permission: "read-only" },
            instruction:
              "Follow every link on the shop's pages, and list the ones that fail with the page " +
              "they are on. Change nothing.",
          },
        },
      ],
    });
    for (let day = -13; day <= -8; day += 1) {
      this.#chores(day, "morning");
      this.#chores(day, "evening");
    }

    this.#week(me, review, zone);
  }

  /** A routine's ID, remembered by its key. */
  #routine(key: string): string {
    const id = this.#b.id("t");
    this.#remember(key, id, "tasks");
    return id;
  }

  /**
   * The routines of a day besides the mail: Codex checks the shop's links on a Monday morning, and
   * Maren backs up her laptop on a Friday evening.
   */
  #chores(day: number, part: "morning" | "evening"): void {
    const weekday = this.#cal.weekday(day);
    if (part === "morning" && weekday === "MO") {
      const lastMonday = day > -7;
      this.routineRun("links", "codex", day, "06:01", 6, () =>
        lastMonday
          ? "Two book pages link to a publisher's old site: A Year of Small Rivers and Harbour " +
            "Light. Every other link answers."
          : "All 418 links answer.",
      );
    }
    if (part === "evening" && weekday === "FR") {
      this.at(day, "21:00");
      this.#send(this.#b.human, {
        command: "routine.done",
        input: {
          routine: this.id("backup"),
          ...(day > -7
            ? { note: "The drive is nearly full: delete the oldest copies next time." }
            : {}),
        },
      });
    }
  }

  #week(me: Credential, review: string, zone: string): void {
    const b = this.#b;
    this.#chores(-7, "morning");
    // A week ago: the review, and the morning mail sweep Maren gives to Claude.
    this.at(-7, "16:40");
    this.#send(me, {
      command: "routine.done",
      input: {
        routine: review,
        note: "The payment move is the big one this week. Asked Claude to read my mail each morning.",
      },
    });
    this.at(-7, "17:05");
    const sweep = b.id("t");
    this.#send(me, {
      command: "routine.set",
      input: {
        id: sweep,
        title: DEMO_TITLES.routine,
        brief: "Claude turns each mail that needs me into a task",
        rule: "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR;BYHOUR=7;BYMINUTE=0",
        tz: zone,
        instance: "claude",
        // Its own model would read as gone on a machine whose agent lists the real ones.
        choice: { permission: "read-only" },
        instruction:
          "Read my new mail. For each one that needs me, add a task under the project it " +
          "belongs to, with the mail as its source; one you cannot place goes to the Inbox. " +
          "Leave newsletters and receipts alone.",
      },
    });
    this.#remember("sweep", sweep, "tasks");
    this.#chores(-7, "evening");

    const weekdays = [-6, -5, -4, -3, -2, -1].filter(
      (d) => !["SA", "SU"].includes(this.#cal.weekday(d)),
    );
    const last = weekdays.at(-1);
    const mailOf = weekdays.find((d) => d >= -5 && d !== last) ?? weekdays[0];
    const quiet = [
      "Nothing needed you: two newsletters and a receipt from the bike shop.",
      "Nothing needed you today.",
      "Nothing needed you: one newsletter, and the meetup's reminder, which is in your calendar.",
    ];
    for (const day of [-6, -5, -4, -3, -2, -1]) {
      this.#chores(day, "morning");
      if (weekdays.includes(day)) {
        if (day === mailOf) this.#giftMail(day);
        else if (day === last) this.#lastMail(day);
        else this.sweep("sweep", day, 3, () => quiet[Math.abs(day) % quiet.length] ?? "");
      }
      this.#day(day, me);
      this.#chores(day, "evening");
    }
    // The morning of the day it is made, once it has passed: its routines ran at their times.
    if (this.#now >= this.#cal.at(0, "07:15")) {
      this.#chores(0, "morning");
      if (!["SA", "SU"].includes(this.#cal.weekday(0))) {
        this.sweep("sweep", 0, 2, () => "Nothing needed you this morning.");
      }
    }
    // A demo never starts the person's agents: their routines rest after their last time.
    this.#send(me, {
      commands: ["sweep", "links"].map((routine) => ({
        command: "routine.pause",
        input: { routine: this.id(routine) },
      })),
    });
  }

  /** The morning Ada's mail about gift cards arrives, and Maren asks her what she wants. */
  #giftMail(day: number): void {
    this.sweep("sweep", day, 4, (as) => {
      this.source(as, "giftcards", {
        kind: "email",
        title: "Gift cards before the spring?",
        key: "email:<a8f3.giftcards@wrenfield.example>",
        who: "Ada Wren",
        at: this.#cal.at(day - 1, "21:14"),
      });
      this.note(
        as,
        "giftcards",
        "Ada asks whether the cards can be printed too, to sell at the till. Her mail is now this task's source.",
        { kind: "progress" },
      );
      return "One mail needed you: Ada asks about printed gift cards. I added it to {giftcards} as its source.";
    });
    this.at(day, "09:30");
    const me = this.#b.human;
    this.set(me, "giftcards", {
      status: "blocked",
      blocked_on: "Ada: printed cards, or by mail only",
      brief: "Waiting for Ada: printed cards, or by mail only",
    });
    this.note(
      me,
      "giftcards",
      "Asked Ada. Printed cards need a code on the card that both tills can read; cards sent by mail need nothing new at the till.",
    );
  }

  /** The last morning's mail: two tasks, one filed and one for the Inbox. */
  #lastMail(day: number): void {
    this.sweep("sweep", day, 5, (as) => {
      this.tasks(as, "sync", {
        tomtill: {
          title: "Answer Tom about the till update",
          brief: "Does next week's update change the stock export again?",
          priority: 2,
          effort: "XS",
          sources: [
            {
              kind: "email",
              title: "Till update next week",
              key: "email:<5d21.till-update@wrenfield.example>",
              who: "Tom Bakker",
              at: this.#cal.at(day - 1, "17:52"),
            },
          ],
        },
      });
      this.tasks(as, undefined, {
        quote: {
          title: "Quote for the cycling club's booking page",
          brief: "Members want to book the club's two vans online",
          inbox: true,
          sources: [
            {
              kind: "email",
              title: "A booking page for our vans?",
              key: "email:<c41e.vans@cycling-club.example>",
              who: "Sanne Visser",
              at: this.#cal.at(day - 1, "20:03"),
            },
          ],
        },
      });
      return (
        "Two mails needed you. Tom asks about the till update: {tomtill}, under Stock sync. " +
        "A cycling club asks for a quote: {quote}, in the Inbox, as it fits no project yet."
      );
    });
  }

  /** What else happens on the day `day` after the demo's day. */
  #day(day: number, me: Credential): void {
    const b = this.#b;
    switch (day) {
      case -6: {
        this.at(day, "09:30");
        this.complete(
          me,
          "slot",
          "Lena gave me the second slot of the evening: twenty minutes, then questions.",
        );
        this.run({
          task: "outline",
          agent: "claude",
          effort: "high",
          request:
            "Draft the talk's outline on the project: five parts in twenty minutes, with one live hand-over.",
          at: this.#cal.at(day, "14:10"),
          minutes: 9,
          work: (as, minute) => {
            minute(6);
            this.page(
              as,
              "talkpage",
              "talk",
              "Talk outline",
              "Five parts in twenty minutes",
              [
                "## 1. A week of loose ends (3 min)",
                "",
                "What my work looked like before: three clients' threads, all in my head.",
                "",
                "## 2. One list, one tree (4 min)",
                "",
                "The space, its projects, and a brief on every level.",
                "",
                "## 3. Handing a task over (6 min)",
                "",
                "Live: hand a task to an agent and let it work while I talk.",
                "",
                "## 4. What the agents leave behind (4 min)",
                "",
                "Pages on the project, so that the next task starts from what is known.",
                "",
                "## 5. Questions (3 min)",
                "",
              ].join("\n"),
            );
            minute(8);
            this.set(as, "outline", {
              brief: "Next: read the draft on {talkpage} and cut what is too much",
            });
          },
          answer:
            "The outline is on {talkpage}, in five parts that add up to twenty minutes. Part 3 holds " +
            "the live hand-over and takes six; if the demo runs long, part 4 can shrink to two.",
        });
        break;
      }
      case -5: {
        this.run({
          task: "stay",
          agent: "claude",
          effort: "medium",
          permission: "read-only",
          request:
            "Find three flats for two in Lisbon, five nights, near a tram stop and under € 150 a night. Compare them on a page.",
          at: this.#cal.at(day, "15:00"),
          minutes: 18,
          work: (as, minute) => {
            minute(12);
            this.page(
              as,
              "places",
              "lisbon",
              "Places to stay",
              "Three flats for two, compared",
              [
                "All three are a few minutes' walk from tram 28.",
                "",
                "| Flat | Area | A night | Lift |",
                "| --- | --- | --- | --- |",
                "| Terrace flat | Graça | € 128 | Yes |",
                "| Flat by the viewpoint | Graça | € 141 | Yes |",
                "| Flat by the river | Alfama | € 135 | No |",
                "",
                "The terrace flat is the best value, and the quietest street of the three.",
                "",
              ].join("\n"),
            );
            for (const [title, path] of [
              ["Terrace flat in Graça", "graca-terrace"],
              ["Flat by the viewpoint, Graça", "graca-viewpoint"],
              ["Flat by the river, Alfama", "alfama-river"],
            ] as const) {
              this.source(as, "lisbon", {
                kind: "web",
                title,
                url: `https://stays.example/lisbon/${path}`,
              });
            }
            minute(16);
            this.set(as, "stay", { brief: "Next: choose one of the three flats on {places}" });
          },
          answer:
            "Three flats fit, all near tram 28: two in Graça and one in Alfama. They are compared " +
            "on {places}, each with its listing as a source on the project. The terrace flat in " +
            "Graça is the best value at € 128 a night; the one in Alfama is by the river but has no lift.",
        });
        this.at(day, "16:00");
        this.tasks(me, "shop", {
          pickup: {
            title: "Name the pickup shop in the order mail",
            brief: "Customers come to the wrong shop to collect",
            description:
              "Tom had three customers this week at the station for books waiting at the market " +
              "shop. The mail says *ready to collect*, but not where.",
            priority: 2,
            effort: "S",
          },
        });
        break;
      }
      case -4: {
        this.run({
          task: "skipped",
          agent: "codex",
          effort: "medium",
          request: "Find why the sync skipped a night, and make sure it cannot happen again.",
          at: this.#cal.at(day, "11:05"),
          minutes: 26,
          work: (as, minute) => {
            minute(6);
            this.note(
              as,
              "skipped",
              "The till's export came 40 minutes late that night, and the sync had given up after 30.",
              { kind: "evidence" },
            );
            minute(14);
            this.note(
              as,
              "skipped",
              "The sync now waits up to 90 minutes for the export, and tries once more at 04:00.",
              { kind: "decision" },
            );
            minute(20);
            this.#send(as, {
              command: "page.append",
              input: {
                page: this.id("till"),
                text:
                  "\n## Timing\n\nAfter a till update the export can come up to an hour late. " +
                  "The sync waits 90 minutes for it, then tries again at 04:00.\n",
              },
            });
            minute(24);
            this.complete(
              as,
              "skipped",
              "The sync waits for a late export now, and tries again at 04:00. A test replays the late night.\n\nLibrary: {till}",
            );
          },
          answer:
            "The export came 40 minutes late after the till's update, and the sync gave up after 30. " +
            "It now waits up to 90 minutes, then tries once more at 04:00; a test replays that night's " +
            "late file. The timing is on {till} now.",
        });
        break;
      }
      case -3: {
        this.run({
          task: "pickup",
          agent: "codex",
          effort: "medium",
          permission: "auto-edit",
          request:
            "Name the pickup shop in the order confirmation, in its subject and its first line.",
          at: this.#cal.at(day, "10:30"),
          minutes: 14,
          work: (as, minute) => {
            minute(9);
            this.note(
              as,
              "pickup",
              "Put the shop's name and address in the first line, and its name in the subject: *Ready to collect at Wrenfield Station*.",
              { kind: "decision" },
            );
            minute(12);
            this.set(as, "pickup", {
              status: "review",
              brief: "Done; read the new mail before it ships",
            });
          },
          answer:
            "The order confirmation names the pickup shop in its subject and first line now, with " +
            "the shop's address under it. Both versions are in `mails/preview/` to read. I set the " +
            "task to Review: the wording is yours to approve.",
        });
        break;
      }
      case -2: {
        this.run({
          task: "payments",
          agent: "claude",
          effort: "high",
          request:
            "Move the shop to the new payment provider, cards and refunds. Keep the old one working until the switch.",
          at: this.#cal.at(day, "09:40"),
          minutes: 52,
          work: (as, minute) => {
            minute(12);
            this.note(
              as,
              "payments",
              "Cards go through the new provider in the test shop. Refunds next.",
              {
                kind: "progress",
              },
            );
            minute(30);
            this.page(
              as,
              "paypage",
              "wrenfield",
              DEMO_TITLES.page,
              "Cards and refunds, and what the shop keeps",
              [
                "Cards are paid on the provider's own checkout page: the shop never sees a card number.",
                "",
                "## Refunds",
                "",
                "A refund starts from the order in the shop's admin, and reaches the customer in three",
                "to five working days. A refund of more than € 200 needs Ada's yes.",
                "",
                "## What the shop keeps",
                "",
                "The order, the amount and the provider's payment ID. Nothing else.",
                "",
              ].join("\n"),
            );
            minute(44);
            this.#send(as, {
              command: "page.append",
              input: {
                page: this.id("checklist"),
                text: "5. Pay with a test card, and refund it.",
              },
            });
            minute(50);
            this.complete(
              as,
              "payments",
              "Cards and refunds go through the new provider since this morning. The old account closes at the end of the month; Ada has the letter to sign.\n\nLibrary: {paypage}, {checklist}",
            );
          },
          answer:
            "The shop takes cards and refunds through the new provider since this morning. I paid " +
            "and refunded a test order of € 1 in the live shop. How refunds work, and what the shop " +
            "keeps, is on {paypage}, and the release checklist ({checklist}) now ends with a test " +
            "payment. Left for you: Ada signs the letter that closes the old account.",
        });
        this.at(day, "13:00");
        this.tasks(me, "sync", {
          preorders: {
            title: DEMO_TITLES.asking,
            brief: "Tom: customers think new titles are sold out",
            description:
              "Since the till's update, books we have on order show as *sold out* in the shop, " +
              "so nobody orders them ahead.",
            priority: 1,
            effort: "M",
            due: -1,
          },
        });
        this.at(day, "15:15");
        this.tasks(me, "shop", {
          checkout: {
            title: DEMO_TITLES.answered,
            brief: "Pay falls below the fold on small screens",
            description:
              "Tom watched two customers give up at the last step on their phones. On a small " +
              "screen the order summary pushes **Pay** out of sight.",
            priority: 1,
            effort: "S",
            due: 0,
          },
        });
        this.#picture(me, "checkout");
        this.at(day, "17:00");
        this.set(me, "outline", { focus: this.#cal.date(day) });
        this.#send(me, {
          command: "page.append",
          input: {
            page: this.id("talkpage"),
            text: "Part 3: show the run's answer coming back, not the waiting.",
          },
        });
        break;
      }
      case -1: {
        this.at(day, "09:05");
        this.complete(me, "hours");
        this.at(day, "09:10");
        this.tasks(me, undefined, {
          passport: { title: "Check my passport is valid until the autumn", inbox: true },
        });
        this.at(day, "12:00");
        this.note(me, "stay", "Jonas would like a lift: his knee.", { for_agents: true });
        this.run({
          task: "checkout",
          agent: "codex",
          effort: "high",
          request: "Find why Pay falls below the fold on small phones, and fix it.",
          at: this.#cal.at(day, "16:10"),
          minutes: 23,
          work: (as, minute) => {
            minute(7);
            this.note(
              as,
              "checkout",
              "Reproduced at 360 × 640: the order summary is sticky and 280 px tall, so Pay starts at 702 px.",
              { kind: "evidence" },
            );
            minute(18);
            this.source(as, "checkout", {
              kind: "pr",
              title: "Keep Pay in view on small screens",
              key: "github:wrenfield/shop#142",
              url: "https://git.example/wrenfield/shop/pull/142",
              at: b.now,
            });
            minute(20);
            this.tasks(as, "checkout", {
              iphone: {
                title: "Try the checkout on a small iPhone in Safari",
                priority: 2,
                effort: "XS",
              },
            });
            this.set(as, "checkout", {
              brief: "Next: try the fix on a small iPhone, then release it",
            });
          },
          answer: [
            "Pay fell off the screen because the order summary above it is sticky and 280 px tall: on a 360 × 640 phone, Pay started at 702 px.",
            "",
            "- Under 400 px the summary folds into one line with the total, and opens on a tap.",
            "- Pay stays in view at every width the checkout's tests cover, and a new test holds it at 360 px.",
            "- The change waits as pull request #142.",
            "",
            "Not tested: Safari on a small iPhone. I added {iphone} for it.",
          ].join("\n"),
        });
        this.run({
          task: "preorders",
          agent: "claude",
          effort: "high",
          request: "Find why preorders show as sold out, and fix it.",
          at: this.#cal.at(day, "17:40"),
          minutes: 11,
          work: (as, minute) => {
            minute(6);
            this.note(
              as,
              "preorders",
              "The till's export gives a preorder an `on_hand` of -1 since its update, and the sync reads anything under 1 as sold out. 14 titles are preorders today.",
              { kind: "evidence" },
            );
            minute(8);
            this.#send(as, {
              command: "page.append",
              input: {
                page: this.id("till"),
                text: "\n## Preorders\n\nSince the till's update, a title on order has an `on_hand` of -1.\n",
              },
            });
          },
          question:
            "14 titles are preorders in the till, and the shop shows each as sold out. Should " +
            "it show them as available to order, with the date they are expected, or hide them " +
            "until the books arrive? I would show them, as Tom asked.",
        });
        break;
      }
    }
  }

  /** Tom's screenshot of the checkout, as Maren pastes it into a note on the task. */
  #picture(me: Credential, task: string): void {
    const { sha256, size } = this.#screenshot;
    this.#b.writer.publishFile(this.#screenshot);
    this.note(
      me,
      task,
      "Tom's screenshot from a customer's phone: the order fills the screen, and Pay is out of sight below it.\n\n![The checkout on a small phone](attachment:1)",
      { uploads: [{ sha256, size, name: "checkout.jpg" }] },
    );
  }
}
