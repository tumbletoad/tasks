// The maintenance worker's entry: one space's backup upkeep, off the main thread, which holds no
// SQLite connection. The job comes in workerData, and one report or a code goes back:
// leftovers, the daily backup when it is due, retention.
import { parentPort, workerData } from "node:worker_threads";
import {
  applyRetention,
  backupHistories,
  backupSpace,
  CheckedDriver,
  compareInHistory,
  dailyBackupDue,
  DEFAULT_DRIVER,
  listBackups,
  loadDriver,
  lostNames,
  planRetention,
  removeBackupLeftovers,
} from "@ttasks/storage";
import type { MaintenanceJob, MaintenanceReply, MaintenanceReport } from "./maintenance.ts";

const reply = (message: MaintenanceReply): void => {
  parentPort?.postMessage(message);
};

async function upkeep(job: MaintenanceJob): Promise<MaintenanceReport> {
  const checked = await CheckedDriver.check(await loadDriver(DEFAULT_DRIVER));
  const dir = job.backupDir;
  const clock = { now: job.now, utcOffsetMinutes: job.utcOffsetMinutes };
  let listing = listBackups(dir);
  // A backups folder that is not there may be on a drive that is not connected: no backup goes to
  // a new folder in its place, where nobody looks for it.
  if (!listing.present) {
    return { leftovers: 0, backup: "away", removed: 0, unverified: 0 };
  }
  // Only in a backups folder this service alone writes: see maintenance.ts.
  const leftovers = job.cleanup ? removeBackupLeftovers(listing, { now: job.now }).length : 0;
  if (leftovers > 0) listing = listBackups(dir);
  // Only this copy's history counts: another copy's daily in a shared folder is not this one's.
  const due = dailyBackupDue(listing, clock, {
    atStart: job.atStart,
    spaceId: job.spaceId,
    incarnation: job.incarnation,
  });
  let searchIndexDamaged = false;
  if (due) {
    // Dated by the clock that found it due, so whether the next one is due, and which day it
    // keeps, are decided on one clock.
    const taken = await backupSpace(checked, job.folder, {
      kind: "daily",
      backupDir: dir,
      now: () => job.now,
    });
    searchIndexDamaged = taken.searchIndexRemade === true;
    listing = listBackups(dir);
  }
  // Retention verifies the newest backups in full, so it runs at the start and after a backup only.
  // Each history is kept on its own; the report is of this copy's.
  const retention =
    due || job.atStart
      ? await applyRetention(
          checked,
          listing,
          planRetention(listing, clock, { spaceId: job.spaceId }),
          { history: job.incarnation },
        )
      : undefined;
  const own = backupHistories(listing, job.spaceId).find((h) => h.incarnation === job.incarnation);
  const named = (name: string | undefined) =>
    name === undefined ? undefined : own?.backups.find((b) => b.name === name);
  const verified = named(retention?.verified);
  const verifiedAt = verified?.sidecar?.created_at;
  // Backups of this copy's history newer than the one that restores, or than the one whose trial
  // could not run, whose files are no longer whole (data missing or of another size): retention
  // passes them over, and they do not restore either. A `.db.gz` whose sidecar is missing or does
  // not read names no history, so it counts for no copy: `space backups` lists it as it is.
  const newestKnown = verified ?? named(retention?.unchecked?.name);
  const broken =
    retention === undefined
      ? 0
      : (own?.backups ?? []).filter(
          (b) =>
            b.state !== "ok" &&
            (newestKnown === undefined || compareInHistory(b, newestKnown) < 0) &&
            b.createdAt <= clock.now,
        ).length;
  const unchecked = retention?.unchecked;
  // What the newest backup recorded the space had lost, by its rows' names: known again after a
  // restart, before the next backup.
  const lostFiles = lostNames(checked, job.folder, own?.backups[0]?.sidecar?.lost_files ?? []);
  return {
    leftovers,
    backup: due ? "taken" : "not_due",
    removed: retention?.removed.length ?? 0,
    unverified: (retention?.unverified.length ?? 0) + broken,
    ...(searchIndexDamaged ? { searchIndexDamaged: true as const } : {}),
    ...(lostFiles.length === 0 ? {} : { lostFiles }),
    ...(retention === undefined ? {} : { checked: true as const }),
    ...(verifiedAt === undefined ? {} : { verifiedAt }),
    ...(unchecked === undefined
      ? {}
      : { unchecked: unchecked.code === undefined ? {} : { code: unchecked.code } }),
  };
}

try {
  reply({ ok: true, report: await upkeep(workerData as MaintenanceJob) });
} catch (error) {
  // Only the code crosses: the message can name a path.
  const code = (error as { code?: unknown } | null)?.code;
  const causeCode = (error as { causeCode?: unknown } | null)?.causeCode;
  reply({
    ok: false,
    ...(typeof code === "string" ? { code } : {}),
    ...(typeof causeCode === "string" ? { causeCode } : {}),
  });
}
