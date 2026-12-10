// The request path for operations, independent of the transport: the local
// endpoint registers it as `op/call` and `op/list`; MCP and HTTP call the
// same functions with their own caller.
export {
  defaultOf,
  opCall,
  opList,
  personSpace,
  type OpCallParams,
  type OpsHost,
  type ServedSpace,
  type UsableSpace,
} from "./handlers.ts";
export { principalOf, isUserClass, type Caller, type Principal } from "./caller.ts";
export { readAgentSessions, readT3Launch, readT3Threads, type T3ThreadRow } from "./read.ts";
export {
  type Binding,
  type BoundBy,
  type Decision,
  type Presented,
  type Session,
  type SessionHome,
  type ThreadLaunch,
  type SessionPort,
  type Standing,
  type UnboundReason,
} from "./binding.ts";
export { readOnly } from "./errors.ts";
export { spaceWord } from "./copies.ts";
export { grantRefused, MANUAL_INSTANCE, type HomeGate } from "./grant.ts";
