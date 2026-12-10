// The limits of what a person writes, alone so a page reads them without the schemas.
/**
 * The user's limits: what the user may send through the UI, the CLI and the RPC methods. Schemas
 * count characters (code points). Where the store gives a size in KiB, the schema allows that many
 * characters (64 KiB is 65,536), and the writer checks the size of the stored text.
 * Fields the store does not limit take the agent's limit for both audiences.
 */
export const USER_LIMITS = {
  title: 300,
  brief: 400,
  description: 65_536,
  note: 65_536,
  log: 16_384,
  outcome: 4_096,
  sourceTitle: 300,
  url: 2_048,
  blockedOn: 80,
} as const;

/**
 * The most one attached file may hold: the one limit a person meets when attaching. An export's
 * archive holds a file to the same limit.
 */
export const ATTACHMENT_MAX_BYTES = 25 * 1024 * 1024;

/** The most files one call attaches or names: a bound on a request, which a person does not meet. */
export const FILES_PER_CALL = 100;

/** The most references one call names: a bound on a request, which a person does not meet. */
export const REFS_PER_CALL = 100;

/** The longest name a file is shown by, in characters. */
export const FILE_NAME_CHARS = 255;
