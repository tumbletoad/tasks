// The product's icons, as `pnpm icons` writes them from the gate (gate.ts) and the build reads them:
// it never draws. The icon is one for a light and a dark ground alike: the gate in ink on a paper
// tile, with the sun from 24 px up. The page's favicon follows the system's light or dark itself.
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ICONS = fileURLToPath(new URL("../icons/", import.meta.url));

/**
 * The sizes the platforms ask for, each drawn at its own size: Windows' 16 to 256 (20 and 40 at
 * 125% and 250% scaling), the page's 32, 192 and 512, and 1024.
 */
export const ICON_SIZES = [16, 20, 24, 32, 40, 48, 64, 128, 192, 256, 512, 1024] as const;

export type IconSize = (typeof ICON_SIZES)[number];

/** The icon, scalable, with the sun: the Linux launcher's icon and the page manifest's. */
export const ICON_SVG = join(ICONS, "icon.svg");

/** The page's favicon: the gate alone, ink in a light browser and paper in a dark one. */
export const FAVICON_SVG = join(ICONS, "favicon.svg");

/** The icon at `size`, as drawn for that size. */
export const iconPng = (size: IconSize): string => join(ICONS, `icon-${String(size)}.png`);

/**
 * The name, the gate with "asks": ink, paper, or following the system's light or dark; the
 * regular cut, or the heavier one for small sizes.
 */
export const wordmarkFile = (cut: "regular" | "small", fill: "ink" | "paper" | "auto"): string =>
  join(ICONS, `wordmark${cut === "small" ? "-small" : ""}-${fill}.svg`);
