// The app's icon resources on Android, drawn from the gate in @ttasks/brand: an adaptive icon with
// the paper ground behind, the sun and the gate in ink in front, one for day and night alike, and
// the gate alone as the monochrome layer that themed icons tint. Imported by its path, so a test
// runs where the app's own packages are not installed.
import {
  gatePath,
  GATE_COLORS,
  placeIn,
  REGULAR,
  sunPath,
} from "../../../packages/brand/src/gate.ts";

/** The icon's resource name: @mipmap/ttasks_icon. */
export const ICON_RESOURCE = "ttasks_icon";

/**
 * An adaptive icon is 108 units square, and a launcher may show only the circle of 66 in its
 * middle: at this share of the width the gate's roof tips stay inside it.
 */
const AT = placeIn(REGULAR, 108, 0.48);

const vector = (paths: string): string =>
  `<vector xmlns:android="http://schemas.android.com/apk/res/android" android:width="108dp" android:height="108dp" android:viewportWidth="108" android:viewportHeight="108">\n` +
  paths +
  `</vector>\n`;

const path = (fill: string, data: string): string =>
  `  <path android:fillColor="${fill}" android:pathData="${data}"/>\n`;

/** The resource files, by their path under res/. */
export function iconResources(): Record<string, string> {
  return {
    "drawable/ttasks_icon_gate.xml": vector(
      path(GATE_COLORS.seal, sunPath(REGULAR, AT)) + path(GATE_COLORS.ink, gatePath(REGULAR, AT)),
    ),
    // The system tints the monochrome layer itself: only its shape counts.
    "drawable/ttasks_icon_monochrome.xml": vector(path("#FFFFFFFF", gatePath(REGULAR, AT))),
    "values/ttasks_icon.xml":
      `<resources>\n` +
      `  <color name="ttasks_icon_ground">${GATE_COLORS.washi}</color>\n` +
      `</resources>\n`,
    [`mipmap-anydpi-v26/${ICON_RESOURCE}.xml`]:
      `<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">\n` +
      `  <background android:drawable="@color/ttasks_icon_ground"/>\n` +
      `  <foreground android:drawable="@drawable/ttasks_icon_gate"/>\n` +
      `  <monochrome android:drawable="@drawable/ttasks_icon_monochrome"/>\n` +
      `</adaptive-icon>\n`,
  };
}
