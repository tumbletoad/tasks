// `ttasks serve`: the script entry of the service. It takes no arguments. The CLI
// routes its `serve` verb to runServe() from `@ttasks/service/hub`, and the build bundles
// that route; until then `node packages/service/src/hub/main.ts` is the service.
// safe-exit comes first: the service ends through `process.exit`.
import "@ttasks/bridge/safe-exit";
import { runServe } from "./serve.ts";

process.exit(await runServe());
