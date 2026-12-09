// The page inside a frame trying a change (`lightsail/a-draft`): a frame of no origin of its own, with nothing
// of the page that holds it but what it is told. Its socket is that page: what it says is passed on, marked as
// the change's, and what is said to it is passed back. So it is drawn from a copy of the store with the change
// made, and its documents and their elements are lightsail's as anywhere.
import "./relay.ts";
import "./lightsail-doc.ts";
import "./a-view.ts";
import "./the-members.ts";

addEventListener("no", (e) => (document.getElementById("no")!.textContent = (e as CustomEvent).detail));
