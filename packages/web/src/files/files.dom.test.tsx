// @vitest-environment happy-dom
//
// The files of an entry and of a text on the page (Files.tsx), rendered by React into happy-dom
// with a fake service and a fake screen: a picture where a text places it and a chip for any other
// file, the previews and chips under it, a picture read once it comes near the screen, a picture
// large over the page, a file saved under its name, a file the space lost, a picture that cannot be
// shown, and a sign-in that expired. Fixture data only.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { Refused, SignedOut, type Api } from "../api.ts";
import { ToastContext } from "../app/frame.ts";
import { Session, type SessionValue } from "../context.ts";
import { I18n } from "../i18n/intl.tsx";
import { Markdown } from "../task/markdown.tsx";
import { Asked } from "../task/RunBody.tsx";
import { DraftPictures, FileStrip } from "./Files.tsx";
import { readFile, type EntryFile } from "./files.ts";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SHOT: EntryFile = {
  id: "at_0000000000000000000000shot",
  name: "shot.png",
  type: "image/png",
  size: 189_000,
};
const BOARD: EntryFile = {
  id: "at_000000000000000000000board",
  name: "board.png",
  type: "image/png",
  size: 92_000,
};
const RULES: EntryFile = {
  id: "at_000000000000000000000rules",
  name: "request-rules.pdf",
  type: "application/octet-stream",
  size: 412_000,
};

let root: Root | undefined;
let host: HTMLElement | undefined;

/** The screen: what a test brought near it. With `near` on, everything is near at once. */
const screen = { near: true, watched: new Map<Element, () => void>() };

class FakeObserver {
  readonly #heard: IntersectionObserverCallback;
  readonly #targets: Element[] = [];
  constructor(heard: IntersectionObserverCallback) {
    this.#heard = heard;
  }
  observe(target: Element): void {
    const fire = () => {
      this.#heard(
        [{ target, isIntersecting: true } as unknown as IntersectionObserverEntry],
        this as unknown as IntersectionObserver,
      );
    };
    this.#targets.push(target);
    screen.watched.set(target, fire);
    if (screen.near) fire();
  }
  disconnect(): void {
    for (const target of this.#targets) screen.watched.delete(target);
  }
}

/** Scrolls `target` near the screen. */
const bringNear = (target: Element | null | undefined) =>
  act(async () => {
    if (target !== null && target !== undefined) screen.watched.get(target)?.();
    await Promise.resolve();
  });

beforeEach(() => {
  screen.near = true;
  vi.stubGlobal("IntersectionObserver", FakeObserver);
});

