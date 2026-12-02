// The product's mark: the owner's gate, two T's under a roof whose ends rise, with a second beam
// that nearly meets in the middle and opens in a V, so the two T's stay apart. Every icon of
// TTasks is drawn from here (scripts/icons.ts, the phone's adaptive icon): a changed measure
// changes them all. The measures are the owner's sketch's, five times enlarged, with the origin
// at the gate's middle and y = 0 at the roof's tips. SMALL is the same gate cut heavier, for 40 px
// and below, where the regular cut's thin parts would blur away. The icon is the gate in ink on a
// paper tile with a red sun setting between its poles; gatePath gives the gate on its own, for any
// other use of the mark.
import { SUMI, WASHI } from "./palette.ts";

/** The colours: the themes' text, Washi's ground, and the palette's seal red. */
export const GATE_COLORS = {
  /** Washi's text: the gate on a light ground. */
  ink: WASHI.tokens.text,
  /** Sumi's text: the gate on a dark ground. */
  paper: SUMI.tokens.text,
  /** Washi's ground: the tile. */
  washi: WASHI.tokens.bg,
  /** The sun, in the red that stands on Washi's ground. */
  seal: WASHI.tokens.late,
} as const;

/** The sun between the poles: half a disc on a waterline, and its reflection under it. */
export interface SunMeasures {
  /** How far the disc stays in from the poles' inner sides. */
  readonly inset: number;
  /** Each reflected line's share of the disc's width, top down. */
  readonly lines: readonly number[];
  /** A line's thickness, and the space above each line. */
  readonly line: number;
  readonly space: number;
}

export interface GateMeasures {
  /** From the middle to a roof tip. */
  readonly half: number;
  /** Half the split between the two T's. */
  readonly gap: number;
  /** How far a tip stands above the roof's middle. */
  readonly rise: number;
  /** The roof's thickness. */
  readonly roof: number;
  /** How far the roof's outer end leans in, top to bottom. */
  readonly lean: number;
  /** A pole's middle, from the gate's middle. */
  readonly pole: number;
  readonly poleWidth: number;
  /** The poles' foot. */
  readonly foot: number;
  readonly footRound: number;
  /** The second beam's top, and its thickness. */
  readonly beamTop: number;
  readonly beam: number;
  /** The beam's outer end, at its top. */
  readonly beamHalf: number;
  /** Half of what stays open between the beam's two halves at their foot. */
  readonly kiss: number;
  /** How much of a tile's width the gate takes on it (the owner's choice). */
  readonly tile: number;
  readonly sun: SunMeasures;
}

export const REGULAR: GateMeasures = {
  half: 406,
  gap: 21,
  rise: 35,
  roof: 98,
  lean: 15,
  pole: 201,
  poleWidth: 66,
  foot: 595,
  footRound: 10,
  beamTop: 193,
  beam: 45,
  beamHalf: 371,
  kiss: 4,
  tile: 0.86,
  sun: { inset: 32, lines: [0.86, 0.6, 0.34], line: 24, space: 16 },
};

export const SMALL: GateMeasures = {
  ...REGULAR,
  gap: 36,
  roof: 112,
  poleWidth: 92,
  beamTop: 202,
  beam: 66,
  kiss: 14,
  footRound: 6,
  tile: 0.91,
  sun: { inset: 24, lines: [0.78, 0.42], line: 36, space: 24 },
};

/** The cut for an icon shown `px` large. */
export const cutFor = (px: number): GateMeasures => (px <= 40 ? SMALL : REGULAR);

/** Below 24 px the sun is a blot, and the tile carries the gate alone. */
export const sunFor = (px: number): boolean => px >= 24;

const r = (n: number): string => String(Math.round(n * 10) / 10);

/** Where a drawing in the gate's measures lands: `scale` large, its middle at `cx`, its top at `top`. */
export interface Place {
  readonly scale: number;
  readonly cx: number;
  readonly top: number;
}

const AS_DRAWN: Place = { scale: 1, cx: 0, top: 0 };

/** The gate centred in a square `size` wide, `share` of it wide. */
export function placeIn(p: GateMeasures, size: number, share: number): Place {
  const scale = (size * share) / (2 * p.half);
  return { scale, cx: size / 2, top: (size - p.foot * scale) / 2 };
}

/** A point of the drawing, placed, and mirrored when `side` is -1. */
const point =
  (at: Place, side: 1 | -1 = 1) =>
  (x: number, y: number): string =>
    `${r(at.cx + side * x * at.scale)} ${r(at.top + y * at.scale)}`;

