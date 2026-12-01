// What the phone makes of the computer's first answer to its `open`, over a stand-in socket: the
// other version of the link, a close without a word, and no answer at all. Against the real
// service in the service's tests (client-link.test.ts).
import { describe, expect, test } from "vitest";
import { LINK_PROTOCOL } from "@ttasks/contracts/link";
import { openLink, type Connect, type LinkSocket, type Saved } from "./open.ts";

const SAVED: Saved = {
  addrs: ["192.0.2.1:4000", "192.0.2.2:4000"],
  pin: "A".repeat(43),
  space: { id: "sp_1", name: "Mira" },
};

/** A computer that answers each `open` as `answer` says: a message, a close, or a failure. */
function computer(answer: "close" | "network" | Record<string, unknown>): Connect {
  return (_url, _pin, events) => {
    const socket: LinkSocket = {
      events,
      send: () => {
        queueMicrotask(() => {
          if (answer === "close") socket.events.close(1006);
          else if (typeof answer === "object") socket.events.message(JSON.stringify(answer));
        });
      },
      close: () => undefined,
    };
    queueMicrotask(() => {
      if (answer === "network") {
        socket.events.error("network");
        socket.events.close(1006);
      } else socket.events.open();
    });
    return socket;
  };
}

describe("[S5.phone.version] the phone says which side to update when the link's versions differ", () => {
  test("a computer on an older version of the link: update TTasks on the computer", async () => {
    const opened = await openLink(computer({ type: "update", protocol: LINK_PROTOCOL - 1 }), SAVED)
      .done;
    expect(opened).toEqual({ kind: "offline", why: "update-computer" });
  });

  test("a computer on a newer version: update TTasks on this phone", async () => {
    const opened = await openLink(computer({ type: "update", protocol: LINK_PROTOCOL + 1 }), SAVED)
      .done;
    expect(opened).toEqual({ kind: "offline", why: "update-phone" });
  });

  test("a computer that read the open and closed without a word refused it; no answer at all is away", async () => {
    expect(await openLink(computer("close"), SAVED).done).toEqual({
      kind: "offline",
      why: "refused",
    });
    expect(await openLink(computer("network"), SAVED).done).toEqual({
      kind: "offline",
      why: "away",
    });
  });
});
