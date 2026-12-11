// This machine's settings of the page, as every component reads them: the theme, whether
// single-letter keys work, the models the agent picker leaves out and whether the Agent Monitor asks
// the agent apps for plan usage; and the person's home, so a folder shown with `~` is copied whole. The service keeps them (machine.toml) and the feed brings each change,
// so every tab and every browser on this machine follows. A change applies here at once and goes
// to the service; when the service refuses it, the page goes back to what the service holds.
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { Api } from "../api.ts";
import type { MachinePreference } from "../store/messages.ts";
import {
  applyTheme,
  DEFAULT_THEME,
  isThemeChoice,
  servedTheme,
  type ThemeChoice,
} from "../theme/preference.ts";
import { Turns } from "./turns.ts";

interface MachineSettings {
  readonly theme: ThemeChoice;
  readonly singleKeys: boolean;
  /** `agents.hidden_models`: each an instance's key and a model's ID (hiddenModel). */
  readonly hiddenModels: readonly string[];
  /** `agents.ask_usage`: whether the Agent Monitor asks the agent apps' services for plan usage. */
  readonly askUsage: boolean;
}

export interface MachineControl extends MachineSettings {
  /** The person's home here, as the feed said it: none before it did, or on a phone. */
  readonly home: string | undefined;
  /** Resolves once the service kept it; rejects when it did not, and the page shows the old one. */
  setTheme(choice: ThemeChoice): Promise<void>;
  setSingleKeys(on: boolean): Promise<void>;
  setAskUsage(on: boolean): Promise<void>;
  /** `change` gets the list as it is at the call, so a change never undoes one made just before. */
  changeHiddenModels(change: (list: readonly string[]) => readonly string[]): Promise<void>;
  /** The feed's `machine` message. */
  receive(preferences: readonly MachinePreference[], home?: string): void;
  /** The calls that name no space: Open's terminal. None on a page without a sign-in. */
  readonly api: Api | undefined;
}

const DEFAULTS: MachineSettings = {
  theme: DEFAULT_THEME,
  singleKeys: true,
  hiddenModels: [],
  askUsage: true,
};

export const MachineContext = createContext<MachineControl>({
  ...DEFAULTS,
  home: undefined,
  setTheme: () => Promise.resolve(),
  setSingleKeys: () => Promise.resolve(),
  setAskUsage: () => Promise.resolve(),
  changeHiddenModels: () => Promise.resolve(),
  receive: () => undefined,
  api: undefined,
});

export const useMachine = (): MachineControl => useContext(MachineContext);

/** A folder as shown, the home as `~`, written out from the root with `home`: what a copy holds. */
export function fullPath(shown: string, home: string | undefined): string {
  if (home === undefined || !/^~(?:[/\\]|$)/u.test(shown)) return shown;
  return home + shown.slice(1);
}

/** Each setting's key in machine.toml's `[preferences]`. */
const KEYS = {
  theme: "ui.theme",
  singleKeys: "ui.single_keys",
  hiddenModels: "agents.hidden_models",
  askUsage: "agents.ask_usage",
} as const satisfies Record<keyof MachineSettings, string>;
type Key = (typeof KEYS)[keyof MachineSettings];
type Kept = Awaited<ReturnType<Api["setMachinePreference"]>>;

/** What a `machine` message says, each value checked by its shape. */
function settingsOf(
  preferences: readonly MachinePreference[],
  before: MachineSettings,
): MachineSettings {
  const value = (field: keyof MachineSettings): unknown =>
    preferences.find((p) => p.key === KEYS[field])?.value;
  const theme = value("theme");
  const keys = value("singleKeys");
  const hidden = value("hiddenModels");
  const ask = value("askUsage");
  return {
    theme: isThemeChoice(theme) ? theme : before.theme,
    singleKeys: typeof keys === "boolean" ? keys : before.singleKeys,
    hiddenModels:
      Array.isArray(hidden) && hidden.every((item) => typeof item === "string")
        ? hidden
        : before.hiddenModels,
    askUsage: typeof ask === "boolean" ? ask : before.askUsage,
  };
}

