// pnpm phone-emulator --app <apk> --test <apk> [--shots <folder>]: the phone app on a running
// Android emulator against the real service in this process, counted on the computer's side of the
// link; with --shots, a picture of each state the screen reaches, for the pull request.
//
// 1. A pairing code from Settings > Phones goes to the emulator as a file, never on a command line.
// 2. Inside the installed app (apps/phone/android-test), a wrong pin fails the handshake: the phone
//    reaches the listener's port and makes no upgrade, so it sent nothing of its own.
// 3. The screen a person meets: Scan the code, the code read (handed to the open scanner from inside
//    the app, as an emulator has no camera to see it), the phone named, Pair, Connected: one phone,
//    by its name.
// 4. The app is force-stopped and started as a person starts it: it opens the link again without a
//    code, the computer serves it, and the screen shows the space and Connected. Sent to the
//    background and brought back, it opens the link again.
// 5. Today: a task the computer adds shows without a pull; its box checks it off, with Undo, and the
//    check-off reaches the computer; a capture reaches it once. A task's card opens from Today,
//    shows a note the computer adds while it is open, and Back returns to Today. A task an agent
//    changed shows under Changes, and its card opens from there. A subtask's subtask opens card
//    over card, and Back goes one at a time. A finished task found on the computer leaves Search as
//    it is moved to the Trash there. With the service stopped, a check-off waits, outlasts a
//    restart of the app, and arrives once the service is back.
// 6. The phone is removed on the computer. Started again, the app is told so, forgets the pairing
//    and offers to scan a code; started once more, it is not paired and opens no connection.
//
// The emulator reaches this computer's loopback as 10.0.2.2, so that is the code's address. Fixture
// data only. It exits with 0 when every step held and 1 at the first that did not.
import "../../packages/bridge/src/safe-exit.ts";
import { execFile } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { Server } from "node:https";
import { createServer } from "node:net";
import { join } from "node:path";
import { parseArgs, promisify } from "node:util";
import { ANDROID_APP_ID } from "../../packages/brand/src/index.ts";
import { SPACE_HEADER } from "../../packages/service/src/http/app.ts";
import { post } from "../../packages/service/test/http-client.ts";
import { classSession } from "../../packages/service/test/ops-helpers.ts";
import { httpWorld, signIn } from "../../packages/service/test/http-world.ts";

const { values } = parseArgs({
  options: { app: { type: "string" }, test: { type: "string" }, shots: { type: "string" } },
  strict: true,
});
if (values.app === undefined || values.test === undefined) {
  console.error("usage: pnpm phone-emulator --app <apk> --test <apk>");
  process.exit(2);
}
const { app, test, shots } = values;
// adb pull writes only into a folder that is there.
if (shots !== undefined) mkdirSync(shots, { recursive: true });

const PAIRING_FILE = "/data/local/tmp/ttasks-pairing.txt";
const RUNNER = `${ANDROID_APP_ID}.test/androidx.test.runner.AndroidJUnitRunner`;

// What reaches the listener, counted where it arrives: a TCP connection and a WebSocket upgrade.
const seen = { connections: 0, upgrades: 0 };
// eslint-disable-next-line @typescript-eslint/unbound-method -- called below with the server as `this`
const emit = Server.prototype.emit;
Server.prototype.emit = function (this: Server, event: string | symbol, ...args: unknown[]) {
  if (event === "connection") seen.connections += 1;
  if (event === "upgrade") seen.upgrades += 1;
  return emit.call(this, event, ...args);
} as typeof emit;
const reset = () => {
  seen.connections = 0;
  seen.upgrades = 0;
};

// Never synchronous: the service answering the emulator runs in this process.
const run = promisify(execFile);
const adb = async (...args: string[]): Promise<string> =>
  (await run("adb", args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 })).stdout;

/** A picture of the screen as it is, for the pull request, when `--shots` names a folder. */
async function shot(name: string): Promise<void> {
  if (shots === undefined) return;
  const png = await run("adb", ["exec-out", "screencap", "-p"], {
    encoding: "buffer",
    maxBuffer: 64 * 1024 * 1024,
  });
  writeFileSync(join(shots, `${name}.png`), png.stdout);
}

