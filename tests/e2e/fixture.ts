// The e2e tests' `test`: Playwright's, with worlds (world.ts) around the real service and the page
// built once per run (global-setup.ts). A world belongs to one test file: the file's tests share
// it, and no test meets what another file's tests added, finished, trashed or archived.
import { test as base, type BrowserContext, type Clock, type TestInfo } from "@playwright/test";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { diagnostics, readLog } from "../../packages/service/test/harness.ts";
import { FakeT3 } from "../../packages/testkit/src/fake-t3.ts";
import { PageTimeline } from "./timeline.ts";
import {
  startWorld,
  worldFolder,
  worldHome,
  type World,
  type WorldFolder,
  type WorldOptions,
} from "./world.ts";

/** A world whose T3 Code instance has a fake T3 server, which the test steers. */
export interface T3World {
  readonly world: World;
  readonly fake: FakeT3;
}

/** The design scale's open tasks: the bulk world's Mira holds this many more. */
export const BULK_TASKS = 5_000;

/** The finished world's Mira: thousands finished in one month, some checked off, some dropped. */
export const FINISHED_TASKS = { done: 3_000, pending: 30, dropped: 5 } as const;

/** The page clocks a test paused: a page there draws only as the test moves its clock. */
const paused = new WeakSet<Clock>();

/** Whether the page's clock stands still until the test moves it. */
export const clockPaused = (clock: Clock): boolean => paused.has(clock);

/**
 * A test that installs the page's clock moves the page's time itself. The page's motion plays on
 * real time, which that clock does not hold, so a row still growing in or sliding is not where
 * it stands: pages under an installed clock run with reduced motion.
 */
function stillOnTheClock(context: BrowserContext): void {
  const { clock } = context;
  const install = clock.install.bind(clock);
  const pauseAt = clock.pauseAt.bind(clock);
  const resume = clock.resume.bind(clock);
  const still = (page: { emulateMedia: (options: { reducedMotion: "reduce" }) => Promise<void> }) =>
    page.emulateMedia({ reducedMotion: "reduce" });
  clock.install = async (options) => {
    await Promise.all(context.pages().map(still));
    context.on("page", (page) => void still(page));
    await install(options);
  };
  clock.pauseAt = async (time) => {
    await pauseAt(time);
    paused.add(clock);
  };
  clock.resume = async () => {
    await resume();
    paused.delete(clock);
  };
}

export function built(): string {
  const ui = process.env["E2E_UI_BUILD"];
  if (ui === undefined) throw new Error("global-setup.ts did not build the page");
  return ui;
}

/** Saves each file in the test's results and attaches it to its report. */
async function attachFiles(
  files: readonly { name: string; text: string }[],
  info: TestInfo,
): Promise<void> {
  for (const { name, text } of files) {
    const path = info.outputPath(name);
    writeFileSync(path, text);
    await info.attach(name, { path, contentType: "text/plain" });
  }
}

/**
 * How long a test's end waits for the answers to what its pages sent. A request a test holds back
 * on purpose and never lets go costs this once.
 */
const SETTLE_MS = 10_000;

/** The service's log lines of `home` from `since` (an ISO time, as the log's `t`), one per line. */
const logSince = (home: string, since: string): string =>
  readLog(home)
    .filter((event) => String(event["t"]) >= since)
    .map((event) => JSON.stringify(event))
    .join("\n");

/**
 * A failed test's report gets the service's log lines from `since` and the world's crash reports:
 * its home is deleted when the world closes. The log holds no task text, prompts or tokens
 * (log.ts), so the report may carry it.
 */
async function attachService(world: World, since: string, info: TestInfo): Promise<void> {
  if (info.status === info.expectedStatus) return;
  await attachFiles(
    [
      { name: "service.log", text: logSince(world.home, since) },
      ...diagnostics(world.home)
        .filter((d) => d.file.startsWith("crash/"))
        .map((d) => ({ name: d.file.replace("/", "-"), text: d.text })),
    ],
    info,
  );
}

