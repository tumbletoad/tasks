// The UI's HTTP rules. The service's HTTP layer and the typed client share them.

/** Every entry with a UI face is `POST /api/v1/op/<name>`. */
const HTTP_OP_PREFIX = "/api/v1/op/";

export function routePath(name: string): string {
  return `${HTTP_OP_PREFIX}${name}`;
}
