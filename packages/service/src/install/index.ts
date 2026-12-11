// The service install: `ttasks service install|uninstall|start|stop|status` and what they
// write: the systemd user unit, the HKCU Run value, the LaunchAgent and the launchd wrapper,
// named with the install ID. The CLI routes the `service` verb group to serviceEntry().
export {
  isServiceVerb,
  parseServiceArgs,
  processIO,
  SERVICE_VERBS,
  serviceEntry,
  type ServiceInstalled,
} from "./entries.ts";
export {
  autostartLine,
  autostartStatus,
  entryIsOurs,
  NO_UNIT_LINE,
  startService,
  stopService,
} from "./commands.ts";
export { defaultServiceContext, type ServiceContext } from "./context.ts";
export { ServiceCommandError } from "./errors.ts";
export { runKeys } from "./render.ts";
