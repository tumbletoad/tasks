// This build's identity, apart from the hub's lifecycle so the MCP endpoint and the offline file
// can name it without loading the service.
import { SOURCE_APP_VERSION } from "@ttasks/storage";

/** This build's version and build label: "source" until a release build stamps its own. */
export const BUILD = { version: SOURCE_APP_VERSION, build: "source" } as const;

/** Whether this service runs from source. */
export const fromSource = (build: string = BUILD.build): boolean => build === "source";
