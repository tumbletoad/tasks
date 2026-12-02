// Fixture tasks in bulk for the list's end-to-end tests (the design scale is 5,000 open
// tasks): written straight through the tree space's writer, before the service opens the space,
// in requests of 50 creates, as the tree's own blocks of at most 25 drafts each, a block's limit. Deterministic: task n is the same on every run, and its dates are set
// relative to the day the test runs, so the rows show late, soon and later dues,
// stars, every status chip, long titles and summaries. Fixture text only. Tests only.
import {
  formatAsOf,
  newId,
  openSpace,
  TreeSpaceWriter,
  type Credential,
  type Id,
} from "../../packages/storage/src/index.ts";
import { checkedDriver } from "../../packages/testkit/src/index.ts";
import {
  EFFORT_LEVELS,
  EFFORT_NAME_MAX,
  effortKeys,
  readPreference,
  type EffortLevel,
} from "../../packages/contracts/src/preferences.ts";
import { day } from "./days.ts";

const TITLES = [
  "Check the invoice totals",
  "Answer the clinic about the export",
  "Plan the sprint review",
  "Order new desk lamps",
  "Write the migration notes",
  "Repot the fig tree",
  "Compare the two backup reports",
  "Book the train to the offsite",
];

const LONG =
  "Investigate why the appointment reminders arrive twice for patients who booked through the " +
  "partner portal during the daylight saving change";

const SUMMARIES = [
  "",
  "Next: compare the totals with last month",
  "Waiting for the sample file",
  "Draft is half done; the tables still need numbers from the finance export",
];

const PEOPLE = ["Tom Haas", "Aiko Tanaka", "Ana Reyes"];
/** Mira's projects and areas, by slug (packages/testkit's seed). Undefined: the Inbox. */
const PLACES = ["lumen-portal", "clinic-sync", "garden", undefined, "lumen-portal", "garden"];

/** One of the tree's commands, as a request names it. */
interface Command {
  readonly command: string;
  readonly input: Record<string, unknown>;
}

/** A task's draft, in the tree's names; `project` is a project's slug, `under` its ID. */
type Draft = Record<string, unknown> & { project?: string };

/** Drafts as the tree's blocks of drafts take them, 25 a block, each a create with nothing more. */
const drafted = (drafts: readonly Record<string, unknown>[]): Command[] =>
  Array.from({ length: Math.ceil(drafts.length / 25) }, (_, k) => ({
    command: "tasks.draft",
    input: {
      groups: [],
      drafts: drafts.slice(k * 25, k * 25 + 25).map((draft) => ({ draft, sources: [] })),
      folders: [],
    },
  }));

/** The space's projects by slug, at any depth: where a draft's `project` puts it. */
const projectsBySlug = (read: (sql: string) => Row[]): Map<string, string> =>
  new Map(
    read("SELECT id, slug FROM nodes WHERE kind = 'project' AND deleted_at IS NULL").map((row) => [
      String(row["slug"]),
      String(row["id"]),
    ]),
  );

/** `draft` under the project its slug names. */
const placed = (
  { project, ...draft }: Draft,
  slugs: Map<string, string>,
): Record<string, unknown> =>
  project === undefined ? draft : { ...draft, under: slugs.get(project) ?? project };

/** Task n's draft. */
export function bulkTask(n: number): Draft {
  const status = ["open", "open", "open", "waiting", "review", "open", "backlog"][n % 7] ?? "open";
  const project = PLACES[n % PLACES.length];
  // Mixed so that no column follows another: each uses another part of n.
  const priority = (Math.floor(n / 6) % 4) + 1;
  const person = PEOPLE[Math.floor(n / 7) % PEOPLE.length] ?? null;
  const title =
    n % 13 === 0 ? `${LONG} (${String(n)})` : `${TITLES[n % TITLES.length] ?? ""} ${String(n)}`;
  return {
    title,
    brief: SUMMARIES[n % SUMMARIES.length] ?? "",
    status,
    inbox: project === undefined,
    priority,
    ...(project === undefined ? {} : { project }),
    ...(status === "waiting" && n % 5 !== 3 ? { waiting_on: person } : {}),
    ...(n % 5 === 0 ? { due: { date: day((n % 23) - 4).iso } } : {}),
    ...(n % 17 === 0 ? { focus: day(0).iso } : {}),
  };
}

