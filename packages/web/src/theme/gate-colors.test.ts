// The icon's four colours are the themes' own: the gate in ink on Washi's ground, in paper on
// Sumi's. A theme whose ground or text changes changes the icon with it, or this fails.
import { describe, expect, test } from "vitest";
import { GATE_COLORS } from "@ttasks/brand/gate";
import { SUMI, WASHI } from "./themes.ts";

describe("[A7.3.2.brand.gate-colors] the icon is drawn in the themes' own colours", () => {
  test("ink and Washi's ground are Washi's text and ground; paper and Sumi's ground are Sumi's", () => {
    expect(GATE_COLORS).toEqual({
      ink: WASHI.tokens.text,
      washi: WASHI.tokens.bg,
      paper: SUMI.tokens.text,
      sumi: SUMI.tokens.bg,
    });
  });
});
