// @vitest-environment happy-dom
//
// An agent app's account in Settings: its models, each with a switch for the picker, saved in this
// machine's `agents.hidden_models` with the other accounts' entries kept; and the way to it from the
// app's row, with how many of its models the picker offers.
import { act, useEffect, useRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import type { Instance, RunModel } from "@ttasks/contracts/runs";
import type { Api } from "../api.ts";
import { Session } from "../context.ts";
import { I18n } from "../i18n/intl.tsx";
import type { MachinePreference } from "../store/messages.ts";
import { AgentModels, ModelsEntry } from "./AgentModels.tsx";
import type { AppRow } from "./apps.ts";
import { MachineContext, useMachineControl } from "./machine.ts";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const MODELS: RunModel[] = [
  { id: "model-small", name: "Model Small" },
  { id: "model-large", name: "Model Large" },
  { id: "model-old", name: "model-old" },
];
const ROW: AppRow = {
  key: '["claude-cli","~/.claude-work"]',
  app: "claude-cli",
  label: "Claude Code · work",
  home: "~/.claude-work",
  also: [],
  byName: false,
  open: undefined,
  tools: undefined,
  ready: undefined,
  instance: "claude-work",
};
const runner = (models?: RunModel[]): Instance => ({
  key: "claude-work",
  app: "Claude Code",
  label: "Claude Code · work",
  target: "claude-cli",
  runs: true,
  ...(models === undefined ? {} : { models }),
});

let container: HTMLElement;
let root: Root;
/** Each `agents.hidden_models` the page sent, in order. */
let sent: unknown[];

/** The live store's state as a hook reads it: this one instance. */
interface StubLive {
  readonly subscribe: () => () => void;
  readonly getState: () => { readonly instances: readonly Instance[] };
}

function Page({
  live,
  feed,
  entry,
}: {
  readonly live: StubLive;
  readonly feed: readonly string[];
  readonly entry: boolean;
}) {
  const api = {
    setMachinePreference: (key: string, value: unknown) => {
      sent.push(value);
      return Promise.resolve({ key, value, state: "set" });
    },
  } as unknown as Api;
  const machine = useMachineControl(api);
  // The feed's message, once.
  const fed = useRef(false);
  useEffect(() => {
    if (fed.current) return;
    fed.current = true;
    const said: MachinePreference[] = [{ key: "agents.hidden_models", value: feed, state: "set" }];
    machine.receive(said);
  });
  return (
    <MachineContext.Provider value={machine}>
      <Session.Provider value={{ api, live } as never}>
        {entry ? (
          <ModelsEntry instance="claude-work" onOpen={() => undefined} />
        ) : (
          <AgentModels row={ROW} instance="claude-work" headingLevel={3} onBack={() => undefined} />
        )}
      </Session.Provider>
    </MachineContext.Provider>
  );
}

function show(instance: Instance, feed: readonly string[], entry = false) {
  const state = { instances: [instance] };
  const live: StubLive = { subscribe: () => () => undefined, getState: () => state };
  act(() => {
    root.render(
      <I18n>
        <Page key={String(entry)} live={live} feed={feed} entry={entry} />
      </I18n>,
    );
  });
}

const switches = () =>
  [...container.querySelectorAll<HTMLInputElement>('input[role="switch"]')].map((input) => [
    input.closest("label")?.getAttribute("data-model"),
    input.checked,
  ]);
const flip = (model: string) => {
  act(() => {
    container.querySelector<HTMLElement>(`[data-model="${model}"] input`)?.click();
  });
};
const settle = () =>
  act(async () => {
    for (let i = 0; i < 10; i += 1) await Promise.resolve();
  });

beforeEach(() => {
  sent = [];
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
});

describe("[M6.page.hidden-models] the picker leaves out the models hidden in Settings, and never a choice made before", () => {
  test("an account's page switches each model for the picker and keeps the other accounts' choices", async () => {
    show(runner(MODELS), ["claude-work/model-old", "codex/model-large"]);
    await settle();
    expect(switches()).toEqual([
      ["model-small", true],
      ["model-large", true],
      ["model-old", false],
    ]);
    expect(container.querySelector('[data-part="models-count"]')?.textContent).toBe(
      "3 models, 1 left out of the picker",
    );
    // A model's ID shows beside a name that differs from it.
    expect(container.textContent).toContain("Model Smallmodel-small");

    flip("model-small");
    await settle();
    expect(sent.at(-1)).toEqual([
      "claude-work/model-old",
      "codex/model-large",
      "claude-work/model-small",
    ]);
    expect(switches()[0]).toEqual(["model-small", false]);

    flip("model-old");
    await settle();
    expect(sent.at(-1)).toEqual(["codex/model-large", "claude-work/model-small"]);
  });

  test("an account whose app has not listed its models says so; its row says how many the picker offers", async () => {
    show(runner(), []);
    await settle();
    expect(switches()).toEqual([]);
    expect(container.textContent).toContain("Claude Code has not listed its models yet.");

    show(runner(MODELS), ["claude-work/model-old"], true);
    await settle();
    expect(container.querySelector('[data-part="models-entry"]')?.textContent).toBe(
      "Models2 of 3 in the picker",
    );
  });
});
