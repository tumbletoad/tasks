// The phone's link against a real service in this process: Settings > Phones makes a code, a phone
// built from Node's TLS pairs with it, and everything it may and may not do is tried. The phone
// listens on loopback here; on a computer it listens on the private network. Fixture data only.
import { mkdirSync } from "node:fs";
import { hostname } from "node:os";
import { connect as netConnect } from "node:net";
import { join } from "node:path";
import { connect } from "node:tls";
import { AppError, registry } from "@ttasks/contracts";
import { afterEach, describe, expect, test } from "vitest";
import { SPACE_HEADER } from "../src/http/app.ts";
import { PHONE_CALLS, phoneError } from "../src/link/allowed.ts";
import { opCall } from "../src/ops/index.ts";
import { readRoutine } from "../src/ops/routines.ts";
import { treeQuestionWaits } from "@ttasks/storage";
import { LINK_PATH, LINK_PROTOCOL } from "@ttasks/contracts/link";
import { PAIRING_MS } from "../src/link/service.ts";
import { post } from "./http-client.ts";
import { httpWorld, signIn, type HttpWorld } from "./http-world.ts";
import {
  openLink,
  phoneKey,
  readPairing,
  tlsTo,
  type Pairing,
  type PhoneLink,
  type PhoneKey,
} from "./phone-client.ts";

const SLOW = { timeout: 300_000 };
/** An agent's instance key and session, as the actor of what it writes: never told to a phone. */
const INSTANCE = "codex-fixture-instance";
const SESSION = "se_fixturesession00000000001";

const worlds: HttpWorld[] = [];
afterEach(async () => {
  for (const w of worlds.splice(0)) await w.close();
});

interface Page {
  readonly world: HttpWorld;
  readonly token: string;
  /** Moves the service's clock on. */
  advance(ms: number): void;
  machine(
    action: string,
    body: unknown,
  ): Promise<{ status: number; result: Record<string, unknown> }>;
  /** A new code for the space Mira. */
  code(): Promise<{ pairing: Pairing; ticket: string }>;
}

async function page(label: string): Promise<Page> {
  let offset = 0;
  const world = await httpWorld(label, {
    now: () => Date.now() + offset,
    link: {
      host: "127.0.0.1",
      ports: [0],
      addresses: () => ["127.0.0.1"],
      peerAllowed: () => true,
      refuseMs: 10,
    },
  });
  worlds.push(world);
  const { token } = await signIn(world);
  const machine = async (action: string, body: unknown) => {
    const reply = await post(world.port(), `/api/v1/machine/${action}`, body, { token });
    const parsed = JSON.parse(reply.body) as Record<string, unknown> & {
      result?: Record<string, unknown>;
    };
    return { status: reply.status, result: parsed.result ?? parsed };
  };
  return {
    world,
    token,
    advance: (ms) => {
      offset += ms;
    },
    machine,
    code: async () => {
      const made = await machine("phone_pair", { space: "Mira" });
      expect(made.status).toBe(200);
      return {
        pairing: readPairing(made.result["code"] as string),
        ticket: made.result["ticket"] as string,
      };
    },
  };
}

const addrOf = (pairing: Pairing): string => pairing.addrs[0] ?? "";

async function paired(p: Page, key: PhoneKey = phoneKey()) {
  const { pairing, ticket } = await p.code();
  const opened = await openLink(addrOf(pairing), pairing.pin, key, {
    space: pairing.space.id,
    pair: { code: pairing.code, name: "Test phone", platform: "android" },
  });
  if (opened.kind !== "served") throw new Error(`pairing was ${opened.kind}`);
  return { key, pairing, ticket, link: opened.link, hello: opened.hello };
}

/** How many open tasks of this title the phone's own snapshot holds. */
const countInFeed = async (link: PhoneLink, title: string) => {
  link.send({ type: "subscribe" });
  const snapshot = await link.next((m) => m["type"] === "snapshot");
  return (snapshot["tasks"] as Record<string, unknown>[]).filter((t) => t["title"] === title)
    .length;
};

const ruleOf = (body: Record<string, unknown>) =>
  (body["error"] as { data?: { rule?: string; field?: string } } | undefined)?.data;

describe("[S5.link.pairing] a phone pairs with a code from Settings > Phones, once", () => {
  test(
    "the code pairs one phone, is spent, and Settings lists the phone with Run off",
    SLOW,
    async () => {
      const p = await page("link-pair");
      const { pairing, ticket, hello, key } = await paired(p);
      expect(pairing.space.name).toBe("Mira");
      expect(hello["link"]).toMatchObject({
        space: { id: pairing.space.id, name: "Mira" },
        run: false,
      });
      const view = await p.machine("phones", { ticket });
      expect(view.result["pairing"]).toMatchObject({ state: "paired" });
      expect(view.result["phones"]).toEqual([
        expect.objectContaining({
          name: "Test phone",
          platform: "android",
          space_name: "Mira",
          run: false,
        }),
      ]);
      // The same code a second time, by another phone: refused, with no answer.
      const again = await openLink(addrOf(pairing), pairing.pin, phoneKey(), {
        space: pairing.space.id,
        pair: { code: pairing.code },
      });
      expect(again.kind).toBe("refused");
      // The paired phone comes back without a code.
      const back = await openLink(addrOf(pairing), pairing.pin, key, { space: pairing.space.id });
      expect(back.kind).toBe("served");
    },
  );

  test("a code ends when its dialog closes, and after five minutes", SLOW, async () => {
    const p = await page("link-code-end");
    const first = await p.code();
    await p.machine("phone_pair", { end: first.ticket });
    expect((await p.machine("phones", { ticket: first.ticket })).result["pairing"]).toEqual({
      state: "ended",
    });
    const closed = await openLink(addrOf(first.pairing), first.pairing.pin, phoneKey(), {
      space: first.pairing.space.id,
      pair: { code: first.pairing.code },
    }).catch(() => ({ kind: "refused" as const }));
    expect(closed.kind).toBe("refused");
    const second = await p.code();
    p.advance(PAIRING_MS + 1000);
    const late = await openLink(addrOf(second.pairing), second.pairing.pin, phoneKey(), {
      space: second.pairing.space.id,
      pair: { code: second.pairing.code },
    });
    expect(late.kind).toBe("refused");
  });
});

