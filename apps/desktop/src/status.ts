// The window's one page of its own: "Starting" while the sign-in runs, or why the page cannot be
// shown, with Try again, or with the button that starts the window again when that is the way out
// (its words in `s`). The words arrive in the query as text and are shown as text.
import { PRODUCT_NAME } from "@ttasks/brand";

interface Bridge {
  signIn(): void;
  restart(): void;
}
const bridge = (globalThis as { ttasksDesktop?: Bridge }).ttasksDesktop;

const query = new URLSearchParams(location.search);
const show = (id: string, text: string) => {
  const element = document.getElementById(id);
  if (element !== null) element.textContent = text;
};
const message = query.get("m");
if (message === null) {
  show("message", `Starting ${PRODUCT_NAME}.`);
} else {
  show("message", message);
  show("hint", query.get("h") ?? "");
  const start = query.get("s");
  const again = document.getElementById("again");
  if (again !== null) {
    again.hidden = false;
    if (start !== null) again.textContent = start;
    again.addEventListener("click", () => {
      if (start === null) bridge?.signIn();
      else bridge?.restart();
    });
  }
}
