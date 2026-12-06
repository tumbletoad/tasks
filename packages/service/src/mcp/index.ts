// The MCP endpoint of the service: one SDK server per bridge connection,
// both protocol eras, the generated tool list, the server instructions, compact text results
// within their budgets, and the offline file built from the same endpoint.
export { bridgeCaller, mcpEndpoint, textCall, toolCaller } from "./endpoint.ts";
export { INSTRUCTIONS } from "./instructions.ts";
export { bridgePrincipal, clientOf } from "./principal.ts";
export { renderError, renderResult } from "./render.ts";
export { TOOLS, toolOf } from "./tools.ts";