type Machine = {
  readonly id: string;
  readonly name: string;
  readonly os: "linux" | "macos" | "windows";
};

/** A request's commands, or how to make them from what the space holds when it is sent. */
type Request = readonly Command[] | ((read: (sql: string) => Row[]) => Command[]);
type Row = Record<string, unknown>;

/**
 * Writes `requests` into the space at `folder`, as its owner, on the authority's machine, each
 * with the space as it stands as its base. `now` gets the request's index: the writer never lets a
 * commit's time go back past the last one.
 */
async function writeRequests(
  folder: string,
  machine: Machine,
  requests: readonly Request[],
  now: (request: number) => number,
): Promise<void> {
  const opened = openSpace(await checkedDriver(), folder, { role: "writer" });
  const human = opened.conn
    .prepare("SELECT id FROM actors WHERE kind = 'human' ORDER BY rowid LIMIT 1")
    .get<{ id: string }>();
  if (human === undefined) {
    opened.conn.close();
    throw new Error("the space has no owner actor");
  }
  let request = 0;
  const writer = new TreeSpaceWriter(
    opened.conn,
    { id: machine.id as Id<"m">, name: machine.name, os: machine.os },
    () => now(request),
  );
  /** The space as it stands: what the next request saw. */
  const asOf = (): string => {
    const row = opened.conn
      .prepare("SELECT authority_epoch AS e, last_seq AS s, authority_incarnation AS i FROM space")
      .get();
    return formatAsOf({
      epoch: Number(row?.["e"]),
      seq: Number(row?.["s"]),
      incarnation: String(row?.["i"]) as Id<"ai">,
    });
  };
  try {
    const actor: Credential = {
      scope_id: "cli:e2e-bulk",
      principal_id: human.id as Id<"ac">,
      actor_kind: "human",
      machine_id: machine.id as Id<"m">,
      origin: "cli",
    };
    const read = (sql: string): Row[] => opened.conn.prepare(sql).all();
    for (const given of requests) {
      const commands = typeof given === "function" ? given(read) : [...given];
      if (commands.length === 0) {
        request += 1;
        continue;
      }
      const result = writer.submit({
        space_id: opened.space.spaceId,
        request_id: newId("op").slice(3),
        actor,
        base: asOf(),
        commands,
      });
      request += 1;
      if (result.status !== "applied") {
        const why =
          result.error === undefined ? "" : `${result.error.code}: ${result.error.message}`;
        throw new Error(`a bulk request was ${result.status}: ${why}`);
      }
    }
  } finally {
    writer.close();
  }
}

/** Adds `count` tasks to the space at `folder`, in requests of 50 creates. */
export async function addBulkTasks(folder: string, machine: Machine, count: number): Promise<void> {
  const requests: Request[] = [];
  for (let from = 0; from < count; from += 50) {
    const drafts: Draft[] = [];
    for (let n = from; n < Math.min(count, from + 50); n += 1) drafts.push(bulkTask(n));
    requests.push((read) => {
      const slugs = projectsBySlug(read);
      return drafted(drafts.map((draft) => placed(draft, slugs)));
    });
  }
  // Spread over the last ten days, so the rows' ages differ.
  const start = Date.now() - 10 * 86_400_000;
  await writeRequests(folder, machine, requests, (request) =>
    Math.floor(start + (request / requests.length) * 10 * 86_400_000),
  );
}

/**
 * The areas and projects a space grows into after some months of real use: with the sample's own
 * two areas and three projects, five areas and thirty-two projects, some with long names.
 */
const LARGE: readonly { readonly area: string; readonly projects: readonly string[] }[] = [
  {
    area: "Client work",
    projects: [
      "Brightside Bikes",
      "Harbor Dental",
      "Northwind Library (archive migration)",
      "Orchard Cafe",
      "Pinecrest School",
      "Riverside Clinic",
      "Sunset Studios",
      "Tidewater Museum",
    ],
  },
  {
    area: "lumen",
    projects: [
      "Developer portal (staging and docs)",
      "Release tooling",
      "Billing export",
      "Design system",
      "Performance profiling (power and memory)",
      "Support rotation",
    ],
  },
  {
    area: "Learning",
    projects: ["Rust book", "Spanish", "Photography basics", "Talks to watch", "Statistics"],
  },
  {
    area: "Errands and admin",
    projects: ["Car", "Taxes 2026", "Insurance renewal", "Moving house", "Recurring chores"],
  },
  { area: "home", projects: ["Kitchen renovation", "Bike repairs"] },
];

