// The feed's messages as the page reads them: the store's (@ttasks/client/store), and those only
// the page takes: this machine's settings, its instances again, and the Agent Monitor's view.
import type { Instance } from "@ttasks/contracts/runs";
import { instancesOf, jsonOf, messageOf, type FeedMessage } from "@ttasks/client/store";
import { parseAgents, type AgentsView } from "./agents.ts";

/** A setting of this machine as the feed carries it: its key and value, or its default. */
export interface MachinePreference {
  readonly key: string;
  readonly value: unknown;
  /** `default`: nobody chose it. */
  readonly state: string;
}

/** This machine's settings of the page, after `hello` and again on each change. */
interface MachineMessage {
  readonly type: "machine";
  readonly preferences: readonly MachinePreference[];
  /** The person's home here: what a folder's `~` stands for. */
  readonly home?: string;
}

/** This machine's instances after a snapshot named them: a model list the service learned since. */
interface InstancesMessage {
  readonly type: "instances";
  readonly instances: readonly Instance[];
}

/** The Agent Monitor's view for an Agents page (store/agents.ts). */
interface AgentsMessage {
  readonly type: "agents";
  readonly view: AgentsView;
}

export type PageMessage = FeedMessage | MachineMessage | InstancesMessage | AgentsMessage;

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** A message from the feed, checked by its shape, or undefined when it is none the page takes. */
export function parsePageMessage(text: unknown): PageMessage | { type: "unreadable" } | undefined {
  const value = jsonOf(text);
  if (!isRecord(value)) return undefined;
  switch (value["type"]) {
    case "agents": {
      const view = parseAgents(value);
      return view === undefined ? undefined : { type: "agents", view };
    }
    case "instances":
      return { type: "instances", instances: instancesOf(value["instances"]) };
    case "machine": {
      const list = value["preferences"];
      if (!Array.isArray(list)) return undefined;
      const preferences = list.flatMap((item: unknown) =>
        isRecord(item) && typeof item["key"] === "string"
          ? [
              {
                key: item["key"],
                value: item["value"],
                state: typeof item["state"] === "string" ? item["state"] : "",
              },
            ]
          : [],
      );
      const home = value["home"];
      return { type: "machine", preferences, ...(typeof home === "string" ? { home } : {}) };
    }
    default:
      return messageOf(value);
  }
}
