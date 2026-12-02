// The phone's icon resources: an adaptive icon of the brand's gate and sun on its paper ground, one
// for day and night, a monochrome layer for themed icons, and the whole gate inside the circle a
// launcher may cut the icon to.
import { describe, expect, it } from "vitest";
import { GATE_COLORS } from "../../../packages/brand/src/gate.ts";
import { ICON_RESOURCE, iconResources } from "./icon-resources.ts";

const files = iconResources();

describe("[S5.phone.icon] the app's icon is the gate with the sun on paper, by day and by night", () => {
  it("is an adaptive icon with the gate in front, its ground behind, and a monochrome layer", () => {
    const adaptive = files[`mipmap-anydpi-v26/${ICON_RESOURCE}.xml`] ?? "";
    expect(adaptive).toContain('<background android:drawable="@color/ttasks_icon_ground"/>');
    expect(adaptive).toContain('<foreground android:drawable="@drawable/ttasks_icon_gate"/>');
    expect(adaptive).toContain('<monochrome android:drawable="@drawable/ttasks_icon_monochrome"/>');
  });

  it("is the sun and the gate in ink on Washi's ground, the same at night, and the gate alone in monochrome", () => {
    expect(files["values/ttasks_icon.xml"]).toContain(GATE_COLORS.washi);
    expect(Object.keys(files).filter((path) => path.startsWith("values-night/"))).toEqual([]);
    const front = files["drawable/ttasks_icon_gate.xml"] ?? "";
    expect([...front.matchAll(/android:fillColor="([^"]+)"/g)].map((m) => m[1])).toEqual([
      GATE_COLORS.seal,
      GATE_COLORS.ink,
    ]);
    expect(files["drawable/ttasks_icon_monochrome.xml"]?.match(/<path /g)).toHaveLength(1);
  });

  it("keeps the whole gate inside the 66-unit circle a launcher may show", () => {
    const path = /android:pathData="([^"]+)"/.exec(
      files["drawable/ttasks_icon_monochrome.xml"] ?? "",
    )?.[1];
    const numbers = (path ?? "").match(/-?\d+(?:\.\d+)?/g)?.map(Number) ?? [];
    expect(numbers.length).toBeGreaterThan(20);
    for (let i = 0; i + 1 < numbers.length; i += 2) {
      const x = (numbers[i] ?? 0) - 54;
      const y = (numbers[i + 1] ?? 0) - 54;
      expect(Math.hypot(x, y)).toBeLessThanOrEqual(33);
    }
  });
});
