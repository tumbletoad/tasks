// The launch tile: which state it shows for the effective instance, and what a click
// on it does. Pure, so every state is a unit test.
import type { Busy, Run } from "../api.ts";
import {
  DEFAULT_RUN_PERMISSION,
  RUN_OPTIONS,
  RUN_PERMISSIONS,
  type Instance,
  type LastUsed,
  type RoutineChoice,
  type RunOption,
  type RunOptions,
  type RunModel,
  type RunPermission,
} from "@ttasks/contracts/runs";
import { hiddenModel } from "@ttasks/contracts/preferences";
import type { MessageId } from "../i18n/intl.tsx";
import type { TaskRow } from "@ttasks/client/store";

/**
 * What busies each agent app with one task on this machine, by instance key, as the service says
 * (`Busy`): an Open on its way, or a session that runs. An app it does not name is ready.
 */
export type BusyOf = Readonly<Record<string, Busy["state"]>>;

/**
 * The tile's states that follow the service: an Open on its way, a session that runs, or ready to
 * open. A session that ended, or a launch of another machine, blocks nothing.
 */
export type BusyTileState = "ready" | Busy["state"];

/** Every state the tile slot shows. */
export type TileState =
  | BusyTileState
  /** The place does not resolve, or the instance is not set up on this machine. */
  | "unavailable"
  /** The effective instance has no launch route here: the slot copies the brief. */
  | "copy_only"
  /** The place is on another machine: nothing happens in v1. */
  | "elsewhere"
  /** The area is set to "no agents": an empty slot of the same width. */
  | "none";

/**
 * The service's list by task. A task whose apps are busy as before keeps its object, so its row
 * does not render again.
 */
export function busyByTask(
  list: readonly Busy[],
  before: ReadonlyMap<string, BusyOf>,
): ReadonlyMap<string, BusyOf> {
  const byTask = new Map<string, Record<string, Busy["state"]>>();
  for (const { task, instance, state } of list) {
    const of = byTask.get(task) ?? {};
    of[instance] = state;
    byTask.set(task, of);
  }
  const same = (a: BusyOf, b: BusyOf): boolean =>
    Object.keys(a).length === Object.keys(b).length &&
    Object.entries(a).every(([instance, state]) => b[instance] === state);
  return new Map(
    [...byTask].map(([task, of]) => {
      const was = before.get(task);
      return [task, was !== undefined && same(was, of) ? was : of];
    }),
  );
}

/** The tile's state for its instance on this task. */
export const tileState = (busy: BusyOf | undefined, instance: string): BusyTileState =>
  busy?.[instance] ?? "ready";

export type TileAction = "open" | "expand" | "copy" | "none";

/**
 * What a click on the tile does: Ready opens. Running expands the task, where its thread
 * shows the session and the strip opens another: a second session is a choice, never a slip.
 * Unavailable expands to where "Choose folder" or Copy is; Copy only copies the brief; Opening,
 * Elsewhere and None do nothing.
 */
export function tileClick(state: TileState): TileAction {
  switch (state) {
    case "ready":
      return "open";
    case "running":
    case "unavailable":
      return "expand";
    case "copy_only":
      return "copy";
    case "opening":
    case "elsewhere":
    case "none":
      return "none";
  }
}

/**
 * Why the tile cannot open here, when the place or the area says so. The page learns these from
 * place resolution and the area's agent setting; until those reach it, a row has none.
 */
export type LaunchBlock =
  | { readonly kind: "unavailable"; readonly reason: string }
  | { readonly kind: "elsewhere"; readonly machine: string }
  | { readonly kind: "none" };

/** The tile as the row shows it. */
export interface LaunchModel {
  readonly state: TileState;
  /** The effective instance; none for Copy only and None. */
  readonly instance?: Instance;
  /** Why it is unavailable, or where it opens. */
  readonly reason?: string;
  readonly machine?: string;
}

