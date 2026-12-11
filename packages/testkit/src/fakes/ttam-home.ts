// The ID the fake TTAM Core gives a home added with --home, so a test can put an agent in it.
import { createHash } from "node:crypto";

export const ttamHomeId = (provider: string, path: string): string =>
  `${provider}-${createHash("sha256").update(path).digest("hex").slice(0, 16)}`;
