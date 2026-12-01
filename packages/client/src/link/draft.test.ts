import { describe, expect, test } from "vitest";
import { keepDraft, keptDraft } from "./draft.ts";
import type { Keep } from "./outbox.ts";

function memory(): Keep {
  const values = new Map<string, string>();
  return {
    read: (name) => values.get(name) ?? null,
    write: (name, text) => {
      values.set(name, text);
    },
  };
}

const pairing = { pin: "A".repeat(43), space: { id: "sp_1" } };
const other = { pin: "B".repeat(43), space: { id: "sp_1" } };

describe("[S5.phone.draft] the capture's unsent words outlast the app and go once sent", () => {
  test("kept words come back after the app starts again, for their pairing only", () => {
    const keep = memory();
    keepDraft(keep, pairing, "Buy mi");
    keepDraft(keep, other, "Call the vet");
    expect(keptDraft(keep, pairing)).toBe("Buy mi");
    expect(keptDraft(keep, other)).toBe("Call the vet");
  });

  test("sent words are cleared and the other pairing's stay", () => {
    const keep = memory();
    keepDraft(keep, pairing, "Buy milk");
    keepDraft(keep, other, "Call the vet");
    keepDraft(keep, pairing, "");
    expect(keptDraft(keep, pairing)).toBe("");
    expect(keptDraft(keep, other)).toBe("Call the vet");
  });

  test("nothing kept, or what was kept unreadable, is no draft", () => {
    const keep = memory();
    expect(keptDraft(keep, pairing)).toBe("");
    keep.write("drafts", "not json");
    expect(keptDraft(keep, pairing)).toBe("");
    keepDraft(keep, pairing, "Buy milk");
    expect(keptDraft(keep, pairing)).toBe("Buy milk");
  });
});