/** Why an Open was refused on its folder: nothing was started, and the person can say where. */
export interface FolderRefusal {
  readonly reason: string;
  /** The folder as the space stores it, the home as `~`; absent for the space's work folder. */
  readonly folder?: string;
  /** A marker's refusal: whose folder the launch used, the task's own or its project's. */
  readonly of?: "task" | "project";
  /** A marker's refusal: whose the folder's marker says it is instead, in the service's words. */
  readonly owners?: readonly string[];
  /** A marker's refusal: opens the task in this folder anyway, which marks it. */
  readonly anyway?: () => void;
  /** The person asked to choose another folder: the expanded task's chooser opens. */
  readonly choose?: true;
}

/**
 * The service's refusal of an Open whose agent app is registered for another space, with that
 * space's name when the service serves it; undefined for any other answer.
 */
export function homeRefusal(error: unknown): { readonly works?: string } | undefined {
  if (!(error instanceof Error)) return undefined;
  const data = (error as Error & { data?: unknown }).data;
  if (typeof data !== "object" || data === null) return undefined;
  const { field, reason, space } = data as Record<string, unknown>;
  if (field !== "instance" || reason !== "other_space") return undefined;
  return typeof space === "string" ? { works: space } : {};
}

/**
 * The service's refusal of an Open whose instance cannot open here: it is set up for other spaces,
 * or no terminal can open it, or none with the account set for it. Undefined for any other answer.
 */
export function instanceRefusal(
  error: unknown,
): "not_for_space" | "no_terminal" | "own_home" | undefined {
  if (!(error instanceof Error)) return undefined;
  const data = (error as Error & { data?: unknown }).data;
  if (typeof data !== "object" || data === null) return undefined;
  const { field, reason } = data as Record<string, unknown>;
  if (field !== "instance") return undefined;
  return reason === "not_for_space" || reason === "no_terminal" || reason === "own_home"
    ? reason
    : undefined;
}

/** Why a Continue opened nothing, from the service's refusal; undefined for another. */
export function continueRefusal(error: unknown): string | undefined {
  if (!(error instanceof Error)) return undefined;
  const data = (error as Error & { data?: unknown }).data;
  if (typeof data !== "object" || data === null) return undefined;
  const { field, reason } = data as Record<string, unknown>;
  return field === "run" && typeof reason === "string" ? reason : undefined;
}

/** Why T3 Code cannot open the task now, from the service's refusal; undefined for another. */
export function t3Refusal(error: unknown): string | undefined {
  if (!(error instanceof Error)) return undefined;
  const data = (error as Error & { data?: unknown }).data;
  if (typeof data !== "object" || data === null) return undefined;
  const { field, reason, t3 } = data as Record<string, unknown>;
  if (field !== "instance" || reason !== "t3") return undefined;
  return typeof t3 === "string" ? t3 : "no_answer";
}

/** The reasons a folder's marker gives: the person may open the task there anyway. */
export const MARKER_REASONS: ReadonlySet<string> = new Set(["marker_missing", "marker_other"]);

/** The service's refusal of a launch on its folder (`data.field` "task"), read by its shape. */
export function folderRefusal(error: unknown): FolderRefusal | undefined {
  if (!(error instanceof Error)) return undefined;
  const data = (error as Error & { data?: unknown }).data;
  if (typeof data !== "object" || data === null) return undefined;
  const { field, reason, folder, of, owners } = data as Record<string, unknown>;
  if (field === "instance" && reason === "other_machine") return { reason };
  if (field !== "task" || typeof reason !== "string") return undefined;
  return {
    reason,
    ...(typeof folder === "string" ? { folder } : {}),
    ...(of === "task" || of === "project" ? { of } : {}),
    ...(Array.isArray(owners)
      ? { owners: owners.filter((o): o is string => typeof o === "string") }
      : {}),
  };
}

/**
 * The words of a marker's refusal, as message values: which owner's folder it is, and why it may
 * be another folder (`missing`, `other` with the owners named, or `unread`).
 */
export function markerWords(refused: FolderRefusal): {
  of: string;
  why: string;
  owners: string;
  folder: string;
} {
  const owners = refused.owners ?? [];
  return {
    of: refused.of ?? "task",
    why: refused.reason === "marker_missing" ? "missing" : owners.length > 0 ? "other" : "unread",
    owners: owners.join(", "),
    folder: refused.folder ?? "",
  };
}

/** The instances Open opens here, in the space's order: one without a route only runs. */
export const openers = (instances: readonly Instance[]): Instance[] =>
  instances.filter((i) => i.route !== undefined);

