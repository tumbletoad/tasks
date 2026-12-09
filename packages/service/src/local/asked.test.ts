import { READ_FILE_WAIT_MS } from "@ttasks/bridge/protocol";
import { afterEach, describe, expect, test, vi } from "vitest";
import { AskedRequests } from "./asked.ts";

afterEach(() => {
  vi.useRealTimers();
});

const failed = (made: Promise<unknown>): Promise<string> =>
  made.then(
    () => "answered",
    (error: unknown) => (error as Error).message,
  );

describe("[A1.5.attachments.asked] a request the service makes of a client ends by itself", () => {
  test("an answer settles it once; no answer fails it at the time limit, the call's cancellation or the close", async () => {
    vi.useFakeTimers();
    const asked = new AskedRequests("s");
    const sent: string[] = [];
    const send = (id: string) => {
      sent.push(id);
    };

    const answered = asked.ask(send);
    expect(asked.answered("s1", { value: { size: 0, data: "" } })).toBe(true);
    expect(asked.answered("s1", { value: {} })).toBe(false);
    await expect(answered).resolves.toEqual({ size: 0, data: "" });

    const silent = failed(asked.ask(send));
    vi.advanceTimersByTime(READ_FILE_WAIT_MS);
    expect(await silent).toBe("The client did not answer in time");
    expect(asked.answered("s2", { value: {} })).toBe(false);

    const call = new AbortController();
    const cancelled = failed(asked.ask(send, call.signal));
    call.abort();
    expect(await cancelled).toBe("The call was cancelled");

    const open = failed(asked.ask(send));
    asked.close();
    expect(await open).toBe("The connection closed");
    expect(sent).toEqual(["s1", "s2", "s3", "s4"]);
  });
});
