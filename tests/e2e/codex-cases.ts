// The cases the end-to-end tests' fake Codex plays (fake-codex.ts), and what it says in them, for
// the tests to look for. Fixture data only. Tests only.

/**
 * - `answer`: the plain recording; the final answer, of nine lines with inline code, says what the
 *   brief asked for, the request last
 * - `plain`: the same in three lines, without the request: an answer as a person reads one
 * - `long`: the same, with an answer of eighty lines
 * - `ask`: a blocking question for the person, which the driver turns into "needs you"
 * - `fail`: the turn fails as a signed-out Codex's does
 * - `hold`: works until Stop interrupts its turn
 * - `gate`: starts its turn and works until the test opens its gate, then asks as `ask` does
 */
export type FakeCodexCase = "answer" | "plain" | "long" | "ask" | "fail" | "hold" | "gate";

/** The answer of `answer`, `plain` and `long`, for the request the brief ends with. */
export function fakeAnswer(request: string, long = false, plain = false): string {
  const said = ["Checked the portal's appointment times.", "", "- They match since Sunday."];
  if (plain) return said.join("\n");
  const lines = long
    ? Array.from({ length: 80 }, (_, i) => `${String(i + 1)}. Checked part ${String(i + 1)}.`)
    : [
        ...said,
        "- The `09:00` slot opens on Mondays only.",
        "- Bookings close at `17:00`.",
        "- The `export.csv` columns are unchanged.",
        "- `Late` marks a slot after `16:30`.",
        "- The `Thu` row lists two clinics.",
        "- Reminders go out at `08:00`.",
      ];
  return [...lines, "", `Asked: ${request}`].join("\n");
}

export const FAKE_QUESTION = "Which month should the export cover?";

/** What the signed-out case's turn says. */
export const FAKE_SIGNED_OUT = "401 Unauthorized: not logged in.";