describe("[S5.link.pin] the phone checks the computer's key before it sends anything", () => {
  test(
    "the scanned pin is accepted; another key at the address is refused before a byte",
    SLOW,
    async () => {
      const p = await page("link-pin");
      const { pairing } = await p.code();
      const right = await tlsTo(addrOf(pairing), pairing.pin, phoneKey());
      expect(right.pinned).toBe(true);
      right.socket.destroy();
      // The phone holds a pin of another computer: it closes the connection and writes nothing.
      const other = phoneKey().pin;
      const opened = await openLink(addrOf(pairing), other, phoneKey(), {
        space: pairing.space.id,
        pair: { code: pairing.code },
      });
      expect(opened.kind).toBe("pin_rejected");
      // The code was never sent, so it still pairs the right phone.
      const later = await openLink(addrOf(pairing), pairing.pin, phoneKey(), {
        space: pairing.space.id,
        pair: { code: pairing.code },
      });
      expect(later.kind).toBe("served");
    },
  );
});

describe("[S5.link.unpaired] a peer that is not paired sees the port and the certificate, and nothing of a space", () => {
  test(
    "plain HTTP, no client certificate, another path or HTTP inside TLS is closed; an unknown key or a wrong code gets no reply",
    SLOW,
    async () => {
      const p = await page("link-unpaired");
      const { pairing } = await p.code();
      const [host = "", port = "0"] = addrOf(pairing).split(":");
      // Plain HTTP, no TLS at all: the listener answers nothing.
      const plain = await new Promise<string>((resolve) => {
        const socket = netConnect({ host, port: Number(port) }, () => {
          socket.write("GET / HTTP/1.1\r\nHost: x\r\n\r\n");
        });
        let got = "";
        socket.on("data", (d: Buffer) => {
          got += d.toString("latin1");
        });
        socket.on("error", () => undefined);
        socket.on("close", () => {
          resolve(got);
        });
      });
      expect(plain).toBe("");
      const exchange = (key: PhoneKey | undefined, request: string) =>
        new Promise<string>((resolve) => {
          const socket = connect({
            host,
            port: Number(port),
            rejectUnauthorized: false,
            minVersion: "TLSv1.3",
            ...(key === undefined ? {} : { key: key.key, cert: key.cert }),
          });
          let got = "";
          socket.on("data", (d: Buffer) => {
            got += d.toString("latin1");
          });
          socket.on("secureConnect", () => {
            socket.write(request);
          });
          socket.on("error", () => undefined);
          socket.on("close", () => {
            resolve(got);
          });
        });
      const upgrade = (path: string) =>
        `GET ${path} HTTP/1.1\r\nHost: x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n` +
        "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n";
      expect(await exchange(undefined, upgrade(LINK_PATH))).toBe("");
      expect(await exchange(phoneKey(), upgrade("/api/v1/op/task.get"))).toBe("");
      // HTTP inside TLS, with a certificate, that is no upgrade: closed with no answer.
      expect(await exchange(phoneKey(), "GET / HTTP/1.1\r\nHost: x\r\n\r\n")).toBe("");
      // A certificate and the right path, but an unknown key and no code: the open gets no reply.
      const stranger = await openLink(addrOf(pairing), pairing.pin, phoneKey(), {
        space: pairing.space.id,
      });
      expect(stranger.kind).toBe("refused");
      // A wrong code: no reply either, and the right code still pairs.
      const wrong = await openLink(addrOf(pairing), pairing.pin, phoneKey(), {
        space: pairing.space.id,
        pair: { code: "A".repeat(43) },
      });
      expect(wrong.kind).toBe("refused");
      const right = await openLink(addrOf(pairing), pairing.pin, phoneKey(), {
        space: pairing.space.id,
        pair: { code: pairing.code },
      });
      expect(right.kind).toBe("served");
    },
  );
});

describe("[S5.link.version] a paired phone on another version of the link is told this one, and Settings says which side to update", () => {
  test(
    "an older and a newer paired phone get the protocol and Settings names the side; an unknown key and a removed phone get nothing; the same phone on this protocol is served and the line goes",
    SLOW,
    async () => {
      const p = await page("link-version");
      const phone = await paired(p);
      phone.link.ws.close();
      const phoneOf = async () =>
        ((await p.machine("phones", {})).result["phones"] as Record<string, unknown>[])[0];
      const open = (protocol: number, key: PhoneKey = phone.key) =>
        openLink(addrOf(phone.pairing), phone.pairing.pin, key, {
          space: phone.pairing.space.id,
          protocol,
        });

      expect(await open(LINK_PROTOCOL - 1)).toEqual({ kind: "update", protocol: LINK_PROTOCOL });
      expect((await phoneOf())?.["update"]).toBe("phone");
      expect(await open(LINK_PROTOCOL + 1)).toEqual({ kind: "update", protocol: LINK_PROTOCOL });
      expect((await phoneOf())?.["update"]).toBe("computer");

      // A key that is not paired learns nothing from another protocol: the same silence as any.
      expect((await open(LINK_PROTOCOL - 1, phoneKey())).kind).toBe("refused");

      const served = await openLink(addrOf(phone.pairing), phone.pairing.pin, phone.key, {
        space: phone.pairing.space.id,
      });
      expect(served.kind).toBe("served");
      if (served.kind === "served") served.link.ws.close();
      expect((await phoneOf())?.["update"]).toBeNull();

      // A removed phone on another protocol is not told the protocol either.
      const other = await paired(p);
      other.link.ws.close();
      const id = (other.hello["link"] as { phone: string }).phone;
      expect((await p.machine("phone_remove", { phone: id })).status).toBe(200);
      expect((await open(LINK_PROTOCOL - 1, other.key)).kind).toBe("refused");
    },
  );
});

