// @vitest-environment happy-dom
//
// Forget on a space that is not open, against a service the test answers: an entry of a space now
// open from another folder says so and offers only Forget; any other entry, the one the first
// screen leads with too, offers Forget beside its way out. Forget asks first, saying the folder, its
// files and its backups stay, and only then forgets that entry.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { I18n } from "../i18n/intl.tsx";
import { NotOpenLead } from "./FirstOpening.tsx";
import { NotOpenNotes } from "./NotOpen.tsx";
import { AuthContext } from "./session.tsx";
import { notOpen, type SpaceList } from "./spaces.ts";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SPACE = "sp_aaaaaaaaaaaaaaaaaaaaaaaaaa";
const MISSING = {
  state: "unavailable",
  reason: "missing",
  message:
    "There is no space in ~/spaces/mira now. If its drive is not connected, connect it, then try again. If you moved it, open it where it is with Open folder.",
  folder: "~/spaces/mira",
  action: "again" as const,
};

let container: HTMLElement;
let root: Root;
const posted: { action: string; body: Record<string, unknown> }[] = [];
let changed = 0;

beforeEach(() => {
  posted.length = 0;
  changed = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn((url: string, init: { body: string }) => {
      posted.push({
        action: url.split("/").pop() ?? "",
        body: JSON.parse(init.body) as Record<string, unknown>,
      });
      return Promise.resolve(
        new Response(JSON.stringify({ result: { id: SPACE, folder: MISSING.folder } }), {
          status: 200,
        }),
      );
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

const buttons = () =>
  [...document.querySelectorAll<HTMLElement>("button")].map((b) => b.textContent);

const press = async (name: string, inside: ParentNode = document) => {
  const found = [...inside.querySelectorAll<HTMLElement>("button")].find(
    (b) => b.textContent === name,
  );
  if (found === undefined) throw new Error(`no button ${name}`);
  await act(async () => {
    found.click();
    await Promise.resolve();
  });
  await settle();
};

const dialog = () => document.querySelector('[data-part="forget"]');

function render(list: SpaceList) {
  act(() => {
    root.render(
      <I18n>
        <AuthContext.Provider value={{ token: "t", build: "b", signedOut: () => undefined }}>
          <NotOpenNotes
            spaces={notOpen(list)}
            className="note"
            onOpened={() => undefined}
            onChanged={() => {
              changed += 1;
            }}
          />
        </AuthContext.Provider>
      </I18n>,
    );
  });
}

describe("[A5.3.3.web.forget] Forget on a space that is not open", () => {
  test("an entry of a space open from another folder says so and offers only Forget, which asks before it forgets that entry", async () => {
    render({
      spaces: [
        {
          id: SPACE,
          name: "Mira",
          state: "open",
          folder: "~/spaces/mira-moved",
          copy: "c".repeat(24),
        },
      ],
      unopened: [{ id: SPACE, ...MISSING }],
      closed: [],
      default: SPACE,
    });
    expect(container.querySelector('[data-part="not-open"]')?.textContent).toBe(
      "Mira is open from ~/spaces/mira-moved now. Its entry for ~/spaces/mira is still on this computer's list of spaces.Forget",
    );
    expect(buttons()).toEqual(["Forget"]);

    await press("Forget");
    expect(dialog()?.textContent).toBe(
      "Take Mira in ~/spaces/mira off this computer's list of spaces?The folder, its files and its backups stay as they are.CancelForget",
    );
    expect(posted).toEqual([]);
    await press("Cancel", dialog() ?? document);
    expect(dialog()).toBeNull();
    expect(posted).toEqual([]);

    await press("Forget");
    await press("Forget", dialog() ?? document);
    expect(posted).toEqual([{ action: "forget", body: { space: SPACE, folder: "~/spaces/mira" } }]);
    expect(dialog()).toBeNull();
    expect(changed).toBe(1);
  });

  test("an entry of a space open nowhere keeps its words and its way out, with Forget beside it", () => {
    render({ spaces: [], unopened: [{ id: SPACE, ...MISSING }], closed: [], default: null });
    expect(container.textContent).toContain(MISSING.message);
    expect(buttons()).toEqual(["Try again", "Forget"]);
  });

  test("the space the first screen leads with offers Forget beside its way out", async () => {
    const [lead] = notOpen({
      spaces: [],
      unopened: [{ id: SPACE, ...MISSING }],
      closed: [],
      default: null,
    });
    if (lead === undefined) throw new Error("no space leads");
    act(() => {
      root.render(
        <I18n>
          <AuthContext.Provider value={{ token: "t", build: "b", signedOut: () => undefined }}>
            <NotOpenLead
              space={lead}
              titleId="title"
              onOpened={() => undefined}
              onChanged={() => {
                changed += 1;
              }}
            />
          </AuthContext.Provider>
        </I18n>,
      );
    });
    expect(buttons()).toEqual(["Try again", "Forget"]);
    await press("Forget");
    await press("Forget", dialog() ?? document);
    expect(posted).toEqual([{ action: "forget", body: { space: SPACE, folder: "~/spaces/mira" } }]);
    expect(changed).toBe(1);
  });
});
