// Launching in the service (A4 3.6.3, 3.9): the launch machines of the open spaces, the shim's rpc
// methods and the shim host's checks, the terminal adapters and the agent's environment (M2.09),
// and Open and Copy for a task (`launch.open`): the routes, the brief and the opener (M2.10).
export {
  defaultShimCommand,
  LaunchService,
  type LaunchOptions,
  type RunFolderFound,
  type TerminalSeams,
  type TerminalStart,
  type TerminalView,
} from "./service.ts";
export { type OpenTaskRequest } from "./open.ts";
