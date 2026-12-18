// The router: a route is `#/` and a doc's name, and it opens that doc in the page's place for it. The
// doc says which elements draw it (each thing is the element named by its kind), so there is no table of
// routes. A page with a list and a place beside it opens a thing's own doc beside its list: an order beside
// the orders, each live. A page's own script imports it (`catboat/route`); a view's script has it in reach
// (`catboat.route`).

/** A thing's own doc opens beside its list: an order's beside the orders. Each names its list, and the kind
 * its row is drawn as there. */
export type Beside = Record<string, { list: string; row: string }>;

/** Mark the way to where the page is (`aria-current`) in its `nav`: the link to this very doc, or to the list
 * a doc of its kind is in (`data-to`, the first words of the names it stands for). */
export function mark() {
  const doc = document.body.dataset.doc ?? location.hash.slice(2);
  const route = document.body.dataset.route ?? "";
  for (const a of document.querySelectorAll<HTMLAnchorElement>("nav a")) {
    const here = a.getAttribute("href") === `#/${doc}` || (a.dataset.to ?? "").split(" ").includes(route);
    if (here) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  }
}

export type RouteOptions = {
  places: { here: HTMLElement; list?: HTMLElement };
  home: string;
  beside?: Beside;
  opened?: (doc: string) => void;
};

/** Open the route's doc, the page's own (`home`) where the address names none. A list opens in `list`; a
 * thing's own doc in `here`, and its list beside it in `list`, its row marked (`--open-row`, on its
 * `open` part). A page with no `list` opens every doc in `here`. Where a page has `a.back`, it is the way
 * back to the list a thing was opened from (on a phone, where the two don't fit side by side). The page is told
 * which doc is open (`body[data-doc]`) and its route (`body[data-route]`: the first word of its name), for
 * what goes with it, and `opened(doc)`. */
export function route({ places, home, beside = {}, opened = () => {} }: RouteOptions) {
  const { here, list } = places;
  const back = document.querySelector<HTMLAnchorElement>("a.back");
  // its own words, where the page gives it some
  const words = back?.textContent;
  // the open thing's row, marked in its list by a rule, which marks it wherever and whenever it is drawn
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
      // its words are its list's link's in the nav; where the nav has none, its own, or its list's name
      back.textContent = document.querySelector(`nav a[href="#/${its.list}"]`)?.textContent ?? (words || its.list);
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
