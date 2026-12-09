// @vitest-environment happy-dom
//
// An entry's files on the page (Files.tsx), rendered by React into happy-dom with a fake service:
// a chip where the text names a file, the previews and chips under it, a picture large over the
// page, a file saved under its name, and a file the space lost. Fixture data only.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, test, vi } from "vitest";
import { Refused, type Api } from "../api.ts";
import { ToastContext } from "../app/frame.ts";
import { Session, type SessionValue } from "../context.ts";
import { I18n } from "../i18n/intl.tsx";
import { Markdown } from "../task/markdown.tsx";
import { Asked } from "../task/RunBody.tsx";
import { FileStrip } from "./Files.tsx";
import type { EntryFile } from "./files.ts";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SHOT: EntryFile = {
  id: "at_0000000000000000000000shot",
  name: "shot.png",
  type: "image/png",
  size: 189_000,
};
const RULES: EntryFile = {
  id: "at_000000000000000000000rules",
  name: "request-rules.pdf",
  type: "application/octet-stream",
  size: 412_000,
};

let root: Root | undefined;
let host: HTMLElement | undefined;

afterEach(() => {
  act(() => {
    root?.unmount();
  });
  host?.remove();
  vi.restoreAllMocks();
});

/** The service: each file's bytes, or a refusal; what was read is counted. */
function fakeApi(lost: readonly string[] = []) {
  const reads: string[] = [];
  const api = {
    readFile: (id: string) => {
      reads.push(id);
      return lost.includes(id)
        ? Promise.reject(new Refused(404, "not_found", "This file is lost from this space"))
        : Promise.resolve(new TextEncoder().encode(`bytes of ${id}`).buffer);
    },
  };
  return { api: api as unknown as Api, reads };
}

async function draw(node: React.ReactNode, api: Api, said: string[] = []): Promise<HTMLElement> {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => {
    root?.render(
      <I18n>
        <Session.Provider value={{ api } as SessionValue}>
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
  test("the text shows a chip where it names one of its files, and the files stand under it", async () => {
    const { api } = fakeApi();
    const text =
      `The sketch ![shot.png](attachment:${SHOT.id}) shows it; the rules are in ` +
      `[request-rules.pdf](attachment:${RULES.id}). Not this one: ![x](attachment:at_000000000000000000000other), ` +
      `nor \`![shot.png](attachment:${SHOT.id})\`.`;
    const shown = await draw(
      <>
        <Markdown text={text} files={[SHOT, RULES]} />
        <FileStrip files={[SHOT, RULES]} />
      </>,
      api,
    );
    await settle();
    const paragraph = shown.querySelector("[data-md] p");
    const chips = [...(paragraph?.querySelectorAll('[data-part="file"]') ?? [])];
    expect(chips.map((chip) => chip.textContent)).toEqual([
      "shot.png189 KB",
      "request-rules.pdf412 KB",
    ]);
    expect(paragraph?.textContent).toContain("The sketch shot.png189 KB shows it");
    // A file the entry does not carry, and code, stay as the text says them.
    expect(paragraph?.textContent).toContain("Not this one: !x,");
    expect(paragraph?.querySelector("code")?.textContent).toBe(
      `![shot.png](attachment:${SHOT.id})`,
    );

    const strip = shown.querySelector('[data-part="files"]');
    expect(strip?.querySelector("figure button")?.getAttribute("aria-label")).toBe(
      "Show shot.png, 189 KB",
    );
    expect(strip?.querySelector("figure img")?.getAttribute("src")).toMatch(/^blob:/u);
    expect(strip?.querySelector("figcaption")?.textContent).toBe("shot.png · 189 KB");
    expect(
      [...(strip?.querySelectorAll("button") ?? [])].map((b) => b.getAttribute("aria-label")),
    ).toEqual(["Show shot.png, 189 KB", "Save request-rules.pdf, 412 KB"]);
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
    const { api } = fakeApi([SHOT.id, RULES.id]);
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
    // A picture is read to be shown, so it says so at once, in the text and under it.
    const lost = [...shown.querySelectorAll("[data-lost]")].map((chip) => chip.textContent);
    expect(lost).toEqual(["shot.pngnot available", "shot.pngnot available"]);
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
});
