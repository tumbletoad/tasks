// The app's icon on Android, drawn from the gate in @ttasks/brand: an adaptive icon whose ground and
// gate are colour resources with a night variant (ink on Washi's ground by day, paper on Sumi's at
// night, as the system chooses), and the gate alone as the monochrome layer that themed icons tint.
// Written into the project `expo prebuild` generates, under names of its own, and named as the
// app's icon in its manifest.
import { withAndroidManifest, withDangerousMod, XML, type ConfigPlugin } from "expo/config-plugins";
import { gateIn, GATE_COLORS, REGULAR } from "@ttasks/brand/gate";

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

const withGateIcon: ConfigPlugin = (config) => {
  config = withDangerousMod(config, [
    "android",
    async (c) => {
      const res = `${c.modRequest.platformProjectRoot}/app/src/main/res`;
      for (const [path, text] of Object.entries(iconResources())) {
        await XML.writeXMLAsync({ path: `${res}/${path}`, xml: await XML.parseXMLAsync(text) });
      }
      return c;
    },
  ]);
  return withAndroidManifest(config, (c) => {
    for (const application of c.modResults.manifest.application ?? []) {
      application.$["android:icon"] = `@mipmap/${ICON_RESOURCE}`;
      application.$["android:roundIcon"] = `@mipmap/${ICON_RESOURCE}`;
    }
    return c;
  });
};

export default withGateIcon;
