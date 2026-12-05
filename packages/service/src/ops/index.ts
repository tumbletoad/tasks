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
export { dueDate, localTimeZone } from "./dates.ts";
export {
  readAgentSessions,
  readSpace,
  readT3Threads,
  type AgentSessionRow,
  type SpaceFacts,
  type T3ThreadRow,
} from "./read.ts";
export {
  BOUND_BY,
  UNBOUND_REASONS,
  type Binding,
  type BoundBy,
  type Decision,
  type Presented,
  type Session,
  type SessionHome,
  type SessionPort,
  type Standing,
  type UnboundReason,
} from "./binding.ts";
export { readOnly } from "./errors.ts";
export { spaceWord } from "./copies.ts";
export { grantRefused, MANUAL_INSTANCE, type HomeGate } from "./grant.ts";
