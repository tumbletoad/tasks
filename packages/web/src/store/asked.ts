// What the space holds of the things texts name by a key (a file's ID, a reference such as M-14),
// asked of the service. An answer is kept for the tab; a question that failed is asked again when
// a text naming the key is drawn again. The questions of the texts drawn together go in one call,
// so a thread of notes asks once.
import { useEffect, useMemo, useSyncExternalStore } from "react";
import type { Api } from "../api.ts";

interface Facts<T> {
  /** What the space holds by key: null where it holds nothing. */
  readonly known: Map<string, T | null>;
  readonly asked: Set<string>;
  /** Keys whose last question failed: they read as held by nothing until an answer comes. */
  readonly missed: Set<string>;
  /** Keys the texts drawn just now name, asked together once they are all drawn. */
  readonly queued: Set<string>;
  readonly listeners: Set<() => void>;
  version: number;
}

const empty = <T>(): Facts<T> => ({
  known: new Map(),
  asked: new Set(),
  missed: new Set(),
  queued: new Set(),
  listeners: new Set(),
  version: 0,
});

/** What the texts drawn ask by their keys, and what the tab already learned without asking. */
export interface Asked<T> {
  (api: Api | undefined, keys: readonly string[]): ReadonlyMap<string, T | null>;
  /** The tab knows what the space holds by these keys: a text that names them asks nothing. */
  readonly learn: (api: Api, held: ReadonlyMap<string, T>) => void;
}

/**
 * A hook that gives, for the keys a text names, what the space holds by each: undefined while it is
 * asked, null for a key that names nothing. `question` answers for at most `perCall` keys. With
 * `changes`, what a key names can change (a routine becomes a task, a task is renamed): a text drawn
 * anew shows the kept answer at once and asks again.
 */
export function asked<T>(
  question: (api: Api, keys: readonly string[]) => Promise<ReadonlyMap<string, T>>,
  perCall: number,
  changes = false,
): Asked<T> {
  const tabs = new WeakMap<Api, Facts<T>>();
  /** Where there is no service to ask: a text drawn outside a space's session. */
  const none = empty<T>();

  const factsOf = (api: Api): Facts<T> => {
    let found = tabs.get(api);
    if (found === undefined) tabs.set(api, (found = empty()));
    return found;
  };

  const send = (api: Api, of: Facts<T>): void => {
    const fresh = [...of.queued];
    of.queued.clear();
    for (let at = 0; at < fresh.length; at += perCall) {
      const part = fresh.slice(at, at + perCall);
      const settle = (held: ReadonlyMap<string, T> | undefined) => {
        for (const key of part) {
          of.asked.delete(key);
          if (held === undefined) {
            of.missed.add(key);
          } else {
            of.missed.delete(key);
            of.known.set(key, held.get(key) ?? null);
          }
        }
        of.version += 1;
        for (const listener of [...of.listeners]) listener();
      };
      question(api, part).then(settle, () => {
        settle(undefined);
      });
    }
  };

  const ask = (api: Api, of: Facts<T>, keys: readonly string[]): void => {
    const sending = of.queued.size > 0;
    for (const key of keys) {
      if (of.asked.has(key) || (of.known.has(key) && !changes)) continue;
      of.asked.add(key);
      of.queued.add(key);
    }
    if (!sending && of.queued.size > 0) {
      queueMicrotask(() => {
        send(api, of);
      });
    }
  };

  const learn = (api: Api, held: ReadonlyMap<string, T>): void => {
    const of = factsOf(api);
    for (const [key, value] of held) {
      of.missed.delete(key);
      of.known.set(key, value);
    }
    of.version += 1;
    for (const listener of [...of.listeners]) listener();
  };

  const useAsked = (
    api: Api | undefined,
    keys: readonly string[],
  ): ReadonlyMap<string, T | null> => {
    const of = api === undefined ? none : factsOf(api);
    const key = keys.join(",");
    const version = useSyncExternalStore(
      (listener) => {
        of.listeners.add(listener);
        return () => {
          of.listeners.delete(listener);
        };
      },
      () => of.version,
      () => of.version,
    );
    useEffect(() => {
      if (api !== undefined && key !== "") ask(api, of, key.split(","));
    }, [api, of, key]);
    return useMemo(() => {
      const out = new Map<string, T | null>();
      for (const one of key === "" ? [] : key.split(",")) {
        const known = of.known.get(one);
        if (known !== undefined) out.set(one, known);
        else if (of.missed.has(one)) out.set(one, null);
      }
      return out;
      // `version` is when the tab learned more.
    }, [of, key, version]);
  };
  return Object.assign(useAsked, { learn });
}
