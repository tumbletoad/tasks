// A step of the tutorial that tells a person to press a key the page does not answer loses them in
// their first minutes: each single character a step puts in code is a key of the page's keymap.
import { describe, expect, test } from "vitest";
import { TUTORIAL_CHAPTERS, TUTORIAL_LAST } from "../../service/src/hub/tutorial-steps.ts";
import { KEYMAP, type Binding } from "../src/keys/keymap.ts";

describe("[S7.tutorial.keys] Every key a step tells the person to press is a key of the page", () => {
  test("each single character a step puts in code is a key in the page's keymap", () => {
    const keys = new Set(
      KEYMAP.flatMap((action) =>
        action.keys.flatMap((binding: Binding) =>
          binding.after === undefined ? [binding.key] : [binding.key, binding.after],
        ),
      ),
    );
    const named = [...TUTORIAL_CHAPTERS.flatMap((chapter) => chapter.steps), TUTORIAL_LAST]
      .flatMap((step) => [...step.description.matchAll(/`(.)`/gu)])
      .map(([, key]) => key ?? "");
    expect(named.length).toBeGreaterThan(5);
    for (const key of named) expect(keys, key).toContain(key);
  });
});