describe("[S5.link.rights] a paired phone calls only what its screens use, in its own space only", () => {
  test(
    "only the listed entries pass, whatever their remote class; runs watched; Run refused until switched on",
    SLOW,
    async () => {
      const p = await page("link-rights");
      const { link, hello } = await paired(p);
      for (const entry of registry) {
        const path = `/api/v1/op/${entry.name}`;
        const rule = ruleOf((await link.call(path, {})).body)?.rule;
        const listed = PHONE_CALLS[path] !== undefined;
        expect({ entry: entry.name, refused: rule === "phone_rights" }).toEqual({
          entry: entry.name,
          refused: !listed,
        });
      }
      expect(Object.keys(PHONE_CALLS).sort()).toEqual([
        "/api/v1/launch/run",
        "/api/v1/launch/runs",
        "/api/v1/launch/stop",
        "/api/v1/op/entry.add",
        "/api/v1/op/page.read",
        "/api/v1/op/task.add",
        "/api/v1/op/task.finish",
        "/api/v1/op/task.get",
        "/api/v1/op/task.reopen",
        "/api/v1/op/task.search",
      ]);
      for (const path of [
        "/api/v1/machine/apps",
        "/api/v1/space/list",
        "/api/v1/launch/folder",
        "/api/v1/auth/redeem",
      ]) {
        expect(ruleOf((await link.call(path, {})).body)?.rule).toBe("phone_rights");
      }
      const runs = await link.call("/api/v1/launch/runs", { task: "nothing" });
      expect((runs.body["error"] as { data?: { rule?: string } } | undefined)?.data?.rule).not.toBe(
        "phone_rights",
      );
      const phone = (hello["link"] as { phone: string }).phone;
      for (const path of ["/api/v1/launch/run", "/api/v1/launch/stop"]) {
        const refused = await link.call(path, {});
        expect(refused.status).toBe(403);
        expect(refused.body["error"]).toMatchObject({ data: { rule: "phone_run" } });
      }
      expect((await p.machine("phone_rights", { phone, run: true })).result).toEqual({ run: true });
      const allowed = await link.call("/api/v1/launch/run", {});
      expect(
        (allowed.body["error"] as { data?: { rule?: string } } | undefined)?.data?.rule,
      ).not.toBe("phone_run");
      await p.machine("phone_rights", { phone, run: false });
      expect((await link.call("/api/v1/launch/stop", {})).body["error"]).toMatchObject({
        data: { rule: "phone_run" },
      });
    },
  );

  test("another space: no open, no subscription", SLOW, async () => {
    const p = await page("link-space");
    const { pairing, key, link } = await paired(p);
    const elsewhere = await openLink(addrOf(pairing), pairing.pin, key, {
      space: "sp_0000000000000000000000000",
    });
    expect(elsewhere.kind).toBe("refused");
    link.send({ type: "subscribe", space: "Other" });
    expect(await link.next((m) => m["type"] === "error")).toMatchObject({ code: "forbidden" });
  });
});

describe("[S5.link.routines] a phone does not run, check off, change or write a note on a routine", () => {
  test(
    "Run, check off, reopen and a note on a routine are refused by name, whatever the phone's rights, also for a task that became a routine while the note waited",
    SLOW,
    async () => {
      const p = await page("link-routines");
      const { link, hello, pairing } = await paired(p);
      const phone = (hello["link"] as { phone: string }).phone;
      expect((await p.machine("phone_rights", { phone, run: true })).result).toEqual({ run: true });
      const made = (await opCall(
        p.world.service.ops,
        {
          class: "ui",
          env: {},
          principal: {
            audience: "user",
            actorKind: "human",
            label: "user",
            scope: "user",
            origin: "ui",
          },
        },
        {
          op: "routine.manage",
          space: pairing.space.id,
          input: {
            action: "make",
            title: "Fixture refresh",
            rule: "FREQ=DAILY;BYHOUR=7;BYMINUTE=0",
            tz: "Europe/Amsterdam",
            agent: "codex",
            words: "Fixture bring the tasks up to date.",
            request_id: "fixture-request-routine-01",
          },
        },
      )) as { routine: { ref: string; id: string } };
      const ref = made.routine.ref;
      for (const [path, body] of [
        [
          "/api/v1/op/entry.add",
          { task: ref, kind: "note", text: "Fixture note.", request_id: "fixture-request-note-r1" },
        ],
        [
          "/api/v1/op/entry.add",
          {
            task: made.routine.id,
            kind: "note",
            text: "Fixture note.",
            request_id: "fixture-request-note-r2",
          },
        ],
        [
          "/api/v1/launch/run",
          { task: ref, text: "Fixture other words.", request_id: "fixture-run-01" },
        ],
        ["/api/v1/op/task.finish", { task: ref, request_id: "fixture-finish-01" }],
        ["/api/v1/op/task.reopen", { task: ref, request_id: "fixture-reopen-01" }],
      ] as const) {
        const refused = await link.call(path, body);
        expect(refused.status).toBe(403);
        expect(ruleOf(refused.body)?.rule).toBe("phone_routine");
      }
      // A task is the phone's as before.
      const added = await link.call("/api/v1/op/task.add", {
        tasks: [{ title: "Fixture task" }],
        request_id: "fixture-request-routine-02",
      });
      const task = (added.body["result"] as { tasks: { ref: string }[] }).tasks[0]?.ref ?? "";
      const finished = await link.call("/api/v1/op/task.finish", {
        task,
        request_id: "fixture-finish-02",
      });
      expect(ruleOf(finished.body)?.rule).toBeUndefined();

      // A task an agent asked on, made a routine while the phone's note waited to be sent: the
      // note is refused when it arrives, and the question still waits, so no due run is let go.
      const asked = await link.call("/api/v1/op/task.add", {
        tasks: [{ title: "Fixture task that becomes a routine" }],
        request_id: "fixture-request-routine-03",
      });
      const later = (asked.body["result"] as { tasks: { ref: string; id: string }[] }).tasks[0];
      const laterRef = later?.ref ?? "";
      await opCall(
        p.world.service.ops,
        {
          class: "ui",
          env: {},
          principal: {
            audience: "agent",
            actorKind: "agent",
            label: `agent:${INSTANCE}:${SESSION}`,
            scope: `session:${SESSION}`,
            origin: "mcp",
          },
        },
        {
          op: "entry.add",
          space: pairing.space.id,
          input: {
            task: laterRef,
            kind: "question",
            text: "Fixture question?",
            request_id: "fixture-request-routine-04",
          },
        },
      );
      const person = {
        class: "ui",
        env: {},
        principal: {
          audience: "user",
          actorKind: "human",
          label: "user",
          scope: "user",
          origin: "ui",
        },
      } as const;
      const before = (await opCall(p.world.service.ops, person, {
        op: "task.get",
        space: pairing.space.id,
        input: { task: laterRef },
      })) as { as_of: string };
      await opCall(p.world.service.ops, person, {
        op: "routine.manage",
        space: pairing.space.id,
        input: {
          action: "make",
          from_task: laterRef,
          base: before.as_of,
          rule: "FREQ=DAILY;BYHOUR=7;BYMINUTE=0",
          tz: "Europe/Amsterdam",
          request_id: "fixture-request-routine-05",
        },
      });
      const late = await link.call("/api/v1/op/entry.add", {
        task: laterRef,
        kind: "note",
        text: "Fixture answer written while away.",
        request_id: "fixture-request-note-r3",
      });
      expect(late.status).toBe(403);
      expect(ruleOf(late.body)?.rule).toBe("phone_routine");
      const reader = p.world.service.ops.spaces().find((s) => s.id === pairing.space.id)?.reader;
      if (reader === undefined) throw new Error("the space has no reader");
      // By the storage's own rule, as the routine's line says it: a question waits for the person.
      const asks = await reader.get(
        `SELECT CASE WHEN ${treeQuestionWaits("main.")} THEN 1 ELSE 0 END AS asks ` +
          "FROM main.tasks t JOIN nodes n ON n.id = t.id WHERE t.id = $id",
        { id: later?.id ?? "" },
      );
      expect(asks?.["asks"]).toBe(1);
      expect((await readRoutine(reader, laterRef))?.row["id"]).toBe(later?.id);
    },
  );
});