export function useMachineControl(api: Api | undefined): MachineControl {
  const [shown, setShown] = useState<MachineSettings>(() => ({
    ...DEFAULTS,
    theme: servedTheme(document.documentElement),
  }));
  /** What the service holds, as its last message said. */
  const held = useRef<MachineSettings | undefined>(undefined);
  /** Changes on their way, per key: until they settle, the feed's older word does not show. */
  const pending = useRef(new Map<Key, number>());
  /** Each key's changes, sent one at a time. */
  const turns = useRef(new Map<Key, Turns<Kept>>());

  const [home, setHome] = useState<string | undefined>(undefined);
  const shownRef = useRef(shown);
  shownRef.current = shown;

  useEffect(() => {
    applyTheme(document.documentElement, shown.theme);
  }, [shown.theme]);

  const settle = useCallback(() => {
    const now = held.current;
    if (now === undefined) return;
    const waiting = (field: keyof MachineSettings) => (pending.current.get(KEYS[field]) ?? 0) > 0;
    setShown((before) => ({
      theme: waiting("theme") ? before.theme : now.theme,
      singleKeys: waiting("singleKeys") ? before.singleKeys : now.singleKeys,
      hiddenModels: waiting("hiddenModels") ? before.hiddenModels : now.hiddenModels,
      askUsage: waiting("askUsage") ? before.askUsage : now.askUsage,
    }));
  }, []);

  const write = useCallback(
    async <F extends keyof MachineSettings>(field: F, value: MachineSettings[F]) => {
      if (api === undefined) throw new Error("No sign-in");
      const key: Key = KEYS[field];
      const before = shownRef.current[field];
      pending.current.set(key, (pending.current.get(key) ?? 0) + 1);
      shownRef.current = { ...shownRef.current, [field]: value };
      setShown((s) => ({ ...s, [field]: value }));
      let keyTurns = turns.current.get(key);
      if (keyTurns === undefined) {
        keyTurns = new Turns();
        turns.current.set(key, keyTurns);
      }
      const turn = keyTurns.take(() => api.setMachinePreference(key, value));
      try {
        const kept = await turn.answer;
        // The answer is the service's word too: the feed's message for it may come after it, or,
        // with the feed down, only at the next connection.
        const now = held.current;
        if (kept !== undefined && now !== undefined) held.current = settingsOf([kept], now);
      } catch (error) {
        // Refused before the service ever said what it holds: back to what was shown, unless a
        // newer choice is on its way.
        if (held.current === undefined && turn.newest()) {
          setShown((s) => ({ ...s, [field]: before }));
        }
        throw error;
      } finally {
        pending.current.set(key, (pending.current.get(key) ?? 1) - 1);
        settle();
      }
    },
    [api, settle],
  );

  const setTheme = useCallback((theme: ThemeChoice) => write("theme", theme), [write]);
  const setSingleKeys = useCallback((on: boolean) => write("singleKeys", on), [write]);
  const setAskUsage = useCallback((on: boolean) => write("askUsage", on), [write]);
  const changeHiddenModels = useCallback(
    (change: (list: readonly string[]) => readonly string[]) =>
      write("hiddenModels", change(shownRef.current.hiddenModels)),
    [write],
  );

  const receive = useCallback(
    (preferences: readonly MachinePreference[], said?: string) => {
      held.current = settingsOf(preferences, held.current ?? DEFAULTS);
      if (said !== undefined) setHome(said);
      settle();
    },
    [settle],
  );

  return useMemo(
    () => ({
      ...shown,
      home,
      setTheme,
      setSingleKeys,
      setAskUsage,
      changeHiddenModels,
      receive,
      api,
    }),
    [shown, home, setTheme, setSingleKeys, setAskUsage, changeHiddenModels, receive, api],
  );
}