/** A world of the file, from the moment its start began. */
interface Held {
  readonly value: Promise<unknown>;
  readonly close: () => Promise<void>;
  readonly folder: WorldFolder;
  /** When its start began, as the service log's `t`. */
  readonly began: string;
  started: boolean;
}

/**
 * The worlds of the file a worker runs now, by fixture. A file's first test that asks for one starts
 * it, and the first test of the next file closes them all. A repeat of a file is a file of its own.
 */
class FileWorlds {
  private file = "";
  private readonly held = new Map<string, Held>();

  async enter(file: string): Promise<void> {
    if (file === this.file) return;
    this.file = file;
    await this.closeAll();
  }

  /** The world `key`, started in a folder of the file's own the first time it is asked for. */
  get<T>(
    key: string,
    start: (folder: WorldFolder) => Promise<T>,
    close: (value: T) => Promise<void>,
  ): Promise<T> {
    let held = this.held.get(key);
    if (held === undefined) {
      const folder = worldFolder();
      const value = start(folder);
      const entry: Held = {
        value,
        // A world that failed to start has nothing to close: its error went to the test that asked.
        close: () => value.then(close, () => undefined),
        folder,
        began: new Date().toISOString(),
        started: false,
      };
      this.held.set(key, entry);
      held = entry;
      value.then(
        () => {
          entry.started = true;
        },
        () => undefined,
      );
    }
    return held.value as Promise<T>;
  }

  /**
   * A failed test's report gets the service's log of each world still starting at its end (one that
   * failed to start says why in its error). A log with no line but its first means the time went
   * before the service started: to the seeding.
   */
  async attachUnstarted(info: TestInfo): Promise<void> {
    if (info.status === info.expectedStatus) return;
    for (const [key, held] of this.held) {
      if (held.started || !existsSync(held.folder.root)) continue;
      const head = `the world "${key}" began to start at ${held.began}: still starting at ${new Date().toISOString()}`;
      const log = logSince(worldHome(held.folder), held.began);
      await attachFiles([{ name: `service-${key}.log`, text: `${head}\n${log}` }], info);
    }
  }

  async closeAll(): Promise<void> {
    const held = [...this.held.values()];
    this.held.clear();
    const closed = await Promise.allSettled(held.map((h) => h.close()));
    const failed = closed.find((c) => c.status === "rejected");
    if (failed !== undefined) throw failed.reason;
  }
}

/** The file's world of this name, started with these options the first time its file asks. */
function fileWorld(
  key: string,
  options: WorldOptions = {},
): [
  (
    fixtures: { ofFile: FileWorlds },
    use: (world: World) => Promise<void>,
    info: TestInfo,
  ) => Promise<void>,
  { timeout: number },
] {
  return [
    async ({ ofFile }, use, info) => {
      const since = new Date().toISOString();
      const world = await ofFile.get(
        key,
        (folder) => startWorld(built(), options, folder),
        (w) => w.close(),
      );
      await use(world);
      await attachService(world, since, info);
    },
    // Starting a world with thousands of tasks takes a while on a loaded machine.
    { timeout: 300_000 },
  ];
}

export const test = base.extend<
  {
    ofFile: FileWorlds;
    copies: World;
    world: World;
    bulk: World;
    finished: World;
    runs: World;
    restartable: World;
    large: World;
    monitored: World;
    t3: T3World;
    tree: World;
    routines: World;
    agentRoutines: World;
    demo: World;
    demoRuns: World;
  },
  { worlds: FileWorlds }
