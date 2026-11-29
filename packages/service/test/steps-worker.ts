// A storage worker for the service's tests that counts the work of its statements: the product's
// worker (worker/host.ts serve) on a driver whose statements add their SQLite steps to one total.
// Asked on the channel of steps.ts, it answers with the total and the files it holds open: the
// service starts a worker per space. Tests only.
import { BroadcastChannel, parentPort, workerData } from "node:worker_threads";
import type { Connection, SqliteDriver, Statement } from "../../storage/src/driver.ts";
import { loadDriver } from "../../storage/src/drivers.ts";
import { serve } from "../../storage/src/worker/host.ts";
import type { WorkerConfig } from "../../storage/src/worker/protocol.ts";
import { STEPS, STEPS_QUESTION, type Counted } from "./steps.ts";

if (parentPort === null) throw new Error("This module runs only as a worker thread");
const config = workerData as WorkerConfig;

let total = 0;
const open = new Set<Connection>();
const paths = new WeakMap<Connection, string>();
const channel = new BroadcastChannel(STEPS);
channel.unref();
// Every worker hears the others' answers too: it answers only the question, or they would loop.
channel.onmessage = (event) => {
  if ((event as { readonly data: unknown }).data !== STEPS_QUESTION) return;
  const files = [...open].map((conn) => paths.get(conn));
  channel.postMessage({ total, files } satisfies Counted);
};

function counted<T>(statement: Statement, run: () => T): T {
  const before = statement.steps();
  try {
    return run();
  } finally {
    total += statement.steps() - before;
  }
}

function countedStatement(statement: Statement): Statement {
  return {
    run: (params) => counted(statement, () => statement.run(params)),
    get: (params) => counted(statement, () => statement.get(params)),
    all: (params) => counted(statement, () => statement.all(params)),
    *iterate(params) {
      const rows = counted(statement, () => statement.iterate(params));
      try {
        for (;;) {
          const next = counted(statement, () => rows.next());
          if (next.done === true) return;
          yield next.value;
        }
      } finally {
        rows.return?.();
      }
    },
    steps: () => statement.steps(),
  } as Statement;
}

/** The connection the driver opened, behind each counted one: backup() takes the real one. */
const real = new WeakMap<Connection, Connection>();

function countedDriver(driver: SqliteDriver): SqliteDriver {
  return {
    name: driver.name,
    open(path, opts) {
      const conn = driver.open(path, opts);
      const wrapped = new Proxy(conn, {
        get(target, key) {
          if (key === "prepare") return (sql: string) => countedStatement(target.prepare(sql));
          if (key === "close") {
            return () => {
              open.delete(wrapped);
              target.close();
            };
          }
          const value = Reflect.get(target, key, target) as unknown;
          return typeof value === "function" ? (value as () => unknown).bind(target) : value;
        },
      });
      real.set(wrapped, conn);
      paths.set(wrapped, path);
      open.add(wrapped);
      return wrapped;
    },
    backup: (src, destPath, opts) => driver.backup(real.get(src) ?? src, destPath, opts),
  };
}

serve(parentPort, async () => countedDriver(await loadDriver(config.driver)));
