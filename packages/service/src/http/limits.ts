// Every bound of the listener in one place. Tests pass other ones.
import { REDEEM_PER_MINUTE } from "./auth.ts";

export interface HttpLimits {
  /** A request's headers within 10 s (Node's parser, and the `idle` timer before them). */
  readonly headersMs: number;
  /** A whole request, its body included, within 30 s. */
  readonly requestMs: number;
  /**
   * An idle keep-alive connection is closed after 60 s: after the browser's own idle time (Safari's
   * is 29 s), so the browser closes first and never sends a request on a connection the service
   * has just closed, which Safari does not send again.
   */
  readonly keepAliveMs: number;
  /** All request headers together, in bytes. */
  readonly maxHeaderBytes: number;
  /** A request body is 1 MiB at most. */
  readonly maxBodyBytes: number;
  /**
   * At most 64 connections that have not authenticated. Past it one that waits between requests
   * makes room; with none, a new one is closed at once.
   */
  readonly maxUnauthenticated: number;
  /** All connections at once, authenticated or not, WebSockets included. */
  readonly maxConnections: number;
  /** Connections one token holds at once (a browser keeps about six per origin, plus a feed per tab). */
  readonly maxPerToken: number;
  /** A WebSocket message from the browser. The feed's messages are small. */
  readonly maxWsMessageBytes: number;
  /** Output that may wait for one WebSocket peer. Past it the peer is not reading: closed. */
  readonly maxWsQueuedBytes: number;
  /** Output waiting for a WebSocket peer must move within this long, or the peer is closed. */
  readonly wsOutputStallMs: number;
  /** A WebSocket's ping and heartbeat. A peer that misses one ping is closed at the next. */
  readonly wsPingMs: number;
  /** How often a space with subscribers is checked for new commits. */
  readonly feedPollMs: number;
  /** Fragment codes and WebSocket tickets that may wait at once. */
  readonly maxCodes: number;
  readonly maxTickets: number;
  /** Codes redeemed for a token per minute, for the whole service. */
  readonly redeemPerMinute: number;
}

export const DEFAULT_HTTP_LIMITS: HttpLimits = {
  headersMs: 10_000,
  requestMs: 30_000,
  keepAliveMs: 60_000,
  maxHeaderBytes: 16 * 1024,
  maxBodyBytes: 1024 * 1024,
  maxUnauthenticated: 64,
  maxConnections: 256,
  maxPerToken: 32,
  maxWsMessageBytes: 64 * 1024,
  maxWsQueuedBytes: 16 * 1024 * 1024,
  wsOutputStallMs: 30_000,
  wsPingMs: 30_000,
  feedPollMs: 1_000,
  maxCodes: 16,
  maxTickets: 64,
  redeemPerMinute: REDEEM_PER_MINUTE,
};
