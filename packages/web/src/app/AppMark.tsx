// The mark beside an agent app's name: its lab's own (OpenAI's for Codex, Claude's for Claude Code
// and Claude Desktop), T3 Code's own, or for an app with none the first letter of its name. The
// drawings are T3 Code's (NOTICES.md).
import css from "./AppMark.module.css";
import { classes } from "./css.ts";

const styles = classes(css, ["mark", "letter"]);

interface Drawing {
  readonly name: string;
  readonly viewBox: string;
  readonly d: string;
  /** The lab's own colour; without one the mark is ink. */
  readonly fill?: string;
  readonly evenOdd?: true;
}

const OPENAI: Drawing = {
  name: "openai",
  viewBox: "100 100 411 411",
  evenOdd: true,
  d: "m252.8 108.8c36.4-9.8 73.5 1.5 98.3 26.3c34-9 71.8-.2 98.4 26.4c26.6 26.6 35.4 64.4 26.4 98.4h0c24.8 24.8 36 61.9 26.3 98.3c-9.8 36.4-38 62.9-72 72c-9.1 34-35.6 62.2-72 72c-36.4 9.8-73.5-1.5-98.3-26.3c-34 9-71.7.2-98.4-26.4c-26.6-26.6-35.4-64.4-26.4-98.4c-24.8-24.8-36.1-61.9-26.3-98.3c9.8-36.4 38-62.9 72-72c9.1-34 35.6-62.2 72-72zm121.5 298.3c0 4.2-2.2 8-5.8 10l-84.8 49c18.8 14.5 43.9 20.4 68.5 13.8c34.8-9.4 57.9-40.6 58.4-74.9v-87.3c0-2.6-1.5-5.1-3.8-6.4l-32.5-18.8v114.6zm-122.4 8.8c-3.6 2.1-8 2.1-11.6 0l-84.8-49c-3.1 23.5 4.3 48.2 22.4 66.2h0c25.4 25.5 64 29.9 94 13.1l75.5-43.6c2.3-1.3 3.7-3.8 3.7-6.4v-37.6l-99.2 57.3zm116.7-195.3c-2.3-1.3-5.1-1.3-7.4 0l-32.6 18.8l99.3 57.3c3.6 2.1 5.8 5.9 5.8 10.1v97.9c21.9-9 39.5-27.8 46.2-52.5c9.3-34.8-6.2-70.3-35.7-87.9l-75.6-43.7zm-191.3-14.3c-21.9 9-39.5 27.8-46.2 52.5c-9.3 34.8 6.2 70.4 35.7 87.9l75.6 43.7c2.3 1.3 5.1 1.3 7.4 0l32.6-18.8l-99.3-57.3c-3.6-2.1-5.8-5.9-5.8-10v-98zm82.5 72.8v52.8l45.7 26.3l45.6-26.3v-52.8l-45.6-26.3l-45.7 26.3zm67.5-134.2c-18.8-14.5-43.9-20.4-68.5-13.7c-34.8 9.3-57.9 40.5-58.4 74.8v87.3c0 2.6 1.5 5.1 3.8 6.4l32.5 18.8v-114.6c0-4.2 2.2-8 5.8-10l84.8-49zm105.8 33c-25.4-25.5-64-29.9-94-13.1l-75.5 43.6c-2.3 1.3-3.7 3.8-3.7 6.4v37.6l99.2-57.3c3.6-2.1 8-2.1 11.6 0l84.8 49c3.1-23.5-4.3-48.2-22.4-66.2h0z",
};

