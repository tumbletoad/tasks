// The product's mark: the owner's gate, two T's under a roof whose ends rise, with a second beam
// that nearly meets in the middle and opens in a V, so the two T's stay apart. Every icon of
// TTasks is drawn from here (scripts/icons.ts, the phone's adaptive icon): a changed measure
// changes them all. The measures are the owner's sketch's, five times enlarged, with the origin
// at the gate's middle and y = 0 at the roof's tips. SMALL is the same gate cut heavier, for 32 px
// and below, where the regular cut's thin parts would blur away. gatePath gives the gate on its own,
// for any other use of the mark.
import { SUMI, WASHI } from "./palette.ts";

/** The four colours: the themes' own grounds and text. */
export const GATE_COLORS = {
  /** Washi's text: the gate on a light ground. */
  ink: WASHI.tokens.text,
  /** Sumi's text: the gate on a dark ground. */
  paper: SUMI.tokens.text,
  /** Washi's ground. */
  washi: WASHI.tokens.bg,
  /** Sumi's ground. */
  sumi: SUMI.tokens.bg,
} as const;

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
  beamTop: 225,
  beam: 45,
  beamHalf: 371,
  kiss: 4,
  tile: 0.76,
};

export const SMALL: GateMeasures = {
  ...REGULAR,
  gap: 36,
  roof: 112,
  poleWidth: 92,
  beamTop: 228,
  beam: 66,
  kiss: 14,
  footRound: 6,
  tile: 0.84,
};

/** The cut for an icon shown `px` large. */
export const cutFor = (px: number): GateMeasures => (px <= 32 ? SMALL : REGULAR);

const r = (n: number): string => String(Math.round(n * 10) / 10);

/** The left T's three shapes as path data; `at` places a point. */
function half(p: GateMeasures, at: (x: number, y: number) => readonly [number, number]): string {
  const P = (x: number, y: number) => at(x, y).map(r).join(" ");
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

/** The whole gate's path data, `scale` large, with its middle at `cx` and its top at `top`. */
export function gatePath(p: GateMeasures, scale = 1, cx = 0, top = 0): string {
  const left = half(p, (x, y) => [cx + x * scale, top + y * scale]);
  const right = half(p, (x, y) => [cx - x * scale, top + y * scale]);
  return left + right;
}

/** The gate's path data centred in a square `size` wide, `share` of it wide. */
export function gateIn(p: GateMeasures, size: number, share: number): string {
  const scale = (size * share) / (2 * p.half);
  return gatePath(p, scale, size / 2, (size - p.foot * scale) / 2);
}

const AUTO = (ground: boolean): string =>
  `<style>.m{fill:${GATE_COLORS.ink}}${ground ? `.g{fill:${GATE_COLORS.washi}}` : ""}` +
  `@media (prefers-color-scheme:dark){.m{fill:${GATE_COLORS.paper}}` +
  `${ground ? `.g{fill:${GATE_COLORS.sumi}}` : ""}}</style>`;

/** The gate alone on nothing: ink, paper, or "auto" to follow the system's light or dark. */
export function markSvg(p: GateMeasures, fill: "ink" | "paper" | "auto"): string {
  const pad = 26;
  const box = `${r(-p.half - pad)} ${r(-pad)} ${r(2 * (p.half + pad))} ${r(p.foot + 2 * pad)}`;
  const paint =
    fill === "auto" ? `${AUTO(false)}<path class="m"` : `<path fill="${GATE_COLORS[fill]}"`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${box}">${paint} d="${gatePath(p)}"/></svg>\n`;
}

/**
 * The gate on its rounded tile, 1024 wide: Washi (ink on paper), Sumi (paper on ink), or "auto" to
 * follow the system's light or dark. Where one icon must do for both, it is Sumi's, as the owner
 * drew it.
 */
export function tileSvg(p: GateMeasures, look: "washi" | "sumi" | "auto"): string {
  const d = gateIn(p, 1024, p.tile);
  const body =
    look === "auto"
      ? `${AUTO(true)}<rect class="g" width="1024" height="1024" rx="224"/><path class="m" d="${d}"/>`
      : `<rect width="1024" height="1024" rx="224" fill="${look === "washi" ? GATE_COLORS.washi : GATE_COLORS.sumi}"/>` +
        `<path fill="${look === "washi" ? GATE_COLORS.ink : GATE_COLORS.paper}" d="${d}"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024">${body}</svg>\n`;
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
  const paint = fill === "auto" ? `${AUTO(false)}<g class="m">` : `<g fill="${GATE_COLORS[fill]}">`;
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${box}">${paint}` +
    `<path d="${gatePath(p)}"/><path d="${letters.d}"/></g></svg>\n`
  );
}
