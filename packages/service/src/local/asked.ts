// The service's own requests to a client on one connection, as for the bytes of a file the client
// attaches (READ_FILE), waiting for their answers. One that gets none fails by itself: when the
// call it serves is cancelled, when the connection closes, or after READ_FILE_WAIT_MS.
import { READ_FILE_WAIT_MS } from "@ttasks/bridge/protocol";

interface Waiting {
  resolve(value: unknown): void;
  reject(error: Error): void;
}

export class AskedRequests {
  readonly #prefix: string;
  readonly #waiting = new Map<string, Waiting>();
  #count = 0;

  /** IDs are `<prefix>1` and on, which the client's own IDs never are. */
  constructor(prefix: string) {
    this.#prefix = prefix;
  }

  /** Sends a request under a new ID with `send`, and resolves with its result. */
  ask(send: (id: string) => void, signal?: AbortSignal): Promise<unknown> {
    if (signal?.aborted === true) return Promise.reject(new Error("The call was cancelled"));
    const id = `${this.#prefix}${String((this.#count += 1))}`;
    return new Promise((resolve, reject) => {
      const done = () => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", cancelled);
        this.#waiting.delete(id);
      };
      const cancelled = () => {
        done();
        reject(new Error("The call was cancelled"));
      };
      const timer = setTimeout(() => {
        done();
        reject(new Error("The client did not answer in time"));
      }, READ_FILE_WAIT_MS);
      signal?.addEventListener("abort", cancelled, { once: true });
      this.#waiting.set(id, {
        resolve: (value) => {
          done();
          resolve(value);
        },
        reject: (error) => {
          done();
          reject(error);
        },
      });
      send(id);
    });
  }

  /**
   * Settles the request `id` answers, with its result or, without one, as failed. False when no
   * request of these waits under that ID.
   */
  answered(id: unknown, result: { readonly value: unknown } | undefined): boolean {
    const waiting = typeof id === "string" ? this.#waiting.get(id) : undefined;
    if (waiting === undefined) return false;
    if (result === undefined) waiting.reject(new Error("The client could not answer"));
    else waiting.resolve(result.value);
    return true;
  }

  /** The connection closed: every request still waiting fails. */
  close(): void {
    for (const waiting of [...this.#waiting.values()]) {
      waiting.reject(new Error("The connection closed"));
    }
  }
}