describe("[S5.link.note] a paired phone writes a note on a task, and nothing else of the log", () => {
  test(
    "a note with its kind named is the person's, once per request, and answers the question that waits; an omitted or a log kind and every other field are refused by name; the answer shows only what a write shows; a task in the Trash says to restore it",
    SLOW,
    async () => {
      const p = await page("link-note");
      const { link } = await paired(p);
      const added = await link.call("/api/v1/op/task.add", {
        tasks: [{ title: "Fixture task to note on" }],
        request_id: "fixture-request-note-01",
      });
      const made = (added.body["result"] as { tasks: { ref: string; id: string }[] }).tasks[0];
      const task = made?.ref ?? "";
      const id = made?.id ?? "";
      // An agent asks on it; the phone's feed shows the question waiting for the person.
      await opCall(
        p.world.service.ops,
        {
          class: "ui",
          env: {},
          principal: {
            audience: "agent",
            actorKind: "agent",
            label: `agent:${INSTANCE}:${SESSION}`,
            scope: `session:${SESSION}`,
            origin: "mcp",
          },
        },
        {
          op: "entry.add",
          space: "Mira",
          input: {
            task,
            kind: "question",
            text: "Fixture question?",
            request_id: "fixture-request-note-q1",
          },
        },
      );
      const waiting = async () => {
        link.send({ type: "subscribe" });
        const snapshot = await link.next((m) => m["type"] === "snapshot");
        const row = (snapshot["tasks"] as Record<string, unknown>[]).find((t) => t["id"] === id);
        return ((row?.["questions"] as unknown[] | undefined) ?? []).length;
      };
      expect(await waiting()).toBe(1);
      const note = {
        task,
        kind: "note",
        text: "Fixture note from the phone",
        request_id: "fixture-request-note-02",
      };
      const first = await link.call("/api/v1/op/entry.add", note);
      expect(first.status).toBe(200);
      const result = first.body["result"] as Record<string, unknown>;
      expect(result["kind"]).toBe("note");
      expect(
        Object.keys(result).every((k) => ["result", "entry", "kind", "as_of"].includes(k)),
      ).toBe(true);
      // Sent again after a lost answer: the same note, replayed, and one note on the task.
      const again = await link.call("/api/v1/op/entry.add", note);
      expect((again.body["result"] as Record<string, unknown>)["replayed"]).toBe(true);
      const read = await link.call("/api/v1/op/task.get", { task });
      const notes =
        (read.body["result"] as { task: { notes?: { text: string; author: string }[] } }).task
          .notes ?? [];
      const mine = notes.filter((n) => n.text === "Fixture note from the phone");
      expect(mine).toHaveLength(1);
      // It is the person's, and it answers the agent's question.
      expect(mine[0]?.author).toBe("user");
      expect(await waiting()).toBe(0);

      const field = async (body: Record<string, unknown>) => {
        const refused = await link.call("/api/v1/op/entry.add", {
          task,
          text: "Fixture refused",
          request_id: "fixture-request-note-x3",
          ...body,
        });
        expect(refused.status).toBe(403);
        return (refused.body["error"] as { data?: { field?: string } }).data?.field;
      };
      expect(await field({})).toBe("kind");
      for (const kind of ["progress", "evidence", "decision", "blocker", "question"]) {
        expect(await field({ kind })).toBe("kind");
      }
      expect(await field({ kind: "note", on: "space" })).toBe("on");
      expect(await field({ kind: "note", links: [] })).toBe("links");
      expect(await field({ kind: "note", for_agents: true })).toBe("for_agents");
      expect(await field({ kind: "note", at: "2026-01-01" })).toBe("at");

      // A task in the Trash: the next step, and nothing of the computer.
      const before = (await link.call("/api/v1/op/task.get", { task })).body["result"] as {
        as_of: string;
      };
      const user = await p.world.user();
      await user.call("op/call", {
        op: "task.delete",
        input: { tasks: [task], base: before.as_of, request_id: "fixture-request-note-trash" },
      });
      const trashed = await link.call("/api/v1/op/entry.add", {
        task,
        kind: "note",
        text: "Fixture note on a task in the Trash",
        request_id: "fixture-request-note-t1",
      });
      expect(trashed.status).toBe(404);
      expect(trashed.body["error"]).toEqual({
        code: "not_found",
        message:
          "The task is in the Trash on the computer. Restore it there, then send the note again.",
        data: { rule: "phone_trash" },
      });
    },
  );
});