/**
 * Grows the space at `folder` to the size of a space in real use: five areas, thirty-two projects
 * and, with the sample's own, about a hundred open tasks spread over them in every status.
 */
export async function addLargeSpace(folder: string, machine: Machine): Promise<void> {
  const groups: Command[] = [];
  const projects: string[] = [];
  for (const { area, projects: titles } of LARGE) {
    // The sample's own areas by their slugs, at the top; a new one by the key it is made with.
    let areaRef = area;
    if (area !== "lumen" && area !== "home") {
      const id = newId("a");
      groups.push({ command: "area.create", input: { id, title: area } });
      areaRef = id;
    }
    for (const title of titles) {
      const id = newId("p");
      groups.push({ command: "project.make", input: { id, title, under: areaRef } });
      projects.push(id);
    }
  }
  const tasks: Record<string, unknown>[] = [];
  for (let n = 0; n < 84; n += 1) {
    const inbox = n % 12 === 5;
    const project = inbox ? undefined : projects[(n * 7) % projects.length];
    // The sample's project, if any, gives way to one of the grown space's.
    const made: Draft = { ...bulkTask(n), inbox };
    delete made.project;
    tasks.push({ ...made, ...(project === undefined ? {} : { under: project }) });
  }
  const start = Date.now() - 10 * 86_400_000;
  await writeRequests(
    folder,
    machine,
    [groups, drafted(tasks.slice(0, 42)), drafted(tasks.slice(42))],
    (request) => Math.floor(start + request * 86_400_000),
  );
}

/** A space's own statuses and effort levels (`tasks.statuses`, `tasks.effort_scale`). */
export interface Scales {
  readonly statuses: readonly string[];
  /** Levels, or their names alone. */
  readonly efforts: readonly (string | EffortLevel)[];
  /** The levels as a newer build stores them, which this build only reads. */
  readonly newer?: boolean;
}

/** The levels of a scale, a name alone as a level with nothing more. */
export const levelsOf = (scales: Scales): EffortLevel[] =>
  scales.efforts.map((level) => (typeof level === "string" ? { key: level } : level));

/** What resting on a level of `levels` says: its name, its time, what belongs on it. */
export function levelTip(key: string, levels: readonly EffortLevel[] = EFFORT_LEVELS): string {
  const level = levels.find((known) => known.key === key);
  const time = level?.time;
  const unit = time === undefined ? "" : time.amount === 1 ? time.unit.slice(0, -1) : time.unit;
  return `${key}${time === undefined ? "" : `, about ${String(time.amount)} ${unit}`}${level?.about === undefined ? "" : `. ${level.about}`}`;
}

/**
 * Sets the space's statuses and effort scale, as its owner. A scale never drops a status an
 * active task holds, so those tasks move to the first status first. The levels change as a
 * person changes them: the tasks on a level the new list leaves out, in any state, go with it to
 * no size. A level's name longer than a person sets now is stored as the earlier build that let
 * them set it did, past this build's writer, and so are levels a newer build wrote.
 */
