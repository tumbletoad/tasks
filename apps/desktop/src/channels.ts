// The messages between the page and the window's main process: the page asks for a new sign-in
// (after a reload, a sign-out or the service's port moved), the window hands the page a route a
// second start asked for, the page sets the scale, and the window tells the page the scale its
// keys or Ctrl and the wheel set.
export const SIGN_IN = "ttasks:sign-in";
export const OPEN = "ttasks:open";
export const SCALE = "ttasks:scale";
export const SCALED = "ttasks:scaled";