const CLAUDE: Drawing = {
  name: "claude",
  viewBox: "0 0 256 257",
  d: "m50.2 170.3l50.4-28.2l.8-2.5l-.8-1.4h-2.5l-8.4-.5l-28.8-.8l-24.9-1l-24.2-1.3l-6.1-1.3l-5.7-7.5l.6-3.8l5.1-3.4l7.3.7l16.2 1.1l24.3 1.6l17.7 1.1l26.1 2.7h4.1l.6-1.7l-1.4-1l-1.1-1.1l-25.2-17l-27.2-18l-14.2-10.4l-7.8-5.2l-3.8-5l-1.7-10.7l7-7.7l9.4.6l2.4.7l9.5 7.3l20.3 15.7l26.6 19.6l3.9 3.2l1.6-1.1l.2-.7l-1.8-3l-14.4-26.1l-15.5-26.5l-6.8-11.1l-1.9-6.6c-.6-2.7-1.1-5-1.1-7.8l8-10.8l4.4-1.4l10.6 1.4l4.5 3.9l6.6 15.1l10.7 23.8l16.6 32.3l4.9 9.6l2.6 8.9l.9 2.7h1.7v-1.5l1.4-18.2l2.5-22.4l2.5-28.8l.8-8.1l4-9.7l8-5.2l6.2 2.9l5.2 7.4l-.8 4.7l-3 19.8l-6 30.9l-3.9 20.8h2.3l2.6-2.6l10.5-13.9l17.6-22.1l7.8-8.7l9.1-9.7l5.8-4.6h11l8.1 12.1l-3.6 12.4l-11.3 14.4l-9.4 12.2l-13.5 18.1l-8.4 14.5l.7 1.2l2-.2l30.5-6.5l16.5-2.9l19.6-3.4l8.9 4.1l1 4.2l-3.5 8.7l-21 5.1l-24.7 5l-36.7 8.7l-.4.3l.5.6l16.5 1.6l7.1.4h17.3l32.2 2.4l8.4 5.5l5.1 6.9l-.8 5.1l-13 6.6l-17.5-4.1l-40.8-9.7l-14-3.5h-2v1.1l11.7 11.5l21.4 19.3l26.7 24.9l1.4 6.1l-3.4 4.9l-3.7-.5l-23.5-17.7l-9.1-8l-20.5-17.3h-1.4v1.8l4.8 6.9l25 37.6l1.3 11.6l-1.8 3.7l-6.5 2.3l-7.1-1.3l-14.7-20.6l-15.1-23.1l-12.2-20.7l-1.5.8l-7.2 77.5l-3.3 3.9l-7.8 3l-6.5-4.9l-3.4-8l3.4-15.8l4.2-20.5l3.3-16.3l3.1-20.3l1.8-6.8l-.1-.4l-1.5.2l-15.3 21l-23.3 31.4l-18.4 19.7l-4.4 1.8l-7.7-4l.8-7l4.2-6.3l25.5-32.4l15.4-20.1l9.9-11.6l-.1-1.7h-.6l-67.6 43.9l-12.1 1.6l-5.2-4.9l.7-8l2.4-2.5l20.4-14h-.1z",
  fill: "#d97757",
};

const T3: Drawing = {
  name: "t3",
  viewBox: "15.5309 37 94.3941 56.96",
  d: "m33.5 93v-45.4h-18v-10.6h48.8v10.6h-17.9v45.4h-12.9zm53.2 1c-3.9 0-7.7-.5-11.6-1.6c-3.8-1-7.1-2.5-9.7-4.4l5-10c2.1 1.6 4.6 2.8 7.4 3.7c2.9.9 5.7 1.4 8.6 1.4c3.3 0 5.8-.7 7.7-1.9c1.9-1.3 2.8-3.1 2.8-5.3c0-2.2-.8-3.8-2.5-5.1c-1.6-1.2-4.3-1.8-8-1.8h-5.9v-8.6l15.6-17.6l1.4 4.6h-29.3v-10.4h39.2v8.4l-15.6 17.7l-6.5-3.8h3.7c6.9 0 12.1 1.6 15.6 4.7c3.6 3.1 5.3 7 5.3 11.9c0 3.1-.8 6.1-2.5 8.9c-1.6 2.7-4.1 4.9-7.6 6.6c-3.4 1.7-7.7 2.6-13.1 2.6z",
};

/** By an instance's target, setup's name for its app (`claude-code`), or the monitor's (`claude`). */
const DRAWINGS: Readonly<Record<string, Drawing>> = {
  "codex-cli": OPENAI,
  "codex-app": OPENAI,
  codex: OPENAI,
  "claude-cli": CLAUDE,
  "claude-code": CLAUDE,
  claude: CLAUDE,
  "claude-desktop": CLAUDE,
  t3: T3,
};

/**
 * The mark of an app, by its target or another name for it. An app without a drawing shows the
 * first letter of `app`, or nothing when `app` is not given.
 */
export function AppMark({
  target,
  app,
  className = "",
}: {
  readonly target: string;
  readonly app?: string;
  readonly className?: string;
}) {
  const drawing = DRAWINGS[target];
  if (drawing === undefined) {
    if (app === undefined) return null;
    return (
      <span className={`${styles.letter} ${className}`} data-mark="letter" aria-hidden="true">
        {Array.from(app.trim())[0]?.toUpperCase()}
      </span>
    );
  }
  return (
    <svg
      className={`${styles.mark} ${className}`}
      data-mark={drawing.name}
      viewBox={drawing.viewBox}
      fill={drawing.fill ?? "currentColor"}
      aria-hidden="true"
      focusable="false"
    >
      <path fillRule={drawing.evenOdd ? "evenodd" : undefined} d={drawing.d} />
    </svg>
  );
}