export async function setScales(folder: string, machine: Machine, scales: Scales): Promise<void> {
  const levels = levelsOf(scales);
  const names = levels.map((level) => level.key);
  const earlier = scales.newer === true || names.some((name) => name.length > EFFORT_NAME_MAX);
  const status = scales.statuses[0] ?? "open";
  await writeRequests(
    folder,
    machine,
    [
      (read) =>
        read(
          "SELECT t.id, t.status FROM tasks t JOIN nodes n ON n.id = t.id " +
            "WHERE t.lifecycle = 'active' AND n.deleted_at IS NULL",
        ).flatMap((task): Command[] =>
          scales.statuses.includes(String(task["status"]))
            ? []
            : [{ command: "task.patch", input: { task: String(task["id"]), set: { status } } }],
        ),
      (read) => {
        const [row] = read(
          "SELECT value, schema_ver FROM preferences WHERE key = 'tasks.effort_scale'",
        );
        const stored =
          row === undefined
            ? undefined
            : { value: String(row["value"]), schemaVer: Number(row["schema_ver"]) };
        const now = effortKeys(readPreference("tasks.effort_scale", stored).value) ?? [];
        const moves = now.filter((key) => !names.includes(key)).map((from) => ({ from, to: null }));
        return [
          { command: "pref.set", input: { key: "tasks.statuses", value: [...scales.statuses] } },
          ...(earlier
            ? []
            : [
                {
                  command: "pref.set",
                  input: { key: "tasks.effort_scale", value: levels, moves },
                },
              ]),
        ];
      },
    ],
    () => Date.now(),
  );
  if (!earlier) return;
  const opened = openSpace(await checkedDriver(), folder, { role: "writer" });
  try {
    opened.conn
      .prepare(
        "INSERT INTO preferences (key, value, schema_ver, policy, created_seq, version) " +
          "VALUES ('tasks.effort_scale', $value, $ver, 0, 0, 0) " +
          "ON CONFLICT (key) DO UPDATE SET value = $value, schema_ver = $ver",
      )
      .run({ value: JSON.stringify(levels), ver: scales.newer === true ? 99 : 1 });
  } finally {
    opened.conn.close();
  }
}

/** Finished fixture tasks: completed and wrapped up, checked off (wrap-up waiting), dropped. */
export interface FinishedCounts {
  readonly done: number;
  readonly pending: number;
  readonly dropped: number;
}

/** Outcomes the done tasks take in turn: one line, several lines, and one longer than a row. */
const OUTCOMES = [
  "Done as planned.",
  "Repotted the herbs into the larger planters.\nEvidence: photos in the garden log.",
  "Moved the compost bins to the shady corner by the shed, turned both piles, added two bags " +
    "of leaves and a layer of grass cuttings, and checked the moisture again after the rain.",
];

/** Why the dropped tasks were dropped, in turn; the last gives no reason. */
const REASONS = ["The neighbours share theirs now.", "Too late in the season.", undefined];

/**
 * Adds finished tasks to the space at `folder`, 25 a request, each made by one request and finished
 * by the next (a request finds every task it names before it writes), a millisecond apart in the
 * order they are made, all in this month: no month's end falls among them. Each has a summary,
 * which a row shows when the task has no ending.
 */
export async function addFinishedTasks(
  folder: string,
  machine: Machine,
  counts: FinishedCounts,
): Promise<void> {
  const requests: Request[] = [];
  const add = (count: number, how: keyof FinishedCounts, title: string) => {
    for (let from = 0; from < count; from += 25) {
      const ids = Array.from({ length: Math.min(25, count - from) }, () => newId("t"));
      requests.push((read) => {
        const slugs = projectsBySlug(read);
        return [
          drafted(
            ids.map((id, i) =>
              placed(
                {
                  id,
                  title: `${title} ${String(from + i + 1)}`,
                  brief: "Check the beds after the frost",
                  project: "garden",
                },
                slugs,
              ),
            ),
          ),
        ];
      });
      requests.push(
        ids.flatMap((task, i): Command[] => {
          const turn = (from + i) % 3;
          const reason = REASONS[turn];
          if (how === "dropped") {
            const input = { task, ...(reason === undefined ? {} : { reason }) };
            return [{ command: "task.archive", input }];
          }
          // A finish as the service sends it: done, and wrapped up with what came of it.
          return how === "pending"
            ? [{ command: "task.complete", input: { task } }]
            : [
                { command: "task.complete", input: { task } },
                { command: "task.wrap_up", input: { task, outcome: OUTCOMES[turn] ?? "" } },
              ];
        }),
      );
    }
  };
  add(counts.done, "done", "Finished fixture task");
  add(counts.pending, "pending", "Checked off fixture task");
  add(counts.dropped, "dropped", "Dropped fixture task");
  const now = new Date();
  const month = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
  const first = Math.max(month, now.getTime() - requests.length);
  await writeRequests(folder, machine, requests, (request) => first + request);
}
