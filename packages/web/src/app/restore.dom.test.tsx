// @vitest-environment happy-dom
//
// Restore for a damaged space against a service the test answers: it asks before anything is
// restored, names the backup's date and the rescue, asks again for the one before a backup that
// does not restore, and never restores a backup the person was not asked about. When the answer
// is lost, the space's state says what happened.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { I18n } from "../i18n/intl.tsx";
import { AuthContext } from "./session.tsx";
import { WayOut } from "./WayOut.tsx";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SPACE = "sp_aaaaaaaaaaaaaaaaaaaaaaaaaa";
const NEWER = { backup: "daily-20261210T031500.000Z-e1-s40", made_at: "2026-12-10T03:15:00.000Z" };
const OLDER = { backup: "daily-20261209T031500.000Z-e1-s31", made_at: "2026-12-09T03:15:00.000Z" };
const READ = { backup: "manual-20261211T090000.000Z-e1-s44", made_at: "2026-12-11T09:00:00.000Z" };

let container: HTMLElement;
let root: Root;
const posted: { action: string; body: Record<string, unknown> }[] = [];
let done: unknown[] = [];
let changed = 0;
/** The first offer is a new backup of what the damaged database can still read. */
let readable = false;
/** The restore's answer does not arrive; the list then says the space is in `listed`. */
let lost = false;
let listed: Record<string, unknown> = {};

beforeEach(() => {
  posted.length = 0;
  done = [];
  changed = 0;
  readable = false;
  lost = false;
  listed = {};
  vi.stubGlobal(
    "fetch",
    vi.fn((url: string, init: { body: string }) => {
      const action = url.split("/").pop() ?? "";
      const body = JSON.parse(init.body) as Record<string, unknown>;
      posted.push({ action, body });
      const reply = (status: number, value: object) =>
        Promise.resolve(new Response(JSON.stringify(value), { status }));
      if (action === "restore_offer") {
        return reply(200, {
          result: readable
            ? { ...READ, whole: false, readable: true }
            : { ...(body["before"] === undefined ? NEWER : OLDER), whole: false },
        });
      }
      if (action === "list") {
        const space = { id: SPACE, name: "Work", folder: "~/spaces/work", ...listed };
        return reply(200, { result: { spaces: [space], unopened: [], closed: [], default: null } });
      }
      if (lost) return Promise.reject(new TypeError("Failed to fetch"));
      // The newer backup does not restore; the older one does.
      if (body["backup"] === NEWER.backup) {
        return reply(400, {
          error: {
            code: "invalid_input",
            message: "That backup does not restore.",
            data: { reason: "backup_damaged" },
          },
        });
      }
      return reply(200, {
        result: {
          id: SPACE,
          state: "open",
          replaced: "~/spaces/work.replaced-20261211T090000.000Z",
        },
      });
    }),
  );
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
  vi.unstubAllGlobals();
});

async function settle() {
  for (let i = 0; i < 6; i += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

const button = (name: string): HTMLElement => {
  const found = [...document.querySelectorAll<HTMLElement>("button")].find(
    (b) => b.textContent === name,
  );
  if (found === undefined) throw new Error(`no button ${name}`);
  return found;
};

const press = async (name: string) => {
  await act(async () => {
    button(name).click();
    await Promise.resolve();
  });
  await settle();
};

const asked = () => document.querySelector('[data-part="restore"]')?.textContent ?? "";

const renderWayOut = () => {
  act(() => {
    root.render(
      <I18n>
        <AuthContext.Provider value={{ token: "t", build: "b", signedOut: () => undefined }}>
          <WayOut
            space={SPACE}
            folder="~/spaces/work"
            action="restore"
            name="Work"
            onDone={(answer) => done.push(answer)}
            onChanged={() => {
              changed += 1;
            }}
          />
        </AuthContext.Provider>
      </I18n>,
    );
  });
};

const confirm = async () => {
  await act(async () => {
    document.querySelector<HTMLElement>('[data-part="restore-confirm"]')?.click();
    await Promise.resolve();
  });
  await settle();
};

describe("[A5.3.3.web.restore] Restore for a damaged space asks first", () => {
  test("a backup of what can still be read says that some of the space is not in it, before and after", async () => {
    readable = true;
    renderWayOut();
    await press("Restore");
    expect(asked()).toContain("No backup of this copy restores");
    expect(asked()).toContain("some of the space could not be read and is not in it");
    await confirm();
    expect(asked()).toContain("Work is open again");
    expect(asked()).toContain("It holds what its database could still read");
    expect(asked()).not.toContain("found nothing missing");
  });

  test("an answer that does not arrive: the space's state says whether it was restored", async () => {
    lost = true;
    listed = { state: "open" };
    renderWayOut();
    await press("Restore");
    await confirm();
    expect(asked()).toContain("Work is open again");
    expect(asked()).not.toContain("It did not work");
    await press("Open Work");
    expect(done).toEqual([{ id: SPACE, state: "open" }]);
  });

  test("an answer that does not arrive while the space is still damaged: it did not work, and nothing else is said", async () => {
    lost = true;
    listed = { state: "read_only", reason: "damaged", action: "restore" };
    renderWayOut();
    await press("Restore");
    await confirm();
    expect(asked()).toContain("It did not work");
    await press("Close");
    expect([done, changed]).toEqual([[], 0]);
  });

  test("an answer of a space that did not open says so, and the place reads the space again", async () => {
    lost = true;
    listed = { state: "unavailable", reason: "open_failed" };
    renderWayOut();
    await press("Restore");
    await confirm();
    expect(asked()).toContain("It is still not open");
    await press("Close");
    expect([done, changed]).toEqual([[], 1]);
  });

  test("names the backup and rescue, asks again for the older one, and restores only what was agreed", async () => {
    renderWayOut();
    await press("Restore");
    // Asked: nothing restored yet.
    expect(posted.map((p) => p.action)).toEqual(["restore_offer"]);
    expect(asked()).toContain("Changes made after that backup are not in it");
    expect(asked()).toContain("space rescue Work");
    expect(asked()).toContain("~/spaces/work.replaced-");

    await confirm();
    // The newer one did not restore: asked again, by the older one's date, before it is taken.
    expect(posted.map((p) => [p.action, p.body["backup"] ?? p.body["before"]])).toEqual([
      ["restore_offer", undefined],
      ["restore", NEWER.backup],
      ["restore_offer", NEWER.backup],
    ]);
    expect(asked()).toContain("does not restore");
    expect(done).toEqual([]);

    await confirm();
    expect(posted.at(-1)).toMatchObject({ action: "restore", body: { backup: OLDER.backup } });
    expect(asked()).toContain("Work is open again");
    expect(asked()).toContain("kept in ~/spaces/work.replaced-20261211T090000.000Z");
    await press("Open Work");
    expect(done).toEqual([
      { id: SPACE, state: "open", replaced: "~/spaces/work.replaced-20261211T090000.000Z" },
    ]);
  });
});