describe("[S5.link.fields] a phone's calls send and show only a task's own fields", () => {
  test(
    "a task with a folder shows no path; a folder, an update and the space's status are refused",
    SLOW,
    async () => {
      const p = await page("link-fields");
      const { link } = await paired(p);
      const added = await link.call("/api/v1/op/task.add", {
        tasks: [{ title: "Fixture task with a folder" }],
        request_id: "fixture-request-fields-01",
      });
      const ref = (added.body["result"] as { tasks: { ref: string }[] }).tasks[0]?.ref ?? "";
      const folder = join(p.world.root, "fixture-folder");
      mkdirSync(folder, { recursive: true });
      const user = await p.world.user();
      await user.call(
        "op/call",
        {
          op: "folder.manage",
          input: { action: "set", task: ref, folder, request_id: "fixture-request-fields-02" },
        },
        { timeoutMs: 60_000 },
      );
      // The page on this computer sees the folder: the phone's answer leaves it out.
      const desktop = await post(
        p.world.port(),
        "/api/v1/op/task.get",
        { task: ref },
        { token: p.token, headers: { [SPACE_HEADER]: "Mira" } },
      );
      expect(desktop.body).toContain("fixture-folder");
      const read = await link.call("/api/v1/op/task.get", { task: ref });
      expect(read.status).toBe(200);
      const text = JSON.stringify(read.body);
      expect(text).toContain("Fixture task with a folder");
      expect(text).not.toContain("fixture-folder");
      expect(text).not.toContain('"folder"');
      expect(text).not.toContain("skills");
      // What a phone may not send: a folder on a capture, a launch's reference on a read.
      expect(
        ruleOf(
          (
            await link.call("/api/v1/op/task.add", {
              tasks: [{ title: "Fixture", folder }],
              request_id: "fixture-request-fields-03",
            })
          ).body,
        ),
      ).toEqual({ rule: "phone_field", field: "tasks[].folder" });
      expect(
        ruleOf((await link.call("/api/v1/op/task.get", { task: ref, launch: "LABCDE" })).body),
      ).toEqual({ rule: "phone_field", field: "launch" });
      for (const path of [
        "/api/v1/op/task.update",
        "/api/v1/op/folder.manage",
        "/api/v1/op/space.status",
      ]) {
        expect(ruleOf((await link.call(path, { task: ref })).body)?.rule).toBe("phone_rights");
      }
    },
  );
});

describe("[S5.link.search] a phone searches its whole space, one page of tasks with where they matched", () => {
  test(
    "open and finished tasks with a snippet and the count; no cursor, routines, projects or sources; another scope, a cursor or a time zone is refused by name; words it cannot search for say what was wrong with them",
    SLOW,
    async () => {
      const p = await page("link-search");
      const { link } = await paired(p);
      const added = await link.call("/api/v1/op/task.add", {
        tasks: [{ title: "Fixture lantern open" }, { title: "Fixture lantern finished" }],
        request_id: "fixture-request-search-01",
      });
      const [, done] = (added.body["result"] as { tasks: { ref: string }[] }).tasks;
      const base = (await link.call("/api/v1/op/task.get", { task: done?.ref })).body["result"] as {
        as_of: string;
      };
      await link.call("/api/v1/op/task.finish", {
        task: done?.ref,
        base: base.as_of,
        request_id: "fixture-request-search-02",
      });

      const found = await link.call("/api/v1/op/task.search", {
        q: "lantern",
        scope: "all",
        limit: 25,
      });
      expect(found.status).toBe(200);
      const result = found.body["result"] as Record<string, unknown>;
      const rows = result["rows"] as Record<string, unknown>[];
      expect(rows.map((r) => [r["title"], r["lifecycle"]]).sort()).toEqual([
        ["Fixture lantern finished", "completed"],
        ["Fixture lantern open", "active"],
      ]);
      expect(rows.find((r) => r["lifecycle"] === "completed")?.["completed"]).toBeDefined();
      expect(result["total"]).toBe(2);
      for (const field of ["cursor", "routines", "projects", "sources", "try_scope"]) {
        expect(result).not.toHaveProperty(field);
      }

      const refused = async (body: Record<string, unknown>) => {
        const answer = await link.call("/api/v1/op/task.search", { q: "lantern", ...body });
        expect(answer.status).toBe(403);
        return (answer.body["error"] as { data?: { field?: string } }).data?.field;
      };
      expect(await refused({ scope: "library" })).toBe("scope");
      expect(await refused({ scope: "learnings" })).toBe("scope");
      expect(await refused({ cursor: "c_0000000000000000" })).toBe("cursor");
      expect(await refused({ tz: "Europe/Amsterdam" })).toBe("tz");
      expect(await refused({ cwd: "/" })).toBe("cwd");

      // Words the computer cannot search for: what was wrong with them, and nothing more.
      const words = async (q: string) =>
        (await link.call("/api/v1/op/task.search", { q, scope: "all", limit: 25 })).body["error"];
      expect(await words("status:opn")).toEqual({
        code: "invalid_input",
        message: "Unknown status.",
        data: { rule: "phone_search", field: "q" },
      });
      expect(await words("p<=9")).toMatchObject({ message: "A priority is 1, 2, 3 or 4." });
      expect(await words("project:Nowhere")).toEqual({
        code: "not_found",
        message: "No project has this name.",
        data: { rule: "phone_search", field: "q" },
      });
    },
  );
});