/**
 * The instance Open (`open`) or Run (`run`) uses for a task, a project or the space without a
 * choice, of those in `list` that can: the one the task last used for it, else the one the space
 * last used for it here, else the first in Settings' order. Both come from the launches and runs the service took, so a pick it
 * refused never becomes the default, and a launch from another tab counts as one from this one.
 */
export const agentFor = (
  list: readonly Instance[],
  kind: "open" | "run",
  task: { readonly last?: LastUsed },
  space: LastUsed,
): Instance | undefined => {
  const found = (last: LastUsed | undefined): Instance | undefined =>
    list.find((i) => i.key === last?.[kind]);
  return found(task.last) ?? found(space) ?? list[0];
};

/**
 * What a Run starts: an instance, the model and effort level it names, if any, the options it
 * switches and its access. The access is always named, the default as the service stores it, so
 * the same Run is the same text before and after the service recorded it (`runAsked`).
 */
export interface RunChoice {
  readonly instance: Instance;
  readonly model?: string | undefined;
  readonly effort?: string | undefined;
  readonly options?: RunOptions | undefined;
  readonly permission: RunPermission;
}

/**
 * The options of `options` that `model` of `instance` offers: those its entry in the list names.
 * The app's default model, and one the list does not know, offer none: a run never asks for an
 * option the menu does not show.
 */
function optionsFor(
  instance: Instance,
  model: string | undefined,
  options: RunOptions | undefined,
): { options?: RunOptions } {
  const offered = offeredModel(instance, model)?.options ?? {};
  const kept = Object.fromEntries(
    Object.entries(options ?? {}).filter(([key]) => Object.hasOwn(offered, key)),
  );
  return Object.keys(kept).length === 0 ? {} : { options: kept };
}

/**
 * What of `last` `instance` still offers. A model its known list no longer has goes, with its
 * effort and options, and the run takes the app's default; while the list is not known, the model
 * stays.
 */
function stillOffered(
  instance: Instance,
  last: LastUsed | undefined,
): Omit<RunChoice, "instance" | "permission"> {
  const { model, effort, options } = last ?? {};
  if (model === undefined) {
    return { ...(effort === undefined ? {} : { effort }), ...optionsFor(instance, model, options) };
  }
  if (instance.models === undefined) {
    return {
      model,
      ...(effort === undefined ? {} : { effort }),
      ...optionsFor(instance, model, options),
    };
  }
  const offered = instance.models.find((m) => m.id === model);
  if (offered === undefined) return {};
  return {
    model,
    ...(effort !== undefined && offered.efforts?.includes(effort) ? { effort } : {}),
    ...optionsFor(instance, model, options),
  };
}

/**
 * The choice a pick of another instance or model makes from `choice`: it keeps the access, the
 * effort level where the new model lists it, and the options the new model offers.
 */
export function picked(choice: RunChoice, instance: Instance, model?: string): RunChoice {
  const { effort } = choice;
  const kept = effort !== undefined && offeredModel(instance, model)?.efforts?.includes(effort);
  return {
    instance,
    ...(model === undefined ? {} : { model }),
    ...(kept === true ? { effort } : {}),
    ...optionsFor(instance, model, choice.options),
    permission: choice.permission,
  };
}

/** `model` as `instance`'s list has it, with its efforts and options; none while it is not listed. */
export const offeredModel = (
  instance: Instance,
  model: string | undefined,
): RunModel | undefined =>
  model === undefined ? undefined : instance.models?.find((m) => m.id === model);

/**
 * The models of `instance` a picker or a Run menu offers: all but those switched off in Settings
 * (`hidden`, the machine's `agents.hidden_models`), and `chosen` whatever it is, so a choice made
 * before it was switched off still shows and runs. Every place that offers a model offers these.
 */
export const offeredModels = (
  instance: Instance,
  hidden: readonly string[],
  chosen: string | undefined,
): readonly RunModel[] =>
  (instance.models ?? []).filter(
    (m) => m.id === chosen || !hidden.includes(hiddenModel(instance.key, m.id)),
  );

