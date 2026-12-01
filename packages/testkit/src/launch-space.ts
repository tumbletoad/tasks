// A space for the launch tests: a fixture space, its writer with a clock the test moves, and tasks
// made through the write path. Launch code never imports storage, so its tests reach a space
// through this module, in the calling thread or through a storage worker as the service does.
// Fixture text only.
import { join } from "node:path";
import {
  createSpace,
  DEFAULT_DRIVER,
  openSpace,
  StorageWorker,
  TreeSpaceWriter,
  type Credential,
  type Id,
  type MachineInfo,
  type SpaceWriterHandle,
  type WriteResult,
} from "@ttasks/storage";
import { checkedDriver } from "./mira.ts";

/** The machine of the launch fixture space: its authority. */
export const LAUNCH_MACHINE: MachineInfo = {
  id: "m_3q7k9d2xw8f4r6t1c5v0b2n8a7",
  name: "mira-desktop",
  os: "linux",
};

/** The writer as launch tests use it: one in this thread or the worker's handle. */
type Writer = Pick<TreeSpaceWriter, "submit"> | Pick<SpaceWriterHandle, "submit">;

interface Fixture<W> {
  folder: string;
  spaceId: Id<"sp">;
  machine: Id<"m">;
  /** The space's owner, writing from the UI: who clicks Open (`created_by = user`). */
  credential: Credential;
  /** The writer now open. `restart` replaces it. */
  writer: W;
  /** A new task, through the write path. */
  task(): Promise<Id<"t">>;
}

export interface LaunchSpace extends Fixture<TreeSpaceWriter> {
  /** The writer's clock. */
  now(): number;
  advance(ms: number): void;
  /** Closes the writer, as a crash or a stop would, and opens a new one on the same space. */
  restart(): TreeSpaceWriter;
  close(): void;
}

export interface WorkerLaunchSpace extends Fixture<SpaceWriterHandle> {
  restart(): Promise<SpaceWriterHandle>;
  close(): Promise<void>;
}

/** A fixture space on disk, without a writer: another process may open it (openLaunchSpaceAt). */
export interface LaunchSpaceFolder {
  folder: string;
  spaceId: Id<"sp">;
  credential: Credential;
}

/** Creates a fixture space under `parent` and opens no writer. */
export async function createLaunchSpace(parent: string): Promise<LaunchSpaceFolder> {
  const space = createSpace(await checkedDriver(), join(parent, "mira"), {
    name: "Mira",
    ownerLabel: "Mira Okafor",
    machineId: LAUNCH_MACHINE.id,
  });
  return {
    folder: space.folder,
    spaceId: space.space.spaceId,
    credential: {
      scope_id: "ui:launch-fixture",
      principal_id: space.actors.human,
      actor_kind: "human",
      machine_id: LAUNCH_MACHINE.id,
      origin: "ui",
    },
  };
}

/** Tasks for a fixture, made through whichever writer is open. */
function makers(
  { spaceId, credential }: LaunchSpaceFolder,
  writer: () => Writer,
): Pick<Fixture<unknown>, "task"> {
  let counter = 0;
  const submit = async (command: string, input: Record<string, unknown>): Promise<WriteResult> => {
    counter += 1;
    const request = {
      space_id: spaceId,
      request_id: `launch-fixture-${String(counter).padStart(8, "0")}`,
      actor: credential,
      command,
      input,
    };
    const result = await writer().submit(request);
    if (result.status !== "applied") throw new Error(`The fixture write was ${result.status}`);
    return result;
  };
  const task = async (): Promise<Id<"t">> => {
    const drafts = [{ draft: { title: "Fix appointment time zones" }, sources: [] }];
    const result = await submit("tasks.draft", { groups: [], drafts, folders: [] });
    return result.results[0]?.id as Id<"t">;
  };
  return { task };
}

/**
 * A fixture space with its writer in this thread. The clock starts on 2026-11-13 and moves one
 * millisecond per read unless the test passes its own.
 */
export async function openLaunchSpace(
  parent: string,
  options: { now?: () => number } = {},
): Promise<LaunchSpace> {
  return openLaunchSpaceAt(await createLaunchSpace(parent), options);
}

/** A writer in this thread on a fixture space createLaunchSpace made, maybe in another process. */
export async function openLaunchSpaceAt(
  base: LaunchSpaceFolder,
  options: { now?: () => number } = {},
): Promise<LaunchSpace> {
  const checked = await checkedDriver();
  let time = Date.UTC(2026, 10, 13, 9, 0, 0);
  const now = options.now ?? (() => (time += 1));
  const open = (): TreeSpaceWriter => {
    const opened = openSpace(checked, base.folder, { role: "writer" });
    const writer = new TreeSpaceWriter(opened.conn, LAUNCH_MACHINE, now);
    writer.registerMachine();
    return writer;
  };
  const fixture: LaunchSpace = {
    ...base,
    machine: LAUNCH_MACHINE.id,
    writer: open(),
    ...makers(base, () => fixture.writer),
    now,
    advance: (ms) => {
      time += ms;
    },
    restart: () => {
      fixture.writer.close();
      fixture.writer = open();
      return fixture.writer;
    },
    close: () => {
      fixture.writer.close();
    },
  };
  return fixture;
}

/** A fixture space whose writer runs in a storage worker, as the service runs it. */
export async function openLaunchSpaceInWorker(parent: string): Promise<WorkerLaunchSpace> {
  const base = await createLaunchSpace(parent);
  const worker = await StorageWorker.start({ driver: DEFAULT_DRIVER });
  const open = (): Promise<SpaceWriterHandle> =>
    worker.openSpaceWriter(base.folder, { machine: LAUNCH_MACHINE });
  let handle: SpaceWriterHandle;
  try {
    handle = await open();
  } catch (error) {
    await worker.close();
    throw error;
  }
  const fixture: WorkerLaunchSpace = {
    ...base,
    machine: LAUNCH_MACHINE.id,
    writer: handle,
    ...makers(base, () => fixture.writer),
    restart: async () => {
      await fixture.writer.close();
      fixture.writer = await open();
      return fixture.writer;
    },
    close: async () => {
      try {
        await fixture.writer.close();
      } finally {
        await worker.close();
      }
    },
  };
  return fixture;
}
