// The page: nothing of its own. What it is made of, how it looks and what it runs are views, kept in the
// store and drawn as they are told (`a-view`); the drafts of them are listed to be tried and approved
// (`a-draft`); and a refusal is said, until a view written here says it its own way.
import "lightsail/doc";
import "lightsail/a-view";
import "lightsail/a-draft";
// a link made for an agent is lightsail's row, as it is in lists
import "lightsail/a-link";

addEventListener("no", (e) => (document.getElementById("no")!.textContent = (e as CustomEvent).detail));
