// The icon's drawing: the sun stands between the poles and under the beam, its reflection ends
// level with the feet, and the roof's tips stay inside the tile's rounded corners, in each cut.
import { describe, expect, test } from "vitest";
import { placeIn, REGULAR, SMALL, sunPath } from "./gate.ts";

/** A path's extent; each of its arcs is a half circle, turning right, as the sun draws them. */
function extent(d: string) {
  const xs: number[] = [];
  const ys: number[] = [];
  let at = [0, 0];
  for (const [, command, args] of d.matchAll(/([MLQAZ])([^MLQAZ]*)/g)) {
    const n = (args ?? "").trim().split(/\s+/).filter(Boolean).map(Number);
    if (command === "Z") continue;
    if (command === "A") {
      const [radius = 0, , , , , x = 0, y = 0] = n;
      const [x0 = 0, y0 = 0] = at;
      const length = Math.hypot(x - x0, y - y0);
      xs.push((x0 + x) / 2 + (radius * (y - y0)) / length);
      ys.push((y0 + y) / 2 - (radius * (x - x0)) / length);
    }
    const points = command === "A" ? n.slice(5) : n;
    for (let i = 0; i + 1 < points.length; i += 2) {
      xs.push(points[i] ?? 0);
      ys.push(points[i + 1] ?? 0);
    }
    at = points.slice(-2);
  }
  return {
    left: Math.min(...xs),
    right: Math.max(...xs),
    top: Math.min(...ys),
    bottom: Math.max(...ys),
  };
}

describe("[A7.3.2.brand.sun] the icon's sun and gate keep clear of each other and of the tile's corners", () => {
  for (const [cut, p] of [
    ["regular", REGULAR],
    ["small", SMALL],
  ] as const) {
    test(`the sun stands between the poles, under the beam, and ends at the feet: ${cut}`, () => {
      const sun = extent(sunPath(p));
      const inner = p.pole - p.poleWidth / 2;
      expect(sun.left).toBeGreaterThan(-inner);
      expect(sun.right).toBeLessThan(inner);
      expect(sun.top).toBeGreaterThan(p.beamTop + p.beam);
      expect(sun.bottom).toBeCloseTo(p.foot, 0);
    });

    test(`the roof's tips stay inside the tile's rounded corners: ${cut}`, () => {
      const at = placeIn(p, 1024, p.tile);
      const tip = { x: at.cx - p.half * at.scale, y: at.top };
      // The tile is 1024 square with corners of radius 224.
      expect(Math.hypot(tip.x - 224, tip.y - 224)).toBeLessThan(224 - 16);
    });
  }
});
