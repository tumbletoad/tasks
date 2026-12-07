// The service's side of `ttasks-local/1`: the server, connection classes and the grants
// table. The wire format, proofs and the client are `@ttasks/bridge/protocol`.
export {
  BIND_REFUSALS,
  HANDSHAKE_FAILURES,
  HANDSHAKE_STAGES,
  serve,
  type ConnectionInfo,
  type LocalEvent,
  type LocalServer,
  type McpChannel,
  type RpcContext,
  type RpcHandler,
  type RpcHandlers,
  type ServeOptions,
  type ServerLimits,
  type ServerTimer,
  type TimerKind,
} from "./server.ts";
export {
  CONNECTION_CLASSES,
  RPC_METHODS,
  classify,
  mayCall,
  refusalOf,
  type ConnectionClass,
  type RpcMethod,
} from "./classes.ts";
export {
  GRANT_KINDS,
  MemoryGrants,
  UI_IDLE_MS,
  UI_MAX_MS,
  coversSpace,
  isLive,
  newGrantId,
  type Grant,
  type GrantKind,
  type GrantStore,
  type NewGrant,
} from "./grants.ts";
