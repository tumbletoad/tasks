// `ttasks mcp`, the bridge: a thin forwarder between an agent app's stdio and the
// service's mcp mode. Node built-ins and its own package only, so it starts fast and stays small.
export { hostFacts, installFolders } from "./discovery.ts";
export {
  BRIDGE_BUILD,
  HOME_VAR,
  INSTALL_NAME,
  KEY_FILE,
  PACKAGE_VAR,
  PRODUCT_NAME,
  SERVICE_FILE,
  USER_HOME_VAR,
} from "./names.ts";
export { offlineReply, parseOffline } from "./offline.ts";
export { runMcp } from "./run.ts";