describe("[S5.link.steps] a phone reads a task's steps: the open ones in its feed, the finished in the task's read", () => {
  test(
    "a step added from the phone names its task in the feed; the task's read lists its steps with their state",
    SLOW,
    async () => {
      const p = await page("link-steps");
      const { link } = await paired(p);
      const added = await link.call("/api/v1/op/task.add", {
        tasks: [{ title: "Fixture task with steps" }],
        request_id: "fixture-request-steps-01",
      });
      const task = (added.body["result"] as { tasks: { ref: string; id: string }[] }).tasks[0];
      const steps = await link.call("/api/v1/op/task.add", {
        tasks: [
          { title: "Fixture first step", under: task?.ref },
          { title: "Fixture second step", under: task?.ref },
        ],
        request_id: "fixture-request-steps-02",
      });
      expect(steps.status).toBe(200);
      const [first] = (steps.body["result"] as { tasks: { ref: string }[] }).tasks;
      const base = (await link.call("/api/v1/op/task.get", { task: first?.ref })).body[
        "result"
      ] as {
        as_of: string;
      };
      const finished = await link.call("/api/v1/op/task.finish", {
        task: first?.ref,
        base: base.as_of,
        request_id: "fixture-request-steps-03",
      });
      expect(finished.status).toBe(200);

      link.send({ type: "subscribe" });
      const snapshot = await link.next((m) => m["type"] === "snapshot");
      const rows = snapshot["tasks"] as Record<string, unknown>[];
      const second = rows.find((t) => t["title"] === "Fixture second step");
      expect(second?.["above"]).toBe(task?.id);

      const read = await link.call("/api/v1/op/task.get", { task: task?.ref });
      const got = (read.body["result"] as { task: { subtasks?: Record<string, unknown>[] } }).task;
      expect(got.subtasks?.map((s) => [s["title"], s["lifecycle"]])).toEqual([
        ["Fixture second step", "active"],
        ["Fixture first step", "completed"],
      ]);
      for (const step of got.subtasks ?? []) {
        expect(Object.keys(step).sort()).toEqual(["lifecycle", "ref", "title"]);
      }

      // The task with a step still open is not checked off, and the phone is told why.
      const parent = (await link.call("/api/v1/op/task.get", { task: task?.ref })).body[
        "result"
      ] as { as_of: string };
      const early = await link.call("/api/v1/op/task.finish", {
        task: task?.ref,
        base: parent.as_of,
        request_id: "fixture-request-steps-06",
      });
      expect(early.status).toBeGreaterThanOrEqual(400);
      expect((early.body["error"] as { message: string; data: unknown }).message).toBe(
        "1 subtask is still open. Check them off first, or finish this task on the computer.",
      );
      expect((early.body["error"] as { data: unknown }).data).toEqual({ rule: "phone_steps" });

      // A step under a task in the Trash: the next step, and nothing of the computer.
      const before = (await link.call("/api/v1/op/task.get", { task: task?.ref })).body[
        "result"
      ] as { as_of: string };
      const user = await p.world.user();
      await user.call("op/call", {
        op: "task.delete",
        input: { tasks: [task?.ref], base: before.as_of, request_id: "fixture-request-steps-04" },
      });
      const trashed = await link.call("/api/v1/op/task.add", {
        tasks: [{ title: "Fixture step under the Trash", under: task?.ref }],
        request_id: "fixture-request-steps-05",
      });
      expect(trashed.status).toBe(404);
      expect(trashed.body["error"]).toEqual({
        code: "not_found",
        message:
          "The task is in the Trash on the computer. Restore it there, then add the subtask again.",
        data: { rule: "phone_trash" },
      });
    },
  );
});

describe("[S5.link.snapshot] a phone's feed carries the space's data and nothing of the computer", () => {
  test("no folder, restore record, agent apps, places or last-used agents", SLOW, async () => {
    const p = await page("link-snapshot");
    const { link } = await paired(p);
    await link.call("/api/v1/op/task.add", {
      tasks: [{ title: "Fixture task for the phone" }],
      request_id: "fixture-request-snapshot-01",
    });
    link.send({ type: "subscribe" });
    const snapshot = await link.next((m) => m["type"] === "snapshot");
    expect(Object.keys(snapshot).sort()).toEqual([
      "agent_changes",
      "asking",
      "cursor",
      "nodes",
      "pages",
      "preferences",
      "space",
      "tasks",
      "type",
    ]);
    expect(Object.keys(snapshot["space"] as object).sort()).toEqual(
      expect.arrayContaining(["id", "name", "ref_prefix"]),
    );
    for (const key of Object.keys(snapshot["space"] as object)) {
      expect(["id", "name", "ref_prefix", "copy", "read_only"]).toContain(key);
    }
    const tasks = snapshot["tasks"] as Record<string, unknown>[];
    expect(tasks.some((t) => t["title"] === "Fixture task for the phone")).toBe(true);
    for (const task of tasks) {
      expect(task).not.toHaveProperty("place");
      expect(task).not.toHaveProperty("last");
    }
    await link.call("/api/v1/op/task.add", {
      tasks: [{ title: "Fixture task after the snapshot" }],
      request_id: "fixture-request-snapshot-02",
    });
    const batch = await link.next(
      (m) => m["type"] === "batch" && (m["events"] as unknown[]).length > 0,
    );
    const text = JSON.stringify(batch);
    expect(text).toContain("Fixture task after the snapshot");
    expect(text).not.toContain('"place"');
    expect(text).not.toContain('"last"');
  });
});