/** The account part of an instance's name ("work" of "Codex · work"); none when it is the app's only one. */
export const accountOf = ({ app, label }: Instance): string | undefined =>
  label.startsWith(`${app} · `) ? label.slice(app.length + 3) : undefined;

/**
 * What Run starts without a choice, of the instances in `list`: the instance with the model and
 * effort the task's last run named, else the space's last run here, else the first instance on
 * the app's default (`agentFor`). A model switched off in Settings (`hidden`) passes only from the
 * task's own run: from the space's, the run takes the app's default. The access is the task's
 * last run's, whichever instance it ran on, else the space's last run's, else the default: a run
 * never has more than the person last chose.
 */
export function runFor(
  list: readonly Instance[],
  task: { readonly last?: LastUsed },
  space: LastUsed,
  hidden: readonly string[],
): RunChoice | undefined {
  const instance = agentFor(list, "run", task, space);
  if (instance === undefined) return undefined;
  const from = [task.last, space].find((last) => last?.run === instance.key);
  const switchedOff =
    from === space &&
    from.model !== undefined &&
    hidden.includes(hiddenModel(instance.key, from.model));
  return {
    instance,
    ...stillOffered(instance, switchedOff ? undefined : from),
    permission: task.last?.permission ?? space.permission ?? DEFAULT_RUN_PERMISSION,
  };
}

/**
 * What Run starts on a task: the choice the person made on its chip that no run took yet (`kept`),
 * else `runFor`'s. When the kept agent is gone, `runFor` names the agent and the kept access stays:
 * only the person changes the access they chose.
 */
export function chosenRun(
  list: readonly Instance[],
  kept: LastUsed | undefined,
  task: { readonly last?: LastUsed },
  space: LastUsed,
  hidden: readonly string[],
): RunChoice | undefined {
  const instance = list.find((one) => one.key === kept?.run);
  const permission = kept?.permission;
  if (instance !== undefined) {
    return {
      instance,
      ...stillOffered(instance, kept),
      permission:
        permission ?? runFor(list, task, space, hidden)?.permission ?? DEFAULT_RUN_PERMISSION,
    };
  }
  const choice = runFor(list, task, space, hidden);
  return choice === undefined || permission === undefined ? choice : { ...choice, permission };
}

/**
 * What a run of an agent's routine starts with, as its picker shows it: `instance` with the
 * routine's choice, less a model the instance no longer lists, which its runs leave for the app's
 * default (`goneModel`).
 */
export const routineRunChoice = (instance: Instance, choice: RoutineChoice = {}): RunChoice => ({
  instance,
  ...stillOffered(instance, choice),
  permission: choice.permission ?? DEFAULT_RUN_PERMISSION,
});

/** The model a routine chose that `instance`'s known list no longer has; none while it has it. */
export const goneModel = (instance: Instance, choice: RoutineChoice = {}): string | undefined =>
  choice.model !== undefined &&
  instance.models !== undefined &&
  !instance.models.some((m) => m.id === choice.model)
    ? choice.model
    : undefined;

/** A pick of the picker as a routine keeps it: what is the app's own and full access is left out. */
export const keptChoice = ({ model, effort, options, permission }: RunChoice): RoutineChoice => ({
  ...(model === undefined ? {} : { model }),
  ...(effort === undefined ? {} : { effort }),
  ...(options === undefined || Object.keys(options).length === 0 ? {} : { options }),
  ...(permission === DEFAULT_RUN_PERMISSION ? {} : { permission }),
});

/** The narrower of two accesses. */
const narrower = (a: RunPermission, b: RunPermission): RunPermission =>
  RUN_PERMISSIONS.indexOf(a) > RUN_PERMISSIONS.indexOf(b) ? a : b;

/**
 * What answers a run's question: a run as the one that asked, with its model, effort and options,
 * and the narrower of its access and the access the task's chip now names (`now`): an answer never
 * runs with more access than the question did, or than the person chose since.
 */
export const replyChoice = (
  instance: Instance,
  { model, effort, options, permission }: Pick<Run, "model" | "effort" | "options" | "permission">,
  now: RunPermission = permission,
): RunChoice => ({ instance, model, effort, options, permission: narrower(permission, now) });

