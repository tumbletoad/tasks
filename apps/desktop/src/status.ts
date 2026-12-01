// The window's one page of its own: "Starting" while the sign-in runs, or why the page cannot be
// shown, with Try again. The words arrive in the query as text and are shown as text.
import { PRODUCT_NAME } from "@ttasks/brand";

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
  const again = document.getElementById("again");
  if (again !== null) {
    again.hidden = false;
    again.addEventListener("click", () => {
      (globalThis as { ttasksDesktop?: { signIn(): void } }).ttasksDesktop?.signIn();
    });
  }
}
