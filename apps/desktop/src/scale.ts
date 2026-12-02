// The window's scale, which needs no Electron: the sizes it offers, a step through them, the keys
// that step, and a stored value read back. main.ts applies it, the preload hands the sizes to the
// page, and test/rules.test.ts holds it.

/**
 * The sizes the window shows everything at, as zoom factors. Below 80 % the smallest text is under
 * 11 px; at 200 % a window of the default size still lays the page out, in its narrow form.
 */
export const SCALES = [0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2] as const;

/** The step of SCALES nearest to `value`, or 1 for anything that is not a positive number. */
export function nearestScale(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return 1;
  return SCALES.reduce((best, step) =>
    Math.abs(step - value) < Math.abs(best - value) ? step : best,
  );
}

export type ScaleStep = "in" | "out" | "reset";

/** The scale after one step from `now`: the next larger or smaller, held at the ends, or 100 %. */
export function stepScale(now: number, step: ScaleStep): number {
  if (step === "reset") return 1;
  const at = SCALES.indexOf(nearestScale(now) as (typeof SCALES)[number]);
  const to = Math.min(SCALES.length - 1, Math.max(0, at + (step === "in" ? 1 : -1)));
  return SCALES[to] ?? 1;
}

/** The parts of Electron's input event a scale key is read from. */
export interface KeyInput {
  readonly type: string;
  readonly key: string;
  readonly control: boolean;
  readonly meta: boolean;
  readonly alt: boolean;
}

/**
 * The scale step a key press asks for: Ctrl (Cmd on a Mac) with + or =, with - or _, with 0, from
 * the main keys or the number pad. With Alt it is AltGr typing a character, not a command.
 */
export function scaleKeyOf(input: KeyInput, mac: boolean): ScaleStep | undefined {
  if (input.type !== "keyDown" || input.alt || !(mac ? input.meta : input.control)) return;
  if (input.key === "+" || input.key === "=") return "in";
  if (input.key === "-" || input.key === "_") return "out";
  return input.key === "0" ? "reset" : undefined;
}

/** The scale.json the window keeps. */
export const scaleText = (scale: number): string => `${JSON.stringify({ scale })}\n`;

/** The scale a kept scale.json holds: its nearest step, or 1 when it holds none. */
export function readScale(text: string): number {
  try {
    const value: unknown = JSON.parse(text);
    return nearestScale(
      typeof value === "object" && value !== null
        ? (value as { scale?: unknown }).scale
        : undefined,
    );
  } catch {
    return 1;
  }
}