/** The last choice after the service took a run of `choice`: its Open stays. */
export const afterRun = (
  { open }: LastUsed,
  { instance, model, effort, options, permission }: RunChoice,
): LastUsed => ({
  ...(open === undefined ? {} : { open }),
  run: instance.key,
  ...(model === undefined ? {} : { model }),
  ...(effort === undefined ? {} : { effort }),
  ...(options === undefined ? {} : { options }),
  permission,
});

/** Whether two last choices are the same, field by field. */
export const sameLast = (a: LastUsed, b: LastUsed): boolean =>
  a.open === b.open &&
  a.run === b.run &&
  a.model === b.model &&
  a.effort === b.effort &&
  a.permission === b.permission &&
  RUN_OPTIONS.every((option) => a.options?.[option] === b.options?.[option]);

/** Whether a change of the feed is a run that was queued: the space's last choice may follow it. */
export const startsRun = (change: { readonly type: string; readonly created: boolean }): boolean =>
  change.type === "run" && change.created;

/** What a person reads for each access level of a run: its name, and what it lets the run do. */
export const ACCESS_WORDS: Readonly<
  Record<RunPermission, { readonly name: MessageId; readonly tip: MessageId }>
> = {
  "full-access": { name: "run.access.full", tip: "run.access.fullTip" },
  "auto-edit": { name: "run.access.edits", tip: "run.access.editsTip" },
  "read-only": { name: "run.access.read", tip: "run.access.readTip" },
};

/**
 * The values the words of a run's access and options take for `instance`: its app, as a tip that
 * differs by app selects it (`claude`, `codex`).
 */
export const wordsFor = (instance: Instance | undefined): { readonly app: string } => ({
  app: instance?.target.replace(/-cli$/u, "") ?? "",
});

/** What a person reads for each option of a run: its name, and what it does. */
export const OPTION_WORDS: Readonly<
  Record<RunOption, { readonly name: MessageId; readonly tip: MessageId }>
> = {
  fast: { name: "run.option.fast", tip: "run.option.fastTip" },
  ultracode: { name: "run.option.ultracode", tip: "run.option.ultracodeTip" },
};

/** What the service is asked to run of a choice (`Api.startRun`'s agent). */
export const runAgent = ({ instance, model, effort, options, permission }: RunChoice) => ({
  instance: instance.key,
  model,
  effort,
  options,
  permission,
});

/** A choice and the person's words as one text: the same text again is the same Run. */
export const runAsked = (
  choice: RunChoice,
  text: string | undefined,
  uploads: readonly { readonly sha256: string }[] = [],
): string => JSON.stringify([runAgent(choice), text ?? "", uploads.map((file) => file.sha256)]);

/** The model of a choice as its instance names it: its name in the list, else as given. */
export const modelName = (instance: Instance | undefined, model: string): string =>
  instance?.models?.find((m) => m.id === model)?.name ?? model;

/**
 * Why an instance refused the last Open the page asked of it, by its key: the service's code, such
 * as T3 Code's `not_running`, until an Open in it goes through.
 */
export type Cannot = ReadonlyMap<string, string>;

/** The list in groups of one app each, in the order each app first comes, each in list order. */
export function byApp(list: readonly Instance[]): { app: string; instances: Instance[] }[] {
  const groups = new Map<string, Instance[]>();
  for (const instance of list)
    groups.set(instance.app, [...(groups.get(instance.app) ?? []), instance]);
  return [...groups].map(([app, instances]) => ({ app, instances }));
}

/**
 * The tile of a task: the instance its Open uses (`agentFor`), its state from what busies it here,
 * unless the place or the area blocks it.
 */
export function launchOf(
  task: TaskRow,
  instances: readonly Instance[],
  space: LastUsed,
  busy: BusyOf | undefined,
  block?: LaunchBlock,
): LaunchModel {
  if (block?.kind === "none") return { state: "none" };
  const instance = agentFor(openers(instances), "open", task, space);
  if (instance === undefined) return { state: "copy_only" };
  if (block?.kind === "unavailable")
    return { state: "unavailable", instance, reason: block.reason };
  if (block?.kind === "elsewhere") return { state: "elsewhere", instance, machine: block.machine };
  return { state: tileState(busy, instance.key), instance };
}
