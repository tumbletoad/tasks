// Who the page names for whoever did or asked something, from the labels the service records:
// each label here is the one a real connection's principal carries.
import { describe, expect, test } from "vitest";
import { bridgePrincipal } from "../../service/src/mcp/principal.ts";
import { principalOf, sessionPrincipal } from "../../service/src/ops/caller.ts";
import { createIntl } from "react-intl";
import { actorName, actorShown, actorStarting, IN_TEXT, whoWords } from "../src/actor.ts";
import en from "../src/i18n/en.json" with { type: "json" };

const CATALOGUE: Readonly<Record<string, string>> = en;
const t = (id: string): string => CATALOGUE[id] ?? id;
const instances = [{ key: "codex-work", app: "Codex", label: "Codex · work", target: "codex-cli" }];

describe("[A5.web.actor-names] the page names an agent by its instance's label, never by its stored label", () => {
  test("a launched session, a tools connection, a shell, a hand-made entry, an instance the page does not list, the person and an import", () => {
    const session = sessionPrincipal(
      {
        session: "se_fixture",
        space: "sp_fixture",
        anchor: { kind: "task", id: "t_fixture" },
        home: {
          of: "launch",
          launch: "la_00000000000000000000000001",
          app: "codex-work",
          home: undefined,
        },
      },
      "codex-work",
      "mcp",
    ).label;
    const tools = bridgePrincipal({ instance: "codex-work" }, "m_fixture").label;
    const manual = bridgePrincipal({}, "m_fixture").label;
    const shell = principalOf("cli-agent", "m_fixture").label;
    const person = principalOf("ui", "m_fixture").label;
    const name = (by: string) => actorName(by, instances, t);

    expect(
      [session, tools, shell, manual, "agent:claude-home", person, "import"].map(name),
    ).toEqual(["Codex · work", "Codex · work", "Agent", "Agent", "claude-home", "You", "Import"]);
    // In a sentence that says less, as the Library's lines do.
    expect([shell, person, "import"].map((by) => actorName(by, instances, t, IN_TEXT))).toEqual([
      "an agent",
      "you",
      "the import",
    ]);
    // The mark beside the name follows it: the instance's app, else its initials.
    expect(actorShown(session, instances, t)).toMatchObject({
      who: "Codex · work",
      mark: { target: "codex-cli", app: "Codex" },
    });
    expect(actorShown("agent:claude-home", instances, t)).toEqual({
      who: "claude-home",
      mark: { letters: "CH" },
    });
    expect(actorShown(shell, instances, t)).toEqual({ who: "Agent", mark: { letters: "A" } });
    // At the start of a sentence, as a task's Updates say it: the words, with a capital.
    expect(
      [shell, person, "import", "agent:claude-home"].map((by) => actorStarting(by, instances, t)),
    ).toEqual(["An agent", "You", "The import", "claude-home"]);
  });

  test("a change whose author the page does not know names no one, and never an agent", () => {
    const intl = createIntl({ locale: "en", messages: CATALOGUE });
    const changed = (by: string | undefined) =>
      intl.formatMessage({ id: "edit.changedBy" }, whoWords(by, instances, t));
    expect(changed(undefined)).toBe("Changed elsewhere just now");
    expect(changed("agent:unknown")).toBe("Changed by an agent just now");
    expect(changed("agent:codex-work:se_fixture")).toBe("Changed by Codex · work just now");
  });
});
