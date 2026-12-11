// Finding a setting by the words a person uses: its label, its description, and the other words
// people say for it, from every page, best first.
import { createIntl } from "react-intl";
import { describe, expect, test } from "vitest";
import { CLI_NAME, MONITOR_NAME, PRODUCT_NAME, WEBSITE } from "@ttasks/brand";
import en from "../i18n/en.json" with { type: "json" };
import type { MessageId, Values } from "../i18n/intl.tsx";
import { findable, findSettings, keyOf, type Here } from "./settings-find.ts";

const intl = createIntl({
  locale: "en",
  messages: en,
  onError: (e) => {
    throw e;
  },
});
const t = (id: MessageId, values?: Values) =>
  intl.formatMessage(
    { id },
    {
      product: PRODUCT_NAME,
      cli: CLI_NAME,
      monitor: MONITOR_NAME,
      website: WEBSITE,
      ...values,
    },
  );

const WINDOW: Here = { window: true, updates: true };
const found = (query: string, here: Here = WINDOW) =>
  findSettings(query, t, findable(here)).map(keyOf);

describe("[A7.3.12.settings.find] a word finds its setting, on whichever page it is", () => {
  test("the words people use find a setting whose label does not hold them", () => {
    expect(found("dark")).toEqual(["theme"]);
    expect(found("zoom")).toEqual(["scale"]);
    expect(found("Light mode")).toEqual(["theme"]);
    expect(found("pair")).toEqual(["phones"]);
    expect(found("console")).toEqual(["terminal"]);
  });

  test("the label and the description find it, in any case, accents and word starts", () => {
    expect(found("THEME")).toEqual(["theme"]);
    expect(found("thème")).toEqual(["theme"]);
    expect(found("sing let")).toEqual(["single-keys"]);
    // In the description of single-letter keys alone.
    expect(found("screen reader")).toEqual(["single-keys"]);
    expect(found("markdown")).toEqual(["files"]);
  });

  test("a label that begins with the words comes first, then one that holds them", () => {
    expect(found("show")[0]).toBe("keys");
    expect(found("backups")[0]).toBe("folder");
    expect(found("effort")[0]).toBe("levels");
  });

  test("it offers what this copy shows: a page without the setting, the browser's own words", () => {
    // A copy that does not update itself has no switch: About's versions are the match.
    expect(found("upgrade", { window: true, updates: false })).toEqual(["versions"]);
    expect(found("upgrade")).toEqual(["updates-check"]);
    // In a browser the scale is the explanation that names the browser's zoom.
    expect(found("browser zoom", { window: false, updates: true })).toEqual(["scale"]);
    expect(found("browser zoom")).toEqual([]);
  });

  test("About's rows are found by the words of a version, the licence and About itself", () => {
    expect(found("version")[0]).toBe("versions");
    expect(found("version")).toContain("updates-check");
    expect(found("build")).toEqual(["versions"]);
    expect(found("licence")).toEqual(["terms"]);
    expect(found("license")).toEqual(["terms"]);
    expect(found("privacy")).toEqual(["terms", "ask-usage"]);
    expect(found("about")).toEqual(["versions", "terms"]);
  });

  test("words that start no word of any setting find nothing, and nothing asked finds nothing", () => {
    expect(found("zzz")).toEqual([]);
    expect(found("dark zzz")).toEqual([]);
    expect(found("   ")).toEqual([]);
    // Inside a word is not a start: "eme" is no theme.
    expect(found("eme")).toEqual([]);
  });
});