function check(holds: boolean, what: string): void {
  console.log(`${holds ? "ok  " : "FAIL"} ${what}`);
  if (!holds) throw new Error(what);
}

/** Instrumented tests that failed: the run goes on to the next one, and fails at its end. */
const missed: string[] = [];

/** A check of the phone's own test: a failure is printed with its screen, and the run goes on. */
function checkPhone(holds: boolean, what: string): void {
  console.log(`${holds ? "ok  " : "FAIL"} ${what}`);
  if (!holds) missed.push(what);
}

/** Runs one method of the installed app's LinkTest; failed, it prints the screen it left. */
async function instrument(method: string): Promise<boolean> {
  const out = await adb(
    "shell",
    "am",
    "instrument",
    "-w",
    "-e",
    "class",
    `${ANDROID_APP_ID}.LinkTest#${method}`,
    RUNNER,
  );
  const passed = out.includes("OK (1 test)");
  if (!passed) {
    console.log(out);
    const kept = `/sdcard/Android/data/${ANDROID_APP_ID}/files/`;
    try {
      const views = await adb("shell", "cat", `${kept}failed.xml`);
      const words = [...views.matchAll(/ text="([^"]+)"/gu)].map((m) => m[1]);
      console.log(`${method}: the screen showed: ${JSON.stringify(words)}`);
      if (shots !== undefined) {
        await adb("pull", `${kept}failed.png`, join(shots, `failed-${method}.png`));
      }
    } catch {
      // It failed before it looked at the screen.
    }
  }
  for (const [, line] of out.matchAll(/^seen: (.*)$/gm)) {
    console.log(`${method}: ${String(line)}`);
  }
  return passed;
}

