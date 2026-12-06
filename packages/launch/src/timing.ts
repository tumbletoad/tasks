// The launch machine's windows and deadlines, on this machine's clocks.
/** A Prepared intent is closed as `expired` after 10 minutes. */
export const PREPARED_TTL_MS = 10 * 60_000;

/**
 * A terminal launch's claim window: no claim within it means no agent started. It runs
 * from Dispatching, when the ticket first leaves the service.
 */
export const CLAIM_WINDOW_MS = 120_000;

/**
 * How far in this clock's future a click may be recorded and still be placed on the monotonic
 * clock: a wall clock that stepped back a little.
 */
export const CLICK_SLACK_MS = 5_000;

/**
 * How long the launch machine waits for one call to the execution store. A call still unanswered
 * then has an open outcome: the machine's call on that intent ends without it.
 */
export const STORE_DEADLINE_MS = 15_000;

/**
 * How long the launch machine waits for one external step: a dispatch, T3's repeat, a claim's
 * reply, an observation or the grant. A step still unanswered then is a timeout, which the machine
 * records as not knowing; its call on that intent then ends.
 */
export const STEP_DEADLINE_MS = 30_000;

/**
 * Whether two instants lie at least `limit` apart, in either direction: how a window is judged
 * from the wall clock alone, for a record this service has no monotonic mark of (machine.ts). A
 * wall clock that stepped back then ends a window instead of stretching it: the safe side,
 * because ending a window starts nothing, and no agent starts without a claim.
 */
export const apart = (now: number, since: number, limit: number): boolean =>
  Math.abs(now - since) >= limit;