/** The left T's three shapes as path data, or the right T's when `side` is -1. */
function half(p: GateMeasures, at: Place, side: 1 | -1): string {
  const P = point(at, side);
  const roofFoot = p.rise + p.roof;
  const beamLean = (p.lean * p.beam) / p.roof;
  // Every shape runs the same way round, so where two overlap the fill stays whole.
  const roof =
    `M${P(-p.gap, roofFoot)}` +
    `Q${P(-p.half * 0.48, roofFoot)} ${P(-p.half + p.lean, p.roof - 1)}` +
    `L${P(-p.half, 0)}` +
    `Q${P(-p.half * 0.48, p.rise)} ${P(-p.gap, p.rise)}Z`;
  const x0 = -p.pole - p.poleWidth / 2;
  const x1 = -p.pole + p.poleWidth / 2;
  const pole =
    `M${P(x0, roofFoot - 14)}L${P(x1, roofFoot - 14)}L${P(x1, p.foot - p.footRound)}` +
    `Q${P(x1, p.foot)} ${P(x1 - p.footRound, p.foot)}L${P(x0 + p.footRound, p.foot)}` +
    `Q${P(x0, p.foot)} ${P(x0, p.foot - p.footRound)}Z`;
  const beam =
    `M${P(-p.beamHalf, p.beamTop)}L${P(-p.gap, p.beamTop)}` +
    `L${P(-p.kiss, p.beamTop + p.beam)}L${P(-p.beamHalf + beamLean, p.beamTop + p.beam)}Z`;
  return roof + pole + beam;
}

/** The whole gate's path data. */
export function gatePath(p: GateMeasures, at: Place = AS_DRAWN): string {
  return half(p, at, 1) + half(p, at, -1);
}

/**
 * The sun's path data: half a disc between the poles, on a waterline set so that the lowest line of
 * its reflection ends level with the poles' feet, and under it the reflection as lines with round
 * ends that shorten downward.
 */
export function sunPath(p: GateMeasures, at: Place = AS_DRAWN): string {
  const P = point(at);
  const { inset, lines, line, space } = p.sun;
  const radius = p.pole - p.poleWidth / 2 - inset;
  const sea = p.foot - lines.length * (line + space);
  const arc = (round: number) => `A${r(round * at.scale)} ${r(round * at.scale)} 0 0 1 `;
  const disc = `M${P(-radius, sea)}${arc(radius)}${P(radius, sea)}Z`;
  const reflection = lines.map((share, i) => {
    const y = sea + space + i * (line + space);
    const end = radius * share - line / 2;
    return (
      `M${P(-end, y)}L${P(end, y)}${arc(line / 2)}${P(end, y + line)}` +
      `L${P(-end, y + line)}${arc(line / 2)}${P(-end, y)}Z`
    );
  });
  return disc + reflection.join("");
}

/**
 * The icon, 1024 wide: the gate in ink on a paper tile, with the sun behind it when `sun`. One icon
 * for a light and a dark ground alike.
 */
export function tileSvg(p: GateMeasures, sun: boolean): string {
  const at = placeIn(p, 1024, p.tile);
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024">` +
    `<rect width="1024" height="1024" rx="224" fill="${GATE_COLORS.washi}"/>` +
    (sun ? `<path fill="${GATE_COLORS.seal}" d="${sunPath(p, at)}"/>` : "") +
    `<path fill="${GATE_COLORS.ink}" d="${gatePath(p, at)}"/></svg>\n`
  );
}

/** The icon as it is shown `px` large: its cut, and the sun from 24 px up. */
export const iconSvg = (px: number): string => tileSvg(cutFor(px), sunFor(px));

/** Ink on a light ground and paper on a dark one, as the system chooses. */
const FOLLOW_SYSTEM =
  `<style>.m{fill:${GATE_COLORS.ink}}` +
  `@media (prefers-color-scheme:dark){.m{fill:${GATE_COLORS.paper}}}</style>`;

/** The gate alone on nothing, following the system's light or dark: the page's favicon. */
export function markSvg(p: GateMeasures): string {
  const pad = 26;
  const box = `${r(-p.half - pad)} ${r(-pad)} ${r(2 * (p.half + pad))} ${r(p.foot + 2 * pad)}`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${box}">${FOLLOW_SYSTEM}<path class="m" d="${gatePath(p)}"/></svg>\n`;
}

/**
 * The name: the gate as its "TT", then "asks" in Inter (the page's face), on one baseline, the gate
 * standing `tall` times as high as a capital. The heavier cut, for small sizes, sets its letters
 * heavier too. `tuck` is where the "a" begins, measured from the gate's middle: under the roof's tip.
 */
export const WORDMARK = {
  tall: 1.15,
  regular: { weight: 450, tuck: 399 },
  small: { weight: 620, tuck: 392 },
} as const;

/** The letters "asks" as outlines, drawn from the baseline at the gate's foot. */
export interface WordmarkLetters {
  /** Path data, in the gate's units. */
  readonly d: string;
  /** Where the letters end, measured from the gate's middle. */
  readonly end: number;
}

/** The size of the letters' em, in the gate's units: a capital stands `1 / tall` of the gate. */
export const wordmarkEm = (p: GateMeasures, capHeight: number): number =>
  p.foot / capHeight / WORDMARK.tall;

/** The name in ink, paper, or "auto" to follow the system's light or dark. */
export function wordmarkSvg(
  p: GateMeasures,
  letters: WordmarkLetters,
  fill: "ink" | "paper" | "auto",
): string {
  const pad = 30;
  const box = `${r(-p.half - pad)} ${r(-pad)} ${r(p.half + letters.end + 2 * pad)} ${r(p.foot + 2 * pad)}`;
  const paint =
    fill === "auto" ? `${FOLLOW_SYSTEM}<g class="m">` : `<g fill="${GATE_COLORS[fill]}">`;
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${box}">${paint}` +
    `<path d="${gatePath(p)}"/><path d="${letters.d}"/></g></svg>\n`
  );
}
