// The two messages between the page and the window's main process: the page asks for a new sign-in
// (after a reload, a sign-out or the service's port moved), and the window hands the page a route
// a second start asked for.
export const SIGN_IN = "ttasks:sign-in";
export const OPEN = "ttasks:open";
