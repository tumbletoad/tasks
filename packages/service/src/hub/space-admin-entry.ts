// The space admin worker's entry (space-admin.ts): one job, off the main thread. Storage's
// functions as the space verbs use them: createSpace, provenBackup of kind `manual`,
// exportBundle, and restoreBackup into a new folder, which leaves a read-only copy until a person
// claims it.
import { dirname } from "node:path";
import { parentPort, workerData } from "node:worker_threads";
import {
  CheckedDriver,
  createSpace,
  DEFAULT_DRIVER,
  exportBundle,
  loadDriver,
  provenBackup,
  rescueSpace,
  restoreBackup,
  restoreLatest,
  StorageError,
} from "@ttasks/storage";
import { makeDir } from "./files.ts";
import {
  historyView,
  missingNames,
  type AdminJob,
  type AdminReply,
  type AdminResult,
} from "./space-admin.ts";

const reply = (message: AdminReply): void => {
  parentPort?.postMessage(message);
};

async function run(job: AdminJob): Promise<AdminResult> {
  const checked = await CheckedDriver.check(await loadDriver(DEFAULT_DRIVER));
  switch (job.kind) {
    case "create": {
      // The folder for spaces, such as ~/.ttasks/spaces, on the first create: user-only, like the
      // spaces in it, whatever the umask. One that is already there keeps its mode.
      makeDir(dirname(job.folder), 0o700);
      const created = createSpace(checked, job.folder, {
        name: job.name,
        ...(job.refPrefix === undefined ? {} : { refPrefix: job.refPrefix }),
        takenPrefixes: job.takenPrefixes,
        machineId: job.machineId,
        ownerLabel: job.ownerLabel,
      });
      return { kind: "create", spaceId: created.space.spaceId, refPrefix: created.space.refPrefix };
    }
    case "backup": {
      // Proven by a trial restore, so a person who makes one after a failed daily backup knows it
      // restores.
      const record = await provenBackup(checked, job.folder, {
        kind: "manual",
        backupDir: job.backupDir,
        ...(job.rebuild === undefined ? {} : { rebuild: job.rebuild }),
      });
      const { sidecar } = record;
      return {
        kind: "backup",
        backup: {
          name: record.name,
          kind: sidecar.kind,
          created_at: new Date(sidecar.created_at).toISOString(),
          epoch: sidecar.epoch,
          seq: sidecar.seq,
          size: sidecar.size,
          compressed_size: sidecar.compressed_size,
        },
        ...(record.searchIndexRemade === true ? { searchIndexDamaged: true as const } : {}),
        ...(record.rebuilt === true ? { rebuilt: true as const } : {}),
        ...(record.short === undefined ? {} : { short: record.short }),
        ...missingNames(record.lostFiles ?? []),
      };
    }
    case "export": {
      const record = await exportBundle(checked, job.folder, {
        mode: job.mode,
        withJsonl: job.withJsonl,
        secretFolders: job.secretFolders,
      });
      const { manifest } = record;
      return {
        kind: "export",
        export: {
          name: record.name,
          file: record.file,
          mode: manifest.mode,
          epoch: manifest.epoch,
          seq: manifest.seq,
          size: record.size,
          sha256: record.sha256,
          secrets: record.secrets,
          ...missingNames(record.missing),
        },
      };
    }
    case "restore": {
      // A backup's `.db.gz` or an export bundle's `.zip`: either restores as a read-only copy.
      const restored = await restoreBackup(
        checked,
        job.backupFile,
        job.target,
        job.spaceId === undefined ? {} : { spaceId: job.spaceId },
      );
      return {
        kind: "restore",
        spaceId: restored.space.spaceId,
        ...missingNames(restored.missing),
      };
    }
    case "restore-latest": {
      const latest = await restoreLatest(
        checked,
        job.backupDir,
        job.spaceId,
        job.target,
        job.incarnation === undefined ? {} : { incarnation: job.incarnation },
      );
      return {
        kind: "restore",
        spaceId: latest.restored.space.spaceId,
        backup: latest.backup,
        history: { ...historyView(latest.history), this_copy: latest.own },
        others: latest.others.map(historyView),
        ...missingNames(latest.restored.missing),
      };
    }
    case "rescue": {
      const rescued = rescueSpace(checked, job.folder, {
        served: job.served,
        ...(job.spaceId === undefined ? {} : { spaceId: job.spaceId }),
      });
      return {
        kind: "rescue",
        file: rescued.file,
        tables: rescued.tables,
        rows: rescued.rows,
        failed: rescued.failed,
        identity: rescued.identity,
        ...(rescued.files === undefined ? {} : { files: rescued.files }),
        ...missingNames(rescued.missing),
      };
    }
  }
}

try {
  reply({ ok: true, result: await run(workerData as AdminJob) });
} catch (error) {
  // Only the code crosses, and the name of a backup the build could not bring forward: the message
  // can name a path.
  const code = (error as { code?: unknown } | null)?.code;
  const backup = error instanceof StorageError ? error.backup : undefined;
  const limit = error instanceof StorageError ? error.limit : undefined;
  const causeCode = error instanceof StorageError ? error.causeCode : undefined;
  reply({
    ok: false,
    ...(typeof code === "string" ? { code } : {}),
    ...(backup === undefined ? {} : { backup }),
    ...(limit === undefined ? {} : { limit }),
    ...(causeCode === undefined ? {} : { causeCode }),
  });
}
