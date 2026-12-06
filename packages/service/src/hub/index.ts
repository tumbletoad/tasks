// The service hub: `ttasks serve`, its folders and install ID, its locks,
// service.json, exit codes, refusals, log and crash files. The local protocol is `./local`
// and plugs in at endpoint.ts, whose handler table is where rpc methods are registered.
export { Logger } from "./log.ts";
export { startService, type RunningService } from "./service.ts";
export { runServe } from "./serve.ts";
