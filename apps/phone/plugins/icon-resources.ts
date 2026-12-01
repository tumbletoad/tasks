// The app's icon resources on Android, drawn from the gate in @ttasks/brand: an adaptive icon whose
// ground and gate are colour resources with a night variant (ink on Washi's ground by day, paper on
// Sumi's at night, as the system chooses), and the gate alone as the monochrome layer that themed
// icons tint. Imported by its path, so a test runs where the app's own packages are not installed.
import { gateIn, GATE_COLORS, REGULAR } from "../../../packages/brand/src/gate.ts";

/** The icon's resource name: @mipmap/ttasks_icon. */
export const ICON_RESOURCE = "ttasks_icon";

/**
 * An adaptive icon is 108 units square, and a launcher may show only the circle of 66 in its
 * middle: at this share of the width the gate's roof tips stay inside it.
 */
const SHARE = 0.48;

const vector = (fill: string): string =>
  `<vector xmlns:android="http://schemas.android.com/apk/res/android" android:width="108dp" android:height="108dp" android:viewportWidth="108" android:viewportHeight="108">\n` +
  `  <path android:fillColor="${fill}" android:pathData="${gateIn(REGULAR, 108, SHARE)}"/>\n` +
  `</vector>\n`;

const colors = (ground: string, gate: string): string =>
  `<resources>\n` +
  `  <color name="ttasks_icon_ground">${ground}</color>\n` +
  `  <color name="ttasks_icon_gate">${gate}</color>\n` +
  `</resources>\n`;

/** The resource files, by their path under res/. */
export function iconResources(): Record<string, string> {
  return {
    "drawable/ttasks_icon_gate.xml": vector("@color/ttasks_icon_gate"),
    // The system tints the monochrome layer itself: only its shape counts.
    "drawable/ttasks_icon_monochrome.xml": vector("#FFFFFFFF"),
    "values/ttasks_icon.xml": colors(GATE_COLORS.washi, GATE_COLORS.ink),
    "values-night/ttasks_icon.xml": colors(GATE_COLORS.sumi, GATE_COLORS.paper),
    [`mipmap-anydpi-v26/${ICON_RESOURCE}.xml`]:
      `<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">\n` +
      `  <background android:drawable="@color/ttasks_icon_ground"/>\n` +
      `  <foreground android:drawable="@drawable/ttasks_icon_gate"/>\n` +
      `  <monochrome android:drawable="@drawable/ttasks_icon_monochrome"/>\n` +
      `</adaptive-icon>\n`,
  };
}
