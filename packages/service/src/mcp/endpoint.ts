// The MCP endpoint: one SDK server per mcp mode connection, from one factory, the era
// picked by the connection's opening exchange (the SDK's stdio entry over our transport). A tool
// call goes to the request path (`opCall`) with the connection's principal and space, and its
// result or error comes back as one compact text within its budget (render.ts).
//
// Task content never leaves through a side door: a tool's arguments and results reach only the
// request path and the tool's own result. Events carry a connection number, a tool name from the
// generated list and fixed words.
import { READ_FILE, type JsonObject } from "@ttasks/bridge/protocol";
import { AppError } from "@ttasks/contracts";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import type { McpChannel } from "../local/index.ts";
import type { Bridges } from "../binding/bridges.ts";
import { invalid, refusalFor, type CliSurface } from "../ops/errors.ts";
import {
  opCall,
  spaceWord,
  type Binding,
  type Caller,
  type OpCallParams,
  type OpsHost,
} from "../ops/index.ts";
import { bridgePrincipal, clientOf, instanceOf, spaceOf } from "./principal.ts";
import { renderError, renderResult, showsWhole } from "./render.ts";
import { createServer, type ToolCall, type ToolResult } from "./server.ts";
import { toolEntry, TOOLS } from "./tools.ts";
import { ChannelTransport, type TransportLimits, type TransportReason } from "./transport.ts";

/** The tool names an event may name: the generated list's. */
export const TOOL_NAMES: readonly string[] = TOOLS.map((tool) => tool.name);

/** Why the endpoint ended a connection itself. */
export const CLOSE_REASONS = ["slow_reader", "held_too_much"] as const;
/** Why it answered a request itself, or dropped a line. */
export const REFUSE_REASONS = [
  "in_flight",
  "duplicate_id",
  "unsupported_version",
  "missing_version",
  "not_a_message",
  "init_ignored",
] as const;

/** Content-free events of the endpoint, for the hub's log (`mcp.*` in log.ts). */
export type McpEvent =
  | {
      readonly ev: "mcp.closed";
      readonly conn: number;
      readonly reason: (typeof CLOSE_REASONS)[number];
    }
  | {
      readonly ev: "mcp.refused";
      readonly conn: number;
      readonly reason: (typeof REFUSE_REASONS)[number];
    }
  | { readonly ev: "mcp.init_replayed"; readonly conn: number }
  | { readonly ev: "mcp.tool_failed"; readonly conn: number; readonly tool: string };

/** A transport's report as the event the log takes. */
function eventOf(conn: number, reason: TransportReason): McpEvent {
  switch (reason) {
    case "slow_reader":
    case "held_too_much":
      return { ev: "mcp.closed", conn, reason };
    case "init_replayed":
      return { ev: "mcp.init_replayed", conn };
    default:
      return { ev: "mcp.refused", conn, reason };
  }
}

export interface McpEndpointOptions {
  readonly ops: OpsHost;
  /** Each connection's binding from its bind. Without it, each is none, in its entry's space. */
  readonly bridges?: Bridges;
  readonly log?: (event: McpEvent) => void;
  /**
   * A tool call went through the request path from this instance and app (the entry's `--instance`
   * and `--app`), in the bridge's working folder (the bind context's `cwd`): `ttasks doctor --live`
   * asks for it (hub/agent-homes.ts `setup/seen`). Only a call the service carried out counts.
   */
  readonly seen?: (
    instance: string | undefined,
    app: string | undefined,
    folder: string | undefined,
  ) => void;
  /** Tests only. */
  readonly limits?: Partial<TransportLimits>;
}

const text = (value: string, isError: boolean): ToolResult =>
  isError
    ? { content: [{ type: "text", text: value }], isError: true }
    : { content: [{ type: "text", text: value }] };

/** The failure no error body describes: a bug. Nothing of it reaches the agent or the log. */
const INTERNAL = new AppError({
  code: "internal",
  message: "Something went wrong in the service.",
  hint: "Retry once. If it fails again, ask the user to run ttasks doctor.",
});

/**
 * Who a bridge connection's calls come from: who it is by its bind, in the one space that bind
 * settled. No environment: TTASKS_SPACE is a hint for diagnostics, never a space.
 */
export function bridgeCaller(context: JsonObject, machine: string, binding: Binding): Caller {
  const cwd = context["cwd"];
  return {
    class: "bridge",
    env: {},
    principal: bridgePrincipal(context, machine),
    client: clientOf(context),
    // The agent home whose grant rows decide the spaces this connection may use when it is none.
    home: instanceOf(context),
    binding,
    ...(typeof cwd === "string" ? { folder: cwd } : {}),
  };
}

