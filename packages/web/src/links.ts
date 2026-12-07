/**
 * The schemes a link in a task may open: the page makes a link only of these, and TTasks's window
 * hands only these to the person's default app (a browser, or the mail app for `mailto:`).
 */
export const LINK_SCHEMES: readonly string[] = ["https:", "http:", "mailto:"];