>({
  // A test's routes end with the test. One that still passes a request on when its test ends (the
  // page asks again on a timer) is rejected then, and that failed whichever test ran next.
  context: async ({ context }, use, info) => {
    stillOnTheClock(context);
    // Firefox hands a file chooser to Playwright in two processes: the page tells Playwright, then
    // the browser asks whether to open its own. A wait for the chooser that ends between the two
    // leaves the browser's own chooser open, and that input takes no press again. A listener for
    // the page's whole life keeps every chooser with Playwright.
    context.on("page", (page) => page.on("filechooser", () => undefined));
    const timeline = await PageTimeline.watch(context);
    await use(context);
    // A file's tests share its worlds: a write the page sent and the test did not wait for is
    // answered before the next test reads the world, however slow the machine.
    await timeline.settled(SETTLE_MS);
    const text = timeline.text();
    if (info.status !== info.expectedStatus && text !== "") {
      await attachFiles([{ name: "page-timeline.txt", text }], info);
    }
    for (const page of context.pages()) await page.unrouteAll({ behavior: "ignoreErrors" });
    await context.unrouteAll({ behavior: "ignoreErrors" });
  },
  worlds: [
    // Playwright reads the fixtures a function takes from its first parameter: none here.
    // eslint-disable-next-line no-empty-pattern
    async ({}, use) => {
      const worlds = new FileWorlds();
      try {
        await use(worlds);
      } finally {
        await worlds.closeAll();
      }
    },
    { scope: "worker", timeout: 240_000 },
  ],
  // For every test, also one that asks for no world: the last file's worlds close before it runs.
  ofFile: [
    async ({ worlds }, use, info) => {
      await worlds.enter(`${info.file}#${String(info.repeatEachIndex)}`);
      await use(worlds);
      await worlds.attachUnstarted(info);
    },
    { auto: true, timeout: 240_000 },
  ],
  world: fileWorld("world"),
  // Mira with 5,000 more open tasks.
  bulk: fileWorld("bulk", { bulk: BULK_TASKS }),
  // Mira with thousands of finished tasks.
  finished: fileWorld("finished", { finished: FINISHED_TASKS }),
  // The fake Codex can run tasks here too.
  runs: fileWorld("runs", { runs: true }),
  // For the tests that stop and start its service, so no test of the file meets that in `world`.
  restartable: fileWorld("restartable"),
  // Mira grown to the size of a space in use.
  large: fileWorld("large", { large: true }),
  // The fake `ttam` as the Agent Monitor, and the fake Codex, so a task can have a background run
  // beside an agent in a terminal.
  monitored: fileWorld("monitored", { monitor: true, runs: true }),
  // Mira's world with a space on the new storage, four levels of projects deep (tree.ts).
  tree: fileWorld("tree", { tree: true }),
  // The tree space again, with the clock its routines are walked through the weeks by.
  routines: fileWorld("routines", { tree: true, clock: true }),
  // The same, with the fake Codex: a routine an agent does runs in it.
  agentRoutines: fileWorld("agent-routines", { tree: true, clock: true, runs: true }),
  // The demo space beside Mira's, made today, with the runs and backups a space in use has.
  demo: fileWorld("demo", { demo: true }),
  // The demo space with the fake Codex, which can run on it.
  demoRuns: fileWorld("demo-runs", { demo: true, runs: true }),
  // A T3 Code instance whose T3 is a fake server in this worker. Its T3 runs and is not paired.
  t3: [
    async ({ ofFile }, use, info) => {
      const since = new Date().toISOString();
      const t3 = await ofFile.get(
        "t3",
        async (worldIn) => {
          const folder = mkdtempSync(join(tmpdir(), "ttasks-e2e-t3-"));
          const fake = await FakeT3.start(join(folder, "t3home"));
          try {
            // The monitor too: the Agents page shows a task's T3 thread with its picture.
            return {
              world: await startWorld(built(), { t3: fake.home, monitor: true }, worldIn),
              fake,
              folder,
            };
          } catch (error) {
            await fake.stop();
            rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
            throw error;
          }
        },
        async ({ world, fake, folder }) => {
          try {
            await world.close();
          } finally {
            await fake.stop();
            rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
          }
        },
      );
      await use(t3);
      await attachService(t3.world, since, info);
    },
    { timeout: 240_000 },
  ],
  // A world of each test's own for the tests that close its space and open a restored copy of it:
  // each starts from the space as it was made, also when it runs again. With the fake Codex, so a
  // backup can hold a run that works.
  copies: [
    // eslint-disable-next-line no-empty-pattern
    async ({}, use, info) => {
      const since = new Date().toISOString();
      const world = await startWorld(built(), { runs: true });
      try {
        await use(world);
        await attachService(world, since, info);
      } finally {
        await world.close();
      }
    },
    { timeout: 240_000 },
  ],
});