describe("[S5.link.capture-once] a capture sent again with its request ID replays its reply and makes one task", () => {
  test(
    "reply dropped and sent again on a new connection, then after removal and a new pairing of the same key: replayed, one task",
    SLOW,
    async () => {
      const p = await page("link-capture");
      const key = phoneKey();
      const first = await paired(p, key);
      const capture = {
        tasks: [{ title: "Fixture capture from the phone" }],
        request_id: "fixture-request-capture-01",
      };
      // The computer saves and answers; the phone loses the answer with its connection.
      first.link.send({ type: "call", id: "lost", path: "/api/v1/op/task.add", body: capture });
      await first.link.next((m) => m["type"] === "reply" && m["id"] === "lost");
      first.link.ws.terminate();
      // A new connection of the same phone sends the capture with the same request ID.
      const restarted = await openLink(addrOf(first.pairing), first.pairing.pin, key, {
        space: first.pairing.space.id,
      });
      if (restarted.kind !== "served") throw new Error(restarted.kind);
      const again = await restarted.link.call("/api/v1/op/task.add", capture);
      expect(again.status).toBe(200);
      expect(again.body["result"]).toMatchObject({ replayed: true });
      // Removed and paired again with a new code: the same phone, the same receipt.
      const phone = (first.hello["link"] as { phone: string }).phone;
      await p.machine("phone_remove", { phone });
      const second = await paired(p, key);
      const third = await second.link.call("/api/v1/op/task.add", capture);
      expect(third.body["result"]).toMatchObject({ replayed: true });
      expect(await countInFeed(second.link, "Fixture capture from the phone")).toBe(1);
    },
  );
});

describe("[S5.link.remove] Remove ends a phone's access at once; the listener closes with the last phone", () => {
  test(
    "the open connection closes, the listener with it; once a pairing opens it, the removed phone is told",
    SLOW,
    async () => {
      const p = await page("link-remove");
      const { link, key, hello } = await paired(p);
      const linkService = () => p.world.service.http?.link;
      expect(linkService()?.port).toBeDefined();
      const phone = (hello["link"] as { phone: string }).phone;
      expect((await p.machine("phone_remove", { phone })).result).toEqual({ removed: true });
      expect(await link.closed).toBe(4401);
      expect((await p.machine("phones", {})).result["phones"]).toEqual([]);
      await expect.poll(() => linkService()?.port).toBeUndefined();
      // A new code opens the listener again, and the removed phone that comes back is told.
      const { pairing } = await p.code();
      const next = await openLink(addrOf(pairing), pairing.pin, key, { space: pairing.space.id });
      expect(next.kind).toBe("removed");
    },
  );
});

describe("[S5.link.told] everything a phone is told, answers, errors and the feed, names nothing of this computer", () => {
  test(
    "every listed call's answer and error, and the feed's rows, hold no instance key, session, folder path or machine name",
    SLOW,
    async () => {
      const p = await page("link-told");
      const { link, hello } = await paired(p);
      const ops = p.world.service.ops;
      const added = await link.call("/api/v1/op/task.add", {
        tasks: [{ title: "Fixture task the agent works on" }],
        request_id: "fixture-request-told-01",
      });
      const made = (added.body["result"] as { tasks: { ref: string; id: string }[] }).tasks[0];
      const ref = made?.ref ?? "";
      const id = made?.id ?? "";
      // An agent writes under its instance key and session; the person gives the task a folder.
      const agent = (request: string, kind: string, text: string) =>
        opCall(
          ops,
          {
            class: "ui",
            env: {},
            principal: {
              audience: "agent",
              actorKind: "agent",
              label: `agent:${INSTANCE}:${SESSION}`,
              scope: `session:${SESSION}`,
              origin: "mcp",
            },
          },
          { op: "entry.add", input: { task: ref, kind, text, request_id: request }, space: "Mira" },
        );
      await agent("fixture-request-told-02", "evidence", "Fixture evidence from the agent");
      await agent("fixture-request-told-03", "question", "Fixture question from the agent?");
      const folder = join(p.world.root, "fixture-told-folder");
      mkdirSync(folder, { recursive: true });
      const user = await p.world.user();
      await user.call("op/call", {
        op: "folder.manage",
        input: { action: "set", task: ref, folder, request_id: "fixture-request-told-04" },
      });
      const phone = (hello["link"] as { phone: string }).phone;
      await p.machine("phone_rights", { phone, run: true });
      link.send({ type: "subscribe" });
      await link.next((m) => m["type"] === "snapshot");
      const calls: [string, unknown][] = [
        ["/api/v1/op/task.get", { task: ref }],
        ["/api/v1/op/task.get", { task: ref, sections: ["notes", "log", "history", "sources"] }],
        ["/api/v1/op/task.finish", { task: ref, request_id: "fixture-request-told-05" }],
        ["/api/v1/op/task.reopen", { task: ref, request_id: "fixture-request-told-06" }],
        ["/api/v1/op/page.read", { target: ref }],
        ["/api/v1/launch/runs", { task: id }],
        ["/api/v1/launch/run", { task: id, request_id: "fixture-request-told-07" }],
        ["/api/v1/launch/stop", { run: "ru_00000000000000000000000000" }],
      ];
      for (const path of Object.keys(PHONE_CALLS)) calls.push([path, {}]);
      for (const [path, body] of calls) await link.call(path, body);
      await agent("fixture-request-told-08", "evidence", "Fixture evidence after the snapshot");
      await link.next(
        (m) => m["type"] === "batch" && JSON.stringify(m).includes("fixture-request-told-08"),
      );
      const told = JSON.stringify(link.messages);
      expect(told).toContain("Fixture evidence from the agent");
      expect(told).toContain("Fixture question from the agent?");
      for (const secret of [INSTANCE, SESSION, "fixture-told-folder", folder]) {
        expect(told).not.toContain(secret);
      }
      const machine = hostname();
      if (machine.length >= 4) expect(told.toLowerCase()).not.toContain(machine.toLowerCase());
    },
  );

  test("an error a handler raised reaches a phone as its code and fixed words, with none of its details", () => {
    const leaky = new AppError({
      code: "service_unavailable",
      message: `No agent could start in ${String.raw`C:\work\fixture`} on ${INSTANCE}`,
      hint: "Fixture hint",
      data: { instances: [INSTANCE], backup: "fixture-backup-2026.ttbackup", retryable: true },
    });
    const told = phoneError(leaky);
    expect(told).toEqual({
      code: "service_unavailable",
      message: "The computer cannot do this now. Try again later.",
      data: { retryable: true },
    });
    expect(phoneError(new Error(`at ${INSTANCE}`))).toEqual({
      code: "internal",
      message: "The computer failed to do this.",
    });
    // A damaged space says so, and where it is brought back.
    const damaged = phoneError(
      new AppError({
        code: "read_only",
        message: "Fixture refusal",
        data: { reason: "damaged", retryable: false },
      }),
    );
    expect(damaged.message).toContain("damaged");
    expect(damaged.message).toContain("restored on the computer");
  });
});

