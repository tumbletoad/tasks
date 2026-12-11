// The reasons TTAM Core gives for an account as the page shows them: TTAM's own advice never
// reaches the page, and its facts do.
import { describe, expect, test } from "vitest";
import { reasonOf } from "./reasons.ts";

describe("[A5.agents.reasons] TTAM Core's reasons for an account, in words a person can act on in TTasks", () => {
  test("a sign-in in the macOS keychain is one TTasks does not read", () => {
    expect(
      reasonOf(
        "Claude Code keeps its sign-in in the macOS keychain, and reading it is turned off.",
      ),
    ).toBe("Claude Code keeps its sign-in in the macOS keychain, which TTasks does not read.");
  });

  test("a program TTAM did not find keeps the fact without the flag that names it", () => {
    expect(
      reasonOf(
        "Codex executable was not found. Name the native Codex executable with binary in [codex] or --binary codex=PATH.",
      ),
    ).toBe("Codex executable was not found.");
  });

  test("a reason the table does not know is shown as its facts, never as an instruction", () => {
    expect(
      reasonOf(
        "Claude Code is not started in a home TTAM found only from a running process. Add the home with --home claude:LABEL=PATH or homes in [claude] to have its usage asked.",
      ),
    ).toBe("Claude Code is not started in a home TTAM Core found only from a running process.");
    expect(reasonOf("Turn on --frobnicate to read it.")).toBe("Its plan usage is not read.");
    expect(reasonOf("Set usage.live in config.toml.")).toBe("Its plan usage is not read.");
  });

  test("a fact or advice a person can follow stays as written, with TTAM named as the page names it", () => {
    expect(reasonOf("Grok's billing service turned the request away (a rate limit).")).toBe(
      "Grok's billing service turned the request away (a rate limit).",
    );
    expect(
      reasonOf(
        "Sign-in expired: start Antigravity. Any Antigravity launch renews the saved sign-in, agy models among them, without a model turn.",
      ),
    ).toBe(
      "Sign-in expired: start Antigravity. Any Antigravity launch renews the saved sign-in, agy models among them, without a model turn.",
    );
    expect(
      reasonOf(
        "TTAM could not tell which account this home is signed in to, so its reading is not live.",
      ),
    ).toBe(
      "TTAM Core could not tell which account this home is signed in to, so its reading is not live.",
    );
  });
});
