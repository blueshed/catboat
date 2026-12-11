// The router: a route is `#/` and a document's name, and it opens that document in the page's place for it. The
// document says which elements draw it (each thing is the element named by its kind), so there is no table of
// routes. A page with a list and a place beside it opens a thing's own document beside its list: an order beside
// the orders, each live. A page's own script imports it (`lightsail/route`); a view's script has it in reach
// (`lightsail.route`).

/** A thing's own document opens beside its list: an order's beside the orders. Each names its list, and the kind
 * its row is drawn as there. */
export type Beside = Record<string, { list: string; row: string }>;

/** Mark the way to where the page is (`aria-current`) in its `nav`: the link to this very document, or to the list
 * a document of its kind is in (`data-to`, the first words of the names it stands for). */
export function mark() {
  const doc = document.body.dataset.doc ?? location.hash.slice(2);
  const route = document.body.dataset.route ?? "";
  for (const a of document.querySelectorAll<HTMLAnchorElement>("nav a")) {
    const here = a.getAttribute("href") === `#/${doc}` || (a.dataset.to ?? "").split(" ").includes(route);
    if (here) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  }
}

/** Open the route's document, the page's own (`home`) where the address names none. A list opens in `list`; a
 * thing's own document in `here`, and its list beside it in `list`, its row marked (`--open-row`, on its
 * `open` part). A page with no `list` opens every document in `here`. Where a page has `a.back`, it is the way
 * back to the list a thing was opened from (on a phone, where the two don't fit side by side). The page is told
 * which document is open (`body[data-doc]`) and its route (`body[data-route]`: the first word of its name), for
 * what goes with it, and `opened(doc)`. */
export function route(
  places: { here: HTMLElement; list?: HTMLElement },
  home: string,
  beside: Beside = {},
  opened: (doc: string) => void = () => {},
) {
  const { here, list } = places;
  const back = document.querySelector<HTMLAnchorElement>("a.back");
  // the open thing's row, marked in its list: an attribute on it would go at its next drawing, so a rule
  const marked = document.head.appendChild(document.createElement("style"));
  const name = (el: HTMLElement, doc: string | null | undefined) =>
    doc ? el.setAttribute("doc", doc) : el.removeAttribute("doc");
  const go = () => {
    const doc =
      location.hash.startsWith("#/") && location.hash.length > 2 ? decodeURIComponent(location.hash.slice(2)) : home;
    const [first, key] = doc.split("/") as [string, string | undefined];
    const its = key ? beside[first] : undefined;
    const was = list?.getAttribute("doc");
    if (list) {
      name(list, key ? its?.list : doc);
      name(here, key ? doc : null);
    } else name(here, doc);
    marked.textContent = its
      ? `#${list!.id} ${its.row}[key=${JSON.stringify(key)}]::part(open) { background: var(--open-row); }`
      : "";
    if (back && its) {
      back.href = `#/${its.list}`;
      back.textContent = document.querySelector(`nav a[href="#/${its.list}"]`)?.textContent ?? its.list;
    } else back?.removeAttribute("href");
    document.body.dataset.doc = doc;
    document.body.dataset.route = first;
    mark();
    opened(doc);
    // a place opened is read from its top; at a desk, a list stays where it was while one of its things opens
    if (!list || list.getAttribute("doc") !== was || matchMedia("(max-width: 42rem)").matches) scrollTo(0, 0);
  };
  addEventListener("hashchange", go);
  go();
}