describe("[S5.link.knowledge] a phone reads a task's pages and what is known above it, titles and briefs only", () => {
  test(
    "task.get names the task's pages and each level's above it; page.read opens one; nothing for agents comes along",
    SLOW,
    async () => {
      const p = await page("link-knowledge");
      const { link } = await paired(p);
      const added = await link.call("/api/v1/op/task.add", {
        tasks: [{ title: "Fixture task with pages" }],
        request_id: "fixture-request-knowledge-01",
      });
      const ref = (added.body["result"] as { tasks: { ref: string }[] }).tasks[0]?.ref ?? "";
      const user = await p.world.user();
      const write = (input: Record<string, unknown>) =>
        user.call("op/call", { op: "page.write", input }, { timeoutMs: 60_000 });
      await write({
        action: "create",
        on: ref,
        title: "Fixture page on the task",
        brief: "What the task's page holds",
        body: "Fixture body of the task's page.",
        why: "fixture",
        request_id: "fixture-request-knowledge-02",
      });
      await write({
        action: "create",
        on: "space",
        title: "Fixture page of the space",
        brief: "What the space's page holds",
        body: "Fixture body of the space's page.",
        why: "fixture",
        request_id: "fixture-request-knowledge-03",
      });

      const read = await link.call("/api/v1/op/task.get", {
        task: ref,
        sections: ["description", "notes", "log"],
      });
      expect(read.status).toBe(200);
      const result = read.body["result"] as {
        pages?: Record<string, unknown>[];
        trail?: Record<string, unknown>[];
      };
      const own = result.pages?.[0];
      expect(own).toMatchObject({
        title: "Fixture page on the task",
        brief: "What the task's page holds",
      });
      expect(Object.keys(own ?? {}).sort()).toEqual(["at", "brief", "by", "ref", "title"]);
      const space = result.trail?.find((level) => level["kind"] === "space");
      expect(space?.["pages"]).toEqual([
        expect.objectContaining({
          title: "Fixture page of the space",
          brief: "What the space's page holds",
        }),
      ]);
      for (const level of result.trail ?? []) {
        expect(
          Object.keys(level).every((k) =>
            ["kind", "id", "title", "brief", "count", "pages"].includes(k),
          ),
        ).toBe(true);
      }

      const opened = await link.call("/api/v1/op/page.read", { target: String(own?.["ref"]) });
      expect(opened.status).toBe(200);
      expect(JSON.stringify(opened.body)).toContain("Fixture body of the task's page.");
    },
  );
});

describe("[S5.link.page-rows] a phone's feed carries each page's row with who changed it, and nothing more", () => {
  test(
    "the snapshot and a batch name a page's title, brief, owner, task and last change; no body",
    SLOW,
    async () => {
      const p = await page("link-page-rows");
      const { link } = await paired(p);
      const added = await link.call("/api/v1/op/task.add", {
        tasks: [{ title: "Fixture task with a page in the feed" }],
        request_id: "fixture-request-page-rows-01",
      });
      const ref = (added.body["result"] as { tasks: { ref: string }[] }).tasks[0]?.ref ?? "";
      const user = await p.world.user();
      const write = (input: Record<string, unknown>) =>
        user.call("op/call", { op: "page.write", input }, { timeoutMs: 60_000 });
      await write({
        action: "create",
        on: ref,
        title: "Fixture page in the snapshot",
        brief: "Seen first",
        body: "Fixture body never in the feed.",
        why: "fixture",
        request_id: "fixture-request-page-rows-02",
      });
      link.send({ type: "subscribe" });
      const snapshot = await link.next((m) => m["type"] === "snapshot");
      const allowed = [
        "id",
        "ref",
        "title",
        "brief",
        "owner_id",
        "under",
        "version",
        "at",
        "why",
        "deleted_at",
        "task",
        "by",
      ];
      const pages = snapshot["pages"] as Record<string, unknown>[];
      const first = pages.find((row) => row["title"] === "Fixture page in the snapshot");
      expect(first).toMatchObject({ brief: "Seen first", by: "user", task: { ref } });
      for (const row of pages) for (const key of Object.keys(row)) expect(allowed).toContain(key);
      expect(JSON.stringify(snapshot)).not.toContain("Fixture body never in the feed.");

      await write({
        action: "create",
        on: ref,
        title: "Fixture page in a batch",
        brief: "Seen later",
        body: "Fixture body never in the feed either.",
        why: "fixture",
        request_id: "fixture-request-page-rows-03",
      });
      const batch = await link.next(
        (m) => m["type"] === "batch" && JSON.stringify(m).includes("Fixture page in a batch"),
      );
      const entities = (
        batch["events"] as { entities: { type: string; row: unknown }[] }[]
      ).flatMap((event) => event.entities.filter((entity) => entity.type === "page"));
      expect(entities.length).toBeGreaterThan(0);
      for (const entity of entities) expect(entity.row).not.toBeNull();
      expect(JSON.stringify(batch)).not.toContain("Fixture body never in the feed either.");
    },
  );
});
