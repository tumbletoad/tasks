// The product's icons, as `pnpm icons` writes them from the gate (gate.ts) and the build reads them:
// it never draws. One icon must do wherever the platform does not choose by its own light or dark
// (a window, a taskbar, a launcher, an executable): the Sumi tile, the paper gate on ink, as the
// owner drew it. The page's favicon follows the system's light or dark itself.
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ICONS = fileURLToPath(new URL("../icons/", import.meta.url));

/** The sizes the platforms ask for: Linux's hicolor set, the page's 192, and 1024 for macOS. */
export const ICON_SIZES = [16, 24, 32, 48, 64, 128, 192, 256, 512, 1024] as const;

export type IconSize = (typeof ICON_SIZES)[number];

/** The Sumi tile, scalable: the Linux launcher's icon and the page manifest's. */
export const ICON_SVG = join(ICONS, "icon.svg");

/** The page's favicon: the gate alone, ink in a light browser and paper in a dark one. */
export const FAVICON_SVG = join(ICONS, "favicon.svg");

/** The Sumi tile at `size`, in the cut for that size. */
export const iconPng = (size: IconSize): string => join(ICONS, `icon-${String(size)}.png`);

/**
 * The name, the gate with "asks": ink, paper, or following the system's light or dark; the
 * regular cut, or the heavier one for small sizes.
 */
export const wordmarkFile = (cut: "regular" | "small", fill: "ink" | "paper" | "auto"): string =>
  join(ICONS, `wordmark${cut === "small" ? "-small" : ""}-${fill}.svg`);