/** The tool calls of one connection: the request path, as `bridgeCaller`. No tool names a space. */
export function toolCaller(options: {
  readonly ops: OpsHost;
  readonly context: JsonObject;
  readonly conn: number;
  readonly log?: (event: McpEvent) => void;
  readonly seen?: McpEndpointOptions["seen"];
  readonly binding: Binding;
  /** Asks the bridge, as for a chunk of a file the agent attaches (ChannelTransport.ask). */
  readonly ask?: ChannelTransport["ask"];
}): ToolCall {
  const base: Caller = {
    ...bridgeCaller(options.context, options.ops.machine.id, options.binding),
    shows: showsWhole,
  };
  const { client, folder } = base;
  const { ask } = options;
  return async (tool, args, request) => {
    const entry = toolEntry(tool);
    if (entry === undefined) return text(renderError(INTERNAL.toBody()), true);
    // The bridge reads a file only for the tool call that offered it, while that call waits.
    const caller: Caller =
      ask === undefined || request === undefined
        ? base
        : {
            ...base,
            readFile: (path, at) => ask(READ_FILE, { path, at, call: request.id }, request.signal),
          };
    try {
      const result = await opCall(options.ops, caller, { op: entry.name, input: args });
      options.seen?.(client?.instance, client?.app, folder);
      return text(renderResult(entry.name, result), false);
    } catch (error) {
      if (error instanceof AppError) return text(renderError(error.toBody()), true);
      options.log?.({ ev: "mcp.tool_failed", conn: options.conn, tool });
      return text(renderError(INTERNAL.toBody()), true);
    }
  };
}

/**
 * `op/call` with `text` (a command line without --json): the answer as the text its command
 * prints, made by the tools' renderer for the command line, and every refusal with its text in
 * `data.text`. `result: false` asks for the refusals' text only, for a command that prints its
 * result itself. A page is sized against the text shown, so its cursor reads on after the last
 * row the command printed.
 */
export async function textCall(
  ops: OpsHost,
  caller: Caller,
  params: OpCallParams & { readonly text: unknown },
): Promise<unknown> {
  const asked = params.text as { platform?: unknown; result?: unknown } | null;
  if (typeof asked?.platform !== "string" || typeof asked.result !== "boolean") {
    throw invalid("text", "Expected platform and result");
  }
  const surface: CliSurface = {
    face: "cli",
    platform: asked.platform as NodeJS.Platform,
    // The commands it prints name the space as the command did, by its ID where a shell would
    // need its name quoted.
    space: typeof params.space === "string" ? spaceWord(ops.spaces(), params.space) : undefined,
    named: typeof params.space === "string" ? params.space : undefined,
    person: caller.class === "cli-interactive",
    ...(typeof params.input === "object" && params.input !== null
      ? { input: params.input as Record<string, unknown> }
      : {}),
  };
  const op = String(params.op);
  try {
    if (!asked.result) return await opCall(ops, { ...caller, surface }, params);
    const result = await opCall(
      ops,
      { ...caller, surface, shows: (entry, shown) => showsWhole(entry, shown, surface) },
      params,
    );
    return { text: renderResult(op, result, surface) };
  } catch (error) {
    if (!(error instanceof AppError)) throw error;
    const body = refusalFor(error.toBody(), surface);
    throw new AppError({ ...body, data: { ...body.data, text: renderError(body) } });
  }
}

/** The local endpoint's `mcp` hook: serves each mcp mode connection it is given. */
export function mcpEndpoint(options: McpEndpointOptions): (channel: McpChannel) => void {
  return (channel) => {
    const { id: conn, context } = channel.connection;
    const log = options.log;
    const bridges = options.bridges;
    // The binding its bind frame decided: fixed from here until the connection ends.
    const binding = bridges?.attach(channel.connection) ?? {
      kind: "none",
      space: spaceOf(context),
      named: spaceOf(context) !== undefined,
    };
    const transport = new ChannelTransport(channel, {
      init: context["mcp_init"],
      ...(options.limits === undefined ? {} : { limits: options.limits }),
      report: (reason) => log?.(eventOf(conn, reason)),
      ...(bridges === undefined
        ? {}
        : {
            ended: () => {
              bridges.closed(channel.connection);
            },
          }),
    });
    const call = toolCaller({
      ops: options.ops,
      context,
      conn,
      ...(log === undefined ? {} : { log }),
      ...(options.seen === undefined ? {} : { seen: options.seen }),
      binding,
      ask: (method, params, signal) => transport.ask(method, params, signal),
    });
    // serveStdio starts the transport before it returns, so the channel's line handler is set
    // before this hook returns, as the local server asks.
    serveStdio(() => createServer(call, (id) => transport.working(id)), {
      transport,
      onerror: () => {
        // The SDK's own reports name what a client sent; nothing of it is logged.
      },
    });
  };
}
