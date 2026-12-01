// The product's icon, provisional until the owner draws the brand: one SVG and the PNGs `pnpm icons`
// renders from it. The page, the desktop window and the installers take their icons from here.
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ICONS = fileURLToPath(new URL("../icons/", import.meta.url));

/** The sizes the platforms ask for: Linux's hicolor set, the page's 192, and 1024 for macOS. */
export const ICON_SIZES = [16, 24, 32, 48, 64, 128, 192, 256, 512, 1024] as const;

export type IconSize = (typeof ICON_SIZES)[number];

export const ICON_SVG = join(ICONS, "icon.svg");

export const iconPng = (size: IconSize): string => join(ICONS, `icon-${String(size)}.png`);
