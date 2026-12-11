// @vitest-environment happy-dom
//
// A window's frame takes the focus as it comes only inside a window: the same frame elsewhere (a
// tab beside the list) leaves it where the person has it. Rendered by React into a DOM (happy-dom).
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { I18n } from "../i18n/intl.tsx";
import { WindowFrame, WindowOverlay } from "./Window.tsx";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
});

const frame = (
  <WindowFrame
    id="t_1"
    path={null}
    heading="Renew the library card"
    title={null}
    main={null}
    onClose={() => undefined}
  />
);

const heading = () => document.querySelector('[data-part="window-heading"]');

describe("[A7.3.12.frame.web.focus] a frame takes the focus only in a window", () => {
  test("a frame outside a window leaves the focus where it was; in a window its heading takes it", () => {
    const before = document.createElement("button");
    document.body.append(before);
    before.focus();
    const focused: EventTarget[] = [];
    const note = (event: FocusEvent) => {
      if (event.target !== null) focused.push(event.target);
    };
    document.addEventListener("focusin", note);
    act(() => {
      root.render(<I18n>{frame}</I18n>);
    });
    expect(heading()).not.toBeNull();
    expect(focused).toEqual([]);
    expect(document.activeElement).toBe(before);

    act(() => {
      root.render(
        <I18n>
          <WindowOverlay label="Renew the library card" onClose={() => undefined}>
            {frame}
          </WindowOverlay>
        </I18n>,
      );
    });
    expect(focused).toContain(heading());
    document.removeEventListener("focusin", note);
    before.remove();
  });
});

/** Lets the frame the page is waiting for pass, and what it runs. */
const nextFrame = () =>
  act(
    () =>
      new Promise<void>((done) => {
        requestAnimationFrame(() => {
          done();
        });
      }),
  );

describe("[A7.keys.window-chain.web] a window that follows another gives the focus back to where the first opened", () => {
  test("an add closes its window and opens what it made before a frame passes; closed, the focus is on the button again", async () => {
    const opener = document.createElement("button");
    document.body.append(opener);
    opener.focus();
    const frameOf = (label: string) => (
      <WindowFrame
        id={label}
        path={null}
        heading={label}
        title={null}
        main={null}
        onClose={() => undefined}
      />
    );
    act(() => {
      root.render(
        <I18n>
          <WindowOverlay key="new" label="New task" onClose={() => undefined}>
            <input aria-label="Title" autoFocus />
          </WindowOverlay>
        </I18n>,
      );
    });
    act(() => {
      root.render(null);
    });
    act(() => {
      root.render(
        <I18n>
          <WindowOverlay key="made" label="Renew the library card" onClose={() => undefined}>
            {frameOf("Renew the library card")}
          </WindowOverlay>
        </I18n>,
      );
    });
    await nextFrame();
    act(() => {
      root.render(null);
    });
    await nextFrame();
    await nextFrame();
    expect(document.activeElement).toBe(opener);
    opener.remove();
  });
});
