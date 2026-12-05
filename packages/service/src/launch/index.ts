// Launching in the service: the launch machines of the open spaces, the shim's rpc
// methods and the shim host's checks, the terminal adapters and the agent's environment,
// and Open and Copy for a task (`launch.open`): the routes, the brief and the opener.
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
