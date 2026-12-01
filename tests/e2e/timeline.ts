// The page's side of a test, for the report of one that failed: each request its pages made (the
// entry's name, never its input), when its answer came or that none did, what came over the feed
// (by message type), and how long the page's own timers stood still. A runner's page that stalls
// shows here as a gap. Test fixture only.
import type { BrowserContext, Page, Request } from "@playwright/test";

/** A heartbeat this much later than the one before means the page's timers stood still. */
const STALL_MS = 3_000;
const BEAT_MS = 1_000;

const iso = (at: number): string => new Date(at).toISOString();

/** The request's kind: `task.update` for `/api/v1/op/task.update`, else its path under the API. */
function kindOf(request: Request): string | undefined {
  const path = new URL(request.url()).pathname;
  if (!path.startsWith("/api/")) return undefined;
  return path.replace(/^\/api\/v1\/(op\/)?/u, "");
}

/** A feed message's type, when it is a plain word: the rest of the message is task data. */
function feedType(payload: string | Buffer): string {
  try {
    const type = (JSON.parse(String(payload)) as { type?: unknown }).type;
    return typeof type === "string" && /^[a-z_.-]{1,40}$/u.test(type) ? type : "message";
  } catch {
    return "message";
  }
}

export class PageTimeline {
  private readonly lines: { at: number; text: string }[] = [];
  private readonly open = new Map<Request, { n: number; kind: string; at: number }>();
  private readonly beats = new Map<Page, { n: number; last: number }>();
  private requests = 0;

  static async watch(context: BrowserContext): Promise<PageTimeline> {
    const timeline = new PageTimeline();
    await timeline.attach(context);
    return timeline;
  }

  private note(at: number, text: string): void {
    this.lines.push({ at, text });
  }

  private beatOf(page: Page): { n: number; last: number } {
    let beat = this.beats.get(page);
    if (beat === undefined) {
      beat = { n: this.beats.size + 1, last: 0 };
      this.beats.set(page, beat);
    }
    return beat;
  }

  private pageName(page: Page): string {
    return `page ${String(this.beatOf(page).n)}`;
  }

  /** The page that made the request: a service worker's has none. */
  private sender(request: Request): string {
    try {
      return this.pageName(request.frame().page());
    } catch {
      return "a worker";
    }
  }

  private async attach(context: BrowserContext): Promise<void> {
    await context.exposeBinding("__e2eBeat", ({ page }, at: number) => {
      const beat = this.beatOf(page);
      if (beat.last !== 0 && at - beat.last > STALL_MS) {
        this.note(
          beat.last,
          `${this.pageName(page)}: its timers stood still for ${String(at - beat.last)} ms, until ${iso(at)}`,
        );
      }
      beat.last = at;
    });
    // The real clock and timer, taken before the page's scripts run: a test that installs a fake
    // clock (page.clock) stops the page's timers, not these.
    await context.addInitScript((ms: number) => {
      if (window !== window.top) return;
      const now = Date.now.bind(Date);
      const send = (window as unknown as { __e2eBeat?: (at: number) => Promise<void> }).__e2eBeat;
      if (send === undefined) return;
      const beat = () => {
        send(now()).catch(() => undefined);
      };
      beat();
      window.setInterval(beat, ms);
    }, BEAT_MS);
    context.on("request", (request) => {
      const kind = kindOf(request);
      if (kind === undefined) return;
      this.requests += 1;
      const sent = { n: this.requests, kind, at: Date.now() };
      this.open.set(request, sent);
      this.note(sent.at, `#${String(sent.n)} ${kind} sent by ${this.sender(request)}`);
    });
    const answered = (request: Request, how: string) => {
      const sent = this.open.get(request);
      if (sent === undefined) return;
      this.open.delete(request);
      const at = Date.now();
      this.note(at, `#${String(sent.n)} ${sent.kind} ${how} after ${String(at - sent.at)} ms`);
    };
    // Its answer may no longer be readable: the test closed the page or its context meanwhile.
    context.on("requestfinished", (request) => {
      request.response().then(
        (response) => {
          answered(request, `answered ${String(response?.status() ?? "without a status")}`);
        },
        () => {
          answered(request, "answered, page closed");
        },
      );
    });
    context.on("requestfailed", (request) => {
      answered(request, `failed (${request.failure()?.errorText ?? "no reason"})`);
    });
    const watchFeed = (page: Page) => {
      page.on("websocket", (ws) => {
        const name = this.pageName(page);
        this.note(Date.now(), `${name}: feed opened`);
        ws.on("framereceived", ({ payload }) => {
          this.note(Date.now(), `${name}: feed ${feedType(payload)}`);
        });
        ws.on("close", () => {
          this.note(Date.now(), `${name}: feed closed`);
        });
      });
    };
    for (const page of context.pages()) watchFeed(page);
    context.on("page", watchFeed);
  }

  /**
   * Waits until every request the pages sent has its answer, at most `ms`: whether none is left
   * open. A write a test leaves on its way lands in the next test's world otherwise.
   */
  async settled(ms: number): Promise<boolean> {
    const end = Date.now() + ms;
    while (this.open.size > 0 && Date.now() < end) {
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    return this.open.size === 0;
  }

  /** The timeline as text, oldest first, with what is still open at `end`. */
  text(end = Date.now()): string {
    const lines = [...this.lines];
    for (const sent of this.open.values()) {
      lines.push({ at: end, text: `#${String(sent.n)} ${sent.kind}: no answer by the end` });
    }
    for (const [page, beat] of this.beats) {
      if (beat.last !== 0 && end - beat.last > STALL_MS && !page.isClosed()) {
        lines.push({
          at: beat.last,
          text: `page ${String(beat.n)}: its timers have not fired since, ${String(end - beat.last)} ms by the end`,
        });
      }
    }
    return lines
      .sort((a, b) => a.at - b.at)
      .map(({ at, text }) => `${iso(at)} ${text}`)
      .join("\n");
  }
}