afterEach(() => {
  act(() => {
    root?.unmount();
  });
  host?.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/**
 * The service: each file's bytes, or a refusal. What was read and what was dropped is listed; a
 * held file's read waits until `release`.
 */
function fakeApi(
  options: {
    readonly lost?: readonly string[];
    readonly held?: readonly string[];
    readonly refuse?: Error;
    readonly size?: number;
    /** The first question about files fails. */
    readonly listFails?: boolean;
  } = {},
) {
  const reads: string[] = [];
  const dropped: string[] = [];
  /** The IDs the page asked the service about. */
  const asked: string[][] = [];
  const waiting = new Map<string, () => void>();
  const api = {
    client: {
      file: {
        list: ({ files }: { files: string[] }) => {
          asked.push(files);
          if (options.listFails === true && asked.length === 1) {
            return Promise.reject(new Error("offline"));
          }
          return Promise.resolve({
            files: [SHOT, BOARD, RULES].filter((file) => files.includes(file.id)),
          });
        },
      },
    },
    readFile: (id: string, signal?: AbortSignal) => {
      reads.push(id);
      if (options.refuse !== undefined) return Promise.reject(options.refuse);
      if (options.lost?.includes(id) === true) {
        return Promise.reject(new Refused(404, "not_found", "This file is lost from this space"));
      }
      const bytes = new Blob(
        [options.size === undefined ? `bytes of ${id}` : new ArrayBuffer(options.size)],
        { type: "image/png" },
      );
      if (options.held?.includes(id) !== true) return Promise.resolve(bytes);
      return new Promise<Blob>((resolve, reject) => {
        waiting.set(id, () => {
          resolve(bytes);
        });
        signal?.addEventListener("abort", () => {
          dropped.push(id);
          reject(new DOMException("dropped", "AbortError"));
        });
      });
    },
  };
  const release = (id: string) =>
    act(async () => {
      waiting.get(id)?.();
      await Promise.resolve();
    });
  return { api: api as unknown as Api, reads, dropped, release, asked };
}

/** What the page's own handler was handed, and whether it took it: a sign-in that expired. */
const failures: unknown[] = [];

async function draw(node: React.ReactNode, api: Api, said: string[] = []): Promise<HTMLElement> {
  failures.length = 0;
  const state = {};
  const live = {
    subscribe: () => () => undefined,
    getState: () => state,
    failed: (error: unknown) => {
      failures.push(error);
      return error instanceof SignedOut;
    },
  };
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => {
    root?.render(
      <I18n>
        <Session.Provider value={{ api, live } as unknown as SessionValue}>
          <ToastContext.Provider value={(text) => said.push(text)}>{node}</ToastContext.Provider>
        </Session.Provider>
      </I18n>,
    );
    await Promise.resolve();
  });
  return host;
}

const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

describe("[A1.5.attachments.view] a note's files show where the note shows", () => {
  test("the text shows a picture where it places one and a chip for any other file, and under it only what it does not place", async () => {
    const { api } = fakeApi();
    const text =
      `The sketch ![the sketch](attachment:${SHOT.id}) shows it; the rules are in ` +
      `![request-rules.pdf](attachment:${RULES.id}). Not this one: ![x](attachment:at_000000000000000000000other), ` +
      `nor \`![shot.png](attachment:${SHOT.id})\`.`;
    const shown = await draw(
      <>
        <Markdown text={text} files={[SHOT, BOARD, RULES]} />
        <FileStrip files={[SHOT, BOARD, RULES]} text={text} />
      </>,
      api,
    );
    await settle();
    const paragraph = shown.querySelector("[data-md] p");
    // What the file is decides, not the `!`: the PDF is a chip.
    const placed = paragraph?.querySelector('[data-part="placed"]');
    expect(placed?.querySelector("img")?.getAttribute("alt")).toBe("the sketch");
    expect(placed?.querySelector("img")?.getAttribute("src")).toMatch(/^blob:/u);
    expect(placed?.getAttribute("aria-label")).toBe("Show shot.png, 189 KB");
    expect(
      [...(paragraph?.querySelectorAll('[data-part="file"]') ?? [])].map((c) => c.textContent),
    ).toEqual(["request-rules.pdf412 KB"]);
    // A file the space does not hold, and code, stay as the text says them.
    expect(paragraph?.textContent).toContain("Not this one: !x,");
    expect(paragraph?.querySelector("code")?.textContent).toBe(
      `![shot.png](attachment:${SHOT.id})`,
    );

    // Under the text, only the picture it does not place: each shows once.
    const strip = shown.querySelector('[data-part="files"]');
    expect(
      [...(strip?.querySelectorAll("button") ?? [])].map((b) => b.getAttribute("aria-label")),
    ).toEqual(["Show board.png, 92 KB"]);

    // A click shows the placed picture large.
    await act(async () => {
      (placed as HTMLButtonElement | null | undefined)?.click();
      await Promise.resolve();
    });
    await settle();
    expect(document.querySelector('[data-part="picture-view"]')?.getAttribute("aria-label")).toBe(
      "shot.png",
    );
  });

  test("a text names a file of the space by its ID: the page asks what it is, once, and a preview shows a picture not yet saved", async () => {
    const { api, asked } = fakeApi();
    const text =
      `![](attachment:${BOARD.id}) and [](attachment:${RULES.id}), ` +
      `not ![gone](attachment:at_000000000000000000000other), and ![new one](attachment:2).`;
    const shown = await draw(
      <DraftPictures.Provider value={new Map([[2, { name: "paste.png", url: "blob:paste" }]])}>
        <Markdown text={text} preview />
        <Markdown text={text} preview />
      </DraftPictures.Provider>,
      api,
    );
    await settle();
    expect(asked).toEqual([[BOARD.id, RULES.id, "at_000000000000000000000other"]]);
    const [first] = shown.querySelectorAll("[data-md] p");
    // An empty label: the picture's name says it.
    expect(
      [...(first?.querySelectorAll('[data-part="placed"] img') ?? [])].map((img) => [
        img.getAttribute("alt"),
        img.getAttribute("src")?.slice(0, 5),
      ]),
    ).toEqual([
      ["board.png", "blob:"],
      ["paste.png", "blob:"],
    ]);
    expect(
      [...(first?.querySelectorAll('[data-part="file"]') ?? [])].map((c) => c.textContent),
    ).toEqual(["request-rules.pdf412 KB"]);
    expect(first?.textContent).toContain(", not !gone, and");
  });

  test("a question about a file that failed reads the reference as text, and is asked again when the text is drawn again", async () => {
    const { api, asked } = fakeApi({ listFails: true });
    const text = `![](attachment:${BOARD.id})`;
    let shown = await draw(<Markdown text={text} />, api);
    await settle();
    expect(shown.querySelector('[data-part="placed"]')).toBeNull();
    expect(shown.textContent).toContain("!");
    await act(async () => {
      root?.unmount();
      await Promise.resolve();
    });
    host?.remove();
    shown = await draw(<Markdown text={text} />, api);
    await settle();
    expect(asked).toEqual([[BOARD.id], [BOARD.id]]);
    expect(shown.querySelector('[data-part="placed"] img')?.getAttribute("alt")).toBe("board.png");
  });

  test("a file the text names only in code stands under it, and a strip with nothing left is not drawn", async () => {
    const { api } = fakeApi();
    const shown = await draw(
      <>
        <div data-case="code">
          <FileStrip files={[RULES]} text={`\`[rules](attachment:${RULES.id})\``} />
        </div>
        <div data-case="named">
          <FileStrip files={[RULES]} text={`[](attachment:${RULES.id})`} />
        </div>
      </>,
      api,
    );
    await settle();
    expect(
      shown
        .querySelector('[data-case="code"] [data-part="files"] button')
        ?.getAttribute("aria-label"),
    ).toBe("Save request-rules.pdf, 412 KB");
    expect(shown.querySelector('[data-case="named"]')?.childElementCount).toBe(0);
  });

  test("a run's request shows a chip where it names a file, and its files under it", async () => {
    const { api } = fakeApi();
    const shown = await draw(
      <Asked
        words={`What is wrong in ![shot.png](attachment:${SHOT.id})?`}
        files={[SHOT]}
        part="run-asked"
      />,
      api,
    );
    await settle();
    expect(shown.querySelector('[data-part="run-asked"]')?.textContent).toBe(
      "You asked: What is wrong in shot.png189 KB?",
    );
    expect(shown.querySelectorAll('[data-part="files"] figure')).toHaveLength(1);
  });

  test("a picture opens large on a click, Escape closes it and the focus goes back to it", async () => {
    const { api, reads } = fakeApi();
    const shown = await draw(<FileStrip files={[SHOT]} />, api);
    await settle();
    const preview = shown.querySelector<HTMLButtonElement>("figure button");
    await act(async () => {
      preview?.focus();
      preview?.click();
      await Promise.resolve();
    });
    await settle();
    const dialog = document.querySelector('[data-part="picture-view"]');
    expect(dialog?.getAttribute("aria-label")).toBe("shot.png");
    expect(dialog?.querySelector("img")?.getAttribute("src")).toMatch(/^blob:/u);
    expect(dialog?.querySelector("img")?.getAttribute("alt")).toBe("shot.png");
    expect([...(dialog?.querySelectorAll("button") ?? [])].map((b) => b.textContent)).toContain(
      "Save",
    );
    // The bytes were read once: the large view shows what the preview read.
    expect(reads).toEqual([SHOT.id]);

    await act(async () => {
      document.activeElement?.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
      );
      await Promise.resolve();
    });
    await settle();
    expect(document.querySelector('[data-part="picture-view"]')).toBeNull();
    expect(document.activeElement).toBe(preview);
  });

  test("any other file is saved under its own name", async () => {
    const { api } = fakeApi();
    const saved: { name: string; href: string }[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      saved.push({ name: this.download, href: this.href });
    });
    const shown = await draw(<FileStrip files={[RULES]} />, api);
    await act(async () => {
      shown.querySelector<HTMLButtonElement>('[data-part="file"]')?.click();
      await Promise.resolve();
    });
    await settle();
    expect(saved.map((one) => one.name)).toEqual(["request-rules.pdf"]);
    expect(saved[0]?.href).toMatch(/^blob:/u);
  });

  test("a file the space lost shows by its name as not available and opens nothing", async () => {
    const { api } = fakeApi({ lost: [SHOT.id, RULES.id] });
    const said: string[] = [];
    const shown = await draw(
      <>
        <Markdown text={`See ![shot.png](attachment:${SHOT.id}).`} files={[SHOT]} />
        <FileStrip files={[SHOT, RULES]} />
      </>,
      api,
      said,
    );
    await settle();
    // A picture is read to be shown, so it says so at once, in the box it stood in: in the text,
    // and under it, where its preview's frame says it and its name stands below.
    const lost = [...shown.querySelectorAll("[data-lost]")].map((chip) => chip.textContent);
    expect(lost).toEqual(["shot.png · not available", "not availableshot.png"]);
    expect(shown.querySelector('figure[data-lost][data-part="file"]')).not.toBeNull();
    expect(shown.querySelector('[data-md] [data-part="placed"][data-lost]')).not.toBeNull();
    expect(shown.querySelectorAll("[data-lost] button, button[data-lost]")).toHaveLength(0);

    // Any other file is read when it is pressed: then it says so, and nothing is saved.
    await act(async () => {
      shown.querySelector<HTMLButtonElement>('button[data-part="file"]')?.click();
      await Promise.resolve();
    });
    await settle();
    expect(shown.querySelectorAll("[data-lost]")).toHaveLength(3);
    expect(shown.querySelector("button")).toBeNull();
    expect(said).toEqual([]);
  });

  test("an empty label names the file too, a reference in code is text, and a run's request names a picture by its chip", async () => {
    const { api } = fakeApi();
    const shown = await draw(
      <>
        <Markdown
          text={
            `See ![](attachment:${SHOT.id}), not \`[a](attachment:${SHOT.id})\`.\n\n` +
            `\`\`\`\n[b](attachment:${SHOT.id})\n\`\`\``
          }
          files={[SHOT]}
        />
        <Asked
          words={`Look at [](attachment:${SHOT.id}), not \`](attachment:${SHOT.id})\``}
          files={[SHOT]}
          part="run-asked"
        />
      </>,
      api,
    );
    await settle();
    const text = shown.querySelector("[data-md]");
    expect(
      [...(text?.querySelectorAll('[data-part="placed"] img') ?? [])].map((img) =>
        img.getAttribute("alt"),
      ),
    ).toEqual(["shot.png"]);
    expect(text?.querySelector("p code")?.textContent).toBe(`[a](attachment:${SHOT.id})`);
    expect(text?.querySelector("pre")?.textContent).toBe(`[b](attachment:${SHOT.id})`);
    expect(shown.querySelector('[data-part="run-asked"]')?.textContent).toBe(
      `You asked: Look at shot.png189 KB, not \`](attachment:${SHOT.id})\``,
    );
  });

  test("a picture below the screen is read once it comes near, and a read nobody waits for is dropped", async () => {
    screen.near = false;
    const { api, reads, dropped } = fakeApi({ held: [BOARD.id] });
    const shown = await draw(<FileStrip files={[SHOT, BOARD]} />, api);
    await settle();
    expect(reads).toEqual([]);
    const [first, second] = shown.querySelectorAll("figure");
    await bringNear(first);
    await settle();
    expect(reads).toEqual([SHOT.id]);
    expect(first?.querySelector("img")?.getAttribute("src")).toMatch(/^blob:/u);
    await bringNear(second);
    expect(reads).toEqual([SHOT.id, BOARD.id]);
    // The window closes before the second picture came.
    act(() => {
      root?.unmount();
    });
    await settle();
    expect(dropped).toEqual([BOARD.id]);
  });

  test("the tab keeps at most 64 MB of what it read, whatever order the reads finish in", async () => {
    const files = [
      "at_00000000000000000000000one",
      "at_00000000000000000000000two",
      "at_0000000000000000000000three",
    ];
    const { api, reads, release } = fakeApi({ held: files, size: 25 * 1024 * 1024 });
    const waits = files.map((id) => readFile(api, id).blob);
    // The oldest read finishes last.
    for (const id of [...files].reverse()) await release(id);
    await Promise.all(waits);
    reads.length = 0;
    const again = files.map((id) => readFile(api, id));
    // Three files of 25 MB do not fit in 64 MB: one of them is read again.
    expect(reads).toHaveLength(1);
    for (const one of again) one.leave();
  });

  test("a sign-in that expired is the page's to say: no Try again, and no toast", async () => {
    const { api } = fakeApi({ refuse: new SignedOut() });
    const said: string[] = [];
    const shown = await draw(<FileStrip files={[SHOT, RULES]} />, api, said);
    await settle();
    await act(async () => {
      shown.querySelector<HTMLButtonElement>('button[data-part="file"]')?.click();
      await Promise.resolve();
    });
    await settle();
    expect(failures).toHaveLength(2);
    expect(failures.every((error) => error instanceof SignedOut)).toBe(true);
    expect(said).toEqual([]);
    expect(shown.querySelector("[data-lost]")).toBeNull();
  });

  test("a picture that cannot be shown says so by its name, and Save stays", async () => {
    const { api } = fakeApi();
    const shown = await draw(<FileStrip files={[SHOT]} />, api);
    await settle();
    await act(async () => {
      shown.querySelector("figure img")?.dispatchEvent(new Event("error"));
      await Promise.resolve();
    });
    expect(shown.querySelector("figcaption")?.textContent).toBe("shot.png · cannot be shown");
    await act(async () => {
      shown.querySelector<HTMLButtonElement>("figure button")?.click();
      await Promise.resolve();
    });
    await settle();
    const dialog = document.querySelector('[data-part="picture-view"]');
    await act(async () => {
      dialog?.querySelector("img")?.dispatchEvent(new Event("error"));
      await Promise.resolve();
    });
    expect(dialog?.querySelector('[role="status"]')?.textContent).toContain(
      "This picture cannot be shown here.",
    );
    const save = [...(dialog?.querySelectorAll("button") ?? [])].find(
      (b) => b.textContent === "Save",
    );
    expect(save?.hasAttribute("disabled")).toBe(false);
  });
});
