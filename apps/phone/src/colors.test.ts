import { describe, expect, it } from "vitest";
import sumi from "../../../packages/web/src/theme/sumi.json" with { type: "json" };
import washi from "../../../packages/web/src/theme/washi.json" with { type: "json" };
import { SUMI, TOKENS, WASHI } from "./colors.ts";

const pick = (tokens: Readonly<Record<string, string>>) =>
  Object.fromEntries(TOKENS.map((token) => [token, tokens[token]]));

describe("[S5.phone.colors] the phone's colours are the page's", () => {
  it("in the dark (Sumi) and in the light (Washi)", () => {
    expect(SUMI).toEqual(pick(sumi.tokens));
    expect(WASHI).toEqual(pick(washi.tokens));
  });
});