/** Waits for `holds`, asking every half second, for at most `ms`. */
async function until(holds: () => boolean | Promise<boolean>, ms: number): Promise<boolean> {
  const deadline = Date.now() + ms;
  while (!(await holds())) {
    if (Date.now() > deadline) return false;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  return true;
}

/** A port free now: the service comes back on it after a restart, where the phone looks for it. */
const port = await new Promise<number>((resolve, reject) => {
  const probe = createServer();
  probe.once("error", reject);
  probe.listen(0, "127.0.0.1", () => {
    const address = probe.address();
    probe.close(() => {
      resolve(typeof address === "object" && address !== null ? address.port : 0);
    });
  });
});
const link = { link: { host: "127.0.0.1", ports: [port], addresses: () => ["10.0.2.2"] } };
const world = await httpWorld("phone-emulator", link);
let failed = false;
try {
  let { token } = await signIn(world);
  const machine = async (action: string, body: unknown) => {
    const reply = await post(world.port(), `/api/v1/machine/${action}`, body, { token });
    return (JSON.parse(reply.body) as { result: Record<string, unknown> }).result;
  };
  /** An operation as the page calls it, in the space Mira. */
  const op = async (name: string, body: unknown) => {
    const reply = await post(world.port(), `/api/v1/op/${name}`, body, {
      token,
      headers: { [SPACE_HEADER]: "Mira" },
    });
    const parsed = JSON.parse(reply.body) as { result?: Record<string, unknown> };
    return { status: reply.status, result: parsed.result };
  };
  /** A task added on the computer, in Focus so Today shows it. */
  const added = async (title: string) => {
    const made = await op("task.add", {
      tasks: [{ title, focus: true }],
      request_id: `fixture-${String(Date.now())}-${title.length.toString()}`,
    });
    const ref = (made.result?.["tasks"] as { ref: string }[] | undefined)?.[0]?.ref;
    if (ref === undefined) throw new Error(`task.add answered ${String(made.status)}`);
    return ref;
  };
  const lifecycle = async (ref: string) =>
    ((await op("task.get", { task: ref })).result?.["task"] as { lifecycle?: string } | undefined)
      ?.lifecycle;
  const found = async (words: string) => (await op("task.search", { q: words })).result?.["total"];
  /** A picture the app's own test took, for the pull request; one it did not get to is skipped. */
  const pull = async (from: string, name: string) => {
    if (shots === undefined) return;
    try {
      await adb(
        "pull",
        `/sdcard/Android/data/${ANDROID_APP_ID}/files/${from}`,
        join(shots, `${name}.png`),
      );
    } catch {
      console.log(`no picture ${from}: its test did not get there`);
    }
  };
  const phones = async () =>
    (await machine("phones", {}))["phones"] as {
      id: string;
      name: string;
      last_used_at: string | null;
    }[];
  const restart = async () => {
    await adb("shell", "am", "force-stop", ANDROID_APP_ID);
    reset();
    await adb("shell", "am", "start", "-W", "-n", `${ANDROID_APP_ID}/.MainActivity`);
  };
  /** Whether the screen shows every one of `texts`; when not, what it shows is printed. */
  const shows = async (...texts: string[]) => {
    let xml = "";
    const found = await until(async () => {
      await adb("shell", "uiautomator", "dump", "/sdcard/ttasks-ui.xml");
      xml = await adb("shell", "cat", "/sdcard/ttasks-ui.xml");
      return texts.every((text) => xml.includes(`text="${text}"`));
    }, 60_000);
    if (!found) {
      const shown = [...xml.matchAll(/ text="([^"]+)"/gu)].map((m) => m[1]);
      const app = / package="([^"]+)"/u.exec(xml)?.[1];
      console.log(`the screen (${String(app)}) shows: ${JSON.stringify(shown)}`);
    }
    return found;
  };

  await adb("install", "-r", app);
  await adb("install", "-r", test);
  // The scanner opens on the camera a person allows when it asks; here it is allowed beforehand.
  await adb("shell", "pm", "grant", ANDROID_APP_ID, "android.permission.CAMERA");

  const made = await machine("phone_pair", { space: "Mira" });
  const file = join(world.root, "pairing.txt");
  writeFileSync(file, made["code"] as string, { mode: 0o600 });
  await adb("push", file, PAIRING_FILE);

  reset();
  checkPhone(await instrument("wrongPin"), "a wrong pin fails the handshake on the pin");
  check(seen.connections > 0, `the phone reached the listener (${String(seen.connections)} TCP)`);
  check(seen.upgrades === 0, `and made no upgrade (${String(seen.upgrades)})`);

  reset();
  checkPhone(
    await instrument("pairsThroughTheScreen"),
    "Scan the code, the code pasted into its field, Pair, the phone named, Pair: the screen says Connected",
  );
  check(seen.upgrades > 0, `the code went to the computer (${String(seen.upgrades)} upgrades)`);
  if (shots !== undefined) {
    await pull("code.png", "2-code");
    await pull("name.png", "2-name");
  }
  const paired = await phones();
  check(paired.length === 1 && paired[0]?.name === "Emulator", "one phone is paired, by its name");
  const before = paired[0]?.last_used_at;

  await restart();
  // The computer touches a phone it serves.
  check(
    await until(async () => (await phones())[0]?.last_used_at !== before, 120_000),
    `the started app was served again without a code (${String(seen.upgrades)} upgrade)`,
  );
  check(await shows("Mira", "Connected"), "the screen shows the space and Connected");
  await shot("3-connected");
  check((await phones()).length === 1, "still one paired phone");

  const resumed = (await phones())[0]?.last_used_at;
  await adb("shell", "input", "keyevent", "KEYCODE_HOME");
  reset();
  await adb("shell", "am", "start", "-W", "-n", `${ANDROID_APP_ID}/.MainActivity`);
  check(
    await until(async () => (await phones())[0]?.last_used_at !== resumed, 60_000),
    `back in front, it opened the link again (${String(seen.upgrades)} upgrade)`,
  );
  check(await shows("Mira", "Connected"), "and the screen shows Connected");
  checkPhone(
    await instrument("scannerReads"),
    "the scanner, from Browse, reads what it is handed and what is typed alike, and says a text is no pairing code",
  );
  await restart();

  const water = await added("Water the plants");
  check(await shows("Focus", "Water the plants"), "a task the computer adds shows on Today");
  await shot("4-today");
  checkPhone(await instrument("checksOff"), "its box checks it off, with Undo for a moment");
  await pull("checked.png", "5-checked");
  // In front again, so anything the end of the test cut off is sent.
  await restart();
  check(
    await until(async () => (await lifecycle(water)) === "completed", 60_000),
    "the check-off reached the computer",
  );
  // The computer's side first, so a failure says which side it was.
  const captured = await instrument("captures");
  check(
    await until(async () => (await found('"Buy milk"')) === 1, 60_000),
    "a capture, a title and Add, reached the computer once",
  );
  check(captured, "and the screen says where it went: Added to Inbox");
  await pull("capture.png", "6-capture");
  // The end of an instrumented test ends the app's process, as Android ends it in the background.
  checkPhone(await instrument("typesDraft"), "words typed into the capture and not sent");
  checkPhone(
    await instrument("findsDraft"),
    "are in the field when the app starts again, and Add sends them",
  );
  check(
    await until(async () => (await found('"Pick up the parcel"')) === 1, 60_000),
    "the kept words reached the computer once",
  );
  // Start it as a person does.
  await restart();

  // A task's card: opened from Today, a note the computer adds while it is open, and back.
  // With what the task's sheet shows as rows and sections: a brief, a description, a priority and a due.
  const cardMade = await op("task.add", {
    tasks: [
      {
        title: "Read the card",
        focus: true,
        priority: 1,
        due: "+3d",
        brief: "Check what the computer added",
        description: "The description, as the task's window shows it.",
        sources: [{ kind: "ticket", title: "Fixture ticket", who: "A reader" }],
      },
    ],
    request_id: `fixture-${String(Date.now())}-card`,
  });
  const card = (cardMade.result?.["tasks"] as { ref: string }[] | undefined)?.[0]?.ref ?? "";
  const note = async (text: string) =>
    op("entry.add", {
      task: card,
      kind: "note",
      text,
      request_id: `fixture-${String(Date.now())}-note`,
    });
  await note("First note on the card");
  await op("page.write", {
    action: "create",
    on: card,
    title: "The card's page",
    brief: "What a reader finds in it",
    body: "The page's text.",
    request_id: `fixture-${String(Date.now())}-card-page`,
  });
  check(await shows("Read the card"), "a task to read shows on Today");
  const files = `/sdcard/Android/data/${ANDROID_APP_ID}/files/`;
  const opening = instrument("opensCard");
  check(
    await until(async () => (await adb("shell", "ls", files)).includes("card-open"), 120_000),
    "its card opened from Today, with its note",
  );
  await note("A note while the card is open");
  check(
    await opening,
    "the note the computer added shows on the open card, and Back returns to Today",
  );
  await pull("card.png", "7-card");
  await restart();
  checkPhone(
    await instrument("cardSheet"),
    "the card is a sheet at two thirds over the list: a drag up fills the screen, a drag down brings it back and another closes it, and a tap above it or Back closes it",
  );
  await pull("sheet.png", "17-sheet");
  await pull("sheet-full.png", "18-sheet-full");
  await restart();
  checkPhone(
    await instrument("pageInSheet"),
    "a page opened from the card in its sheet: Back returns to the card where it was, and a drag down and a tap above close the sheet",
  );
  await pull("sheet-sources.png", "19-sheet-sources");
  await restart();

  // What an agent did: a task it changed shows under Changes, and its card opens from there.
  const agentTask = await op("task.add", {
    tasks: [{ title: "Changed by an agent", inbox: true }],
    request_id: `fixture-${String(Date.now())}-agent-task`,
  });
  const changed = (agentTask.result?.["tasks"] as { ref: string }[] | undefined)?.[0]?.ref ?? "";
  const agent = await classSession(world.home, world.service.endpoint.path, "cli-agent", {
    CLAUDECODE: "1",
  });
  try {
    await agent.call(
      "op/call",
      {
        op: "entry.add",
        input: {
          task: changed,
          kind: "progress",
          text: "Fixture: an agent looked into it.",
          request_id: `fixture-${String(Date.now())}-agent-entry`,
        },
        space: "Mira",
      },
      { timeoutMs: 60_000 },
    );
  } finally {
    agent.close();
  }
  check(
    await shows("Changes", "Changed by an agent"),
    "a task an agent changed shows under Changes",
  );
  await shot("10-changes");
  checkPhone(
    await instrument("opensChange"),
    "its card opens from Changes, with what the agent wrote",
  );
  await pull("change-card.png", "11-change-card");
  await restart();

  // The bar and Browse: the Inbox holds the capture, and a project opens its list. An add makes
  // only a path's last level, so Garden is made first.
  for (const [name, body] of [
    [
      "group.manage",
      { action: "create", path: "Garden", request_id: `fixture-${String(Date.now())}-garden` },
    ],
    [
      "task.add",
      {
        tasks: [{ title: "Prune the roses", under: "Garden/Roses" }],
        request_id: `fixture-${String(Date.now())}-roses`,
      },
    ],
  ] as const) {
    const made = await op(name, body);
    if (made.result === undefined) throw new Error(`${name} answered ${String(made.status)}`);
  }
  checkPhone(
    await instrument("browses"),
    "the Inbox lists the capture, Browse the views and projects, a project its tasks, and Back goes up to Today",
  );
  await pull("inbox.png", "12-inbox");
  await pull("browse.png", "13-browse");
  await pull("project.png", "14-project");
  checkPhone(
    await instrument("newTaskSheet"),
    "the plus opens the new task's sheet; a date, a priority and a project become chips and the task's place; Back closes it",
  );
  await pull("new-task.png", "20-new-task");
  await pull("new-task-chips.png", "21-new-task-chips");
  checkPhone(
    await instrument("searches"),
    "Search says what it searches and finds a task and a project as words are typed; Back closes the keyboard and keeps the results, a result opens the card, and Back returns to the results, then to Today",
  );
  await pull("search-none.png", "15-search-none");
  await pull("search.png", "16-search");
  await restart();

  // Found by the computer only: a finished task, and an open one by a word in its description.
  const lantern = await added("Fixture lantern finished");
  const lanternAt = (await op("task.get", { task: lantern })).result?.["as_of"];
  await op("task.finish", {
    task: lantern,
    base: lanternAt,
    request_id: `fixture-${String(Date.now())}-lantern-done`,
  });
  const dropped = await added("Fixture lantern dropped");
  await op("task.finish", {
    task: dropped,
    status: "dropped",
    base: (await op("task.get", { task: dropped })).result?.["as_of"],
    request_id: `fixture-${String(Date.now())}-lantern-dropped`,
  });
  await op("task.add", {
    tasks: [
      {
        title: "Fixture open task with a word inside",
        description: "Fixture: the brass lantern by the door.",
      },
    ],
    request_id: `fixture-${String(Date.now())}-lantern-inside`,
  });
  // Moved to the Trash and restored on the computer while the results show, as the test marks.
  const searching = instrument("searchesAll");
  const marked = async (name: string) =>
    until(async () => (await adb("shell", "ls", files)).includes(name), 120_000);
  const lanternBase = async () => (await op("task.get", { task: lantern })).result?.["as_of"];
  check(await marked("found-shown"), "the finished task found on the computer shows");
  await op("task.delete", {
    tasks: [lantern],
    base: await lanternBase(),
    request_id: `fixture-${String(Date.now())}-lantern-trash`,
  });
  check(await marked("found-gone"), "moved to the Trash on the computer, it left the results");
  await op("task.delete", {
    tasks: [lantern],
    restore: true,
    base: await lanternBase(),
    request_id: `fixture-${String(Date.now())}-lantern-restore`,
  });
  checkPhone(
    await searching,
    "Search shows what only the computer found under the phone's own, with where it matched; a finished one opens read-only, Checked off, a dropped one Dropped; moved to the Trash it leaves the results at once, and restored it comes back",
  );
  await pull("search-all.png", "26-search-all");
  await pull("search-trashed.png", "32-search-trashed");
  await restart();

  // A task with steps: two open, one finished.
  const trip = await added("Plan the trip");
  const stepped = await op("task.add", {
    tasks: ["Book the train", "Pack the bag", "Renew the passport"].map((title) => ({
      title,
      under: trip,
    })),
    request_id: `fixture-${String(Date.now())}-steps`,
  });
  const [, pack, passport] = (stepped.result?.["tasks"] as { ref: string }[] | undefined) ?? [];
  const passed = (await op("task.get", { task: passport?.ref })).result?.["as_of"];
  await op("task.finish", {
    task: passport?.ref,
    base: passed,
    request_id: `fixture-${String(Date.now())}-step-done`,
  });
  const stepsOf = async (title: string) => {
    const got = (await op("task.get", { task: trip })).result?.["task"] as
      { subtasks?: { title: string; lifecycle: string }[] } | undefined;
    return (got?.subtasks ?? []).filter((s) => s.title === title);
  };
  check(await shows("Plan the trip"), "a task with steps shows");
  checkPhone(
    await instrument("stepsInSheet"),
    "its sheet shows its steps, the finished one quiet; a step checked off and one added there; a step opens in the same sheet, and Back returns to its task",
  );
  await pull("steps.png", "24-steps");
  await pull("subtask-row.png", "28-subtask-row");
  await pull("card-undo.png", "29-card-undo");
  await pull("card-end.png", "30-card-end");
  await restart();
  check(
    await until(async () => (await lifecycle(pack?.ref ?? "")) === "completed", 120_000),
    "the step checked off on the phone is finished on the computer",
  );
  check(
    (await stepsOf("Fixture step from the phone")).length === 1,
    "and the step added there is under its task, once",
  );

  // A task, its subtask and the subtask's own, found by Search: none of them on Today.
  let above = "";
  for (const title of [
    "Fixture move house",
    "Fixture pack the kitchen",
    "Fixture wrap the plates",
  ]) {
    const made = await op("task.add", {
      tasks: [{ title, ...(above === "" ? {} : { under: above }) }],
      request_id: `fixture-${String(Date.now())}-${title.length.toString()}-trail`,
    });
    above = (made.result?.["tasks"] as { ref: string }[] | undefined)?.[0]?.ref ?? "";
    if (above === "") throw new Error(`task.add answered ${String(made.status)}`);
  }
  checkPhone(
    await instrument("subtaskTrail"),
    "a subtask's subtask opened from its task's card names its task, and Back goes one card at a time; checked off there, its status says so until Undo; found by Search, a subtask's name of its task opens the task, and Back returns; checked off and its task opened before Undo ends, it leaves alone and the task stays",
  );
  await pull("subtask-trail.png", "33-subtask-trail");
  await pull("card-checked.png", "34-card-checked");
  await pull("trail-back.png", "35-trail-back");
  await restart();

  const vet = await added("Call the vet");
  check(await shows("Call the vet"), "a second task shows");
  // A task an agent asked on, to answer with a note while the computer is away.
  const asked = await added("Answer the agent");
  const asker = await classSession(world.home, world.service.endpoint.path, "cli-agent", {
    CLAUDECODE: "1",
  });
  try {
    await asker.call(
      "op/call",
      {
        op: "entry.add",
        input: {
          task: asked,
          kind: "question",
          text: "Fixture: which of the two exports?",
          request_id: `fixture-${String(Date.now())}-agent-question`,
        },
        space: "Mira",
      },
      { timeoutMs: 60_000 },
    );
  } finally {
    asker.close();
  }
  check(await shows("Answer the agent"), "a task an agent asked on shows");
  await world.stop();
  checkPhone(
    await instrument("checksOffAway"),
    "with the service stopped, the check-off waits, and the screen says so",
  );
  await restart();
  check(
    await shows("1 change waits for the computer."),
    "started again without the service, it still waits",
  );
  await shot("8-away");
  checkPhone(
    await instrument("writesNoteAway"),
    "with the service stopped, a note on a task waits beside its field; the first Back hides the keyboard, the next closes the sheet",
  );
  await pull("note-waits.png", "22-note-waits");
  await restart();
  checkPhone(
    await instrument("addsStepAway"),
    "with the service stopped, a step added to a task waits in its Steps",
  );
  await pull("step-waits.png", "25-step-waits");
  checkPhone(
    await instrument("searchesAway"),
    "with the service stopped, Search finds what the phone holds and says what waits for the computer",
  );
  await pull("search-away.png", "27-search-away");
  await restart();
  check(
    await shows("3 changes wait for the computer."),
    "started again without the service, the note and the step wait too",
  );
  await world.restart(link);
  ({ token } = await signIn(world));
  check(
    await until(async () => (await lifecycle(vet)) === "completed", 120_000),
    "with the service back, the check-off reached it",
  );
  const answered = async (text: string) => {
    const got = (await op("task.get", { task: asked })).result?.["task"] as
      { notes?: { text: string }[] } | undefined;
    return (got?.notes ?? []).filter((n) => n.text === text).length;
  };
  check(
    await until(async () => (await answered("Fixture answer from the phone")) === 1, 120_000),
    "and the note reached it, once",
  );
  check(
    await until(async () => (await stepsOf("Fixture step written away")).length === 1, 120_000),
    "and the step reached its task, once",
  );
  const rows = (await op("task.search", { q: '"Answer the agent"' })).result?.["rows"] as
    { questions?: unknown[] }[] | undefined;
  check(
    rows?.length === 1 && (rows[0]?.questions ?? []).length === 0,
    "and the question it answers no longer waits",
  );
  checkPhone(
    await instrument("writesNoteHere"),
    "on the phone the question is gone from the card, and a note sent with the sheet open comes into its thread, in sight above the field",
  );
  await pull("note-landed.png", "23-note-landed");
  await restart();
  check(
    (await answered("Fixture second note from the phone")) === 1,
    "and that note is on the task once",
  );
  // A note that answers a question: the question's block above the thread goes as the note lands,
  // after Send has scrolled, and the thread moves up under the scroll.
  const askedAgain = await added("Fixture asked again");
  const again = await classSession(world.home, world.service.endpoint.path, "cli-agent", {
    CLAUDECODE: "1",
  });
  try {
    await again.call(
      "op/call",
      {
        op: "entry.add",
        input: {
          task: askedAgain,
          kind: "question",
          text: "Fixture: the long way or the short one, and which of the two bridges on the way?",
          request_id: `fixture-${String(Date.now())}-agent-question-again`,
        },
        space: "Mira",
      },
      { timeoutMs: 60_000 },
    );
  } finally {
    again.close();
  }
  checkPhone(
    await instrument("noteAnswersInSight"),
    "a note that answers a question stays in sight as the question's block above the thread goes",
  );
  await pull("note-answers.png", "31-note-answers");
  await restart();
  check(await shows("Connected"), "and Today is live again");
  check((await found('"Buy milk"')) === 1, "and the capture is still there once");

  // A code that waits keeps the listener open after the last phone is removed, so the app hears it.
  await machine("phone_pair", { space: "Mira" });
  await machine("phone_remove", { phone: paired[0]?.id });
  await restart();
  check(
    await shows("This phone was removed on the computer.", "Scan the code"),
    `the started app is told it was removed (${String(seen.upgrades)} upgrade)`,
  );
  await shot("9-removed");
  await restart();
  check(
    await shows("Not paired with a computer.", "Scan the code"),
    "started again, it is not paired",
  );
  check(seen.connections === 0, `and opens no connection (${String(seen.connections)} TCP)`);
  await shot("1-not-paired");
  if (missed.length > 0) throw new Error(`the phone's own tests failed: ${missed.join("; ")}`);
} catch (error) {
  failed = true;
  console.error(error instanceof Error ? error.message : error);
  console.error(
    `the listener saw ${String(seen.connections)} TCP and ${String(seen.upgrades)} upgrades`,
  );
  // The screen as an instrumented test left it when it failed: its words, and its picture.
  const kept = `/sdcard/Android/data/${ANDROID_APP_ID}/files/`;
  try {
    const views = await adb("shell", "cat", `${kept}failed.xml`);
    const words = [...views.matchAll(/ text="([^"]+)"/gu)].map((m) => m[1]);
    console.error(`the screen showed: ${JSON.stringify(words)}`);
    if (shots !== undefined) await adb("pull", `${kept}failed.png`, join(shots, "failed.png"));
  } catch {
    // No instrumented test failed: it was a check of the computer's side.
  }
  // The app's side of what failed: the link, TLS and the test runner, not the whole log.
  const log = await adb("logcat", "-d", "-v", "brief");
  console.error(
    log
      .split("\n")
      .filter((line) =>
        /ttasks|okhttp|ssl|tls|conscrypt|keystore|TestRunner|AndroidRuntime/iu.test(line),
      )
      .slice(-200)
      .join("\n"),
  );
} finally {
  try {
    await adb("shell", "rm", "-f", PAIRING_FILE);
  } catch {
    // The emulator is thrown away with the job.
  }
  await world.close();
}
process.exit(failed ? 1 : 0);
