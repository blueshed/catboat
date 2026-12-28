// The page's router. An address of `#/orders` opens the doc `orders`, in the element the page keeps for it. There is no table of
// routes, as a doc needs none: each thing in it is drawn by the custom element named for its kind.
//
// A page can also have a list with a place beside it. `#/order/7` then opens that order's own doc beside the list of orders.
// (`catboat/route`)

/** For each kind of doc that opens beside a list, by the first word of its name: the list's doc, and the kind its row is drawn
 * as there. */
export type Beside = Record<string, { list: string; row: string }>;

export type RouteOptions = {
  /** The elements that docs open in. With no `list`, every doc opens in `here`. */
  places: { here: HTMLElement; list?: HTMLElement };
  /** The doc to open where the address names none. */
  home: string;
  beside?: Beside;
  /** Called with each doc as it opens. */
  opened?: (doc: string) => void;
};

/** Mark the link in the page's `nav` to where the page is (`aria-current`): the one to this doc, or to the list that docs like it
 * are in (`data-to`, the first words of their names). */
export function mark() {
  const doc = document.body.dataset.doc ?? docInAddress();
  const route = document.body.dataset.route ?? "";
  const here = `[href="#/${CSS.escape(doc)}"], [data-to~="${CSS.escape(route)}"]`;
  for (const link of document.querySelectorAll("nav a"))
    if (link.matches(here)) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
}

/** Open the doc that the address names, now and whenever it changes. The page's body says which is open (`data-doc`) and the
 * first word of its name (`data-route`). A thing opened beside its list has its row marked there, and `a.back`, if the page has
 * one, leads back to that list: on a phone, the two don't fit side by side. */
export function route({ places: { here, list }, home, beside = {}, opened = () => {} }: RouteOptions) {
  const back = document.querySelector<HTMLAnchorElement>("a.back");
  const backWords = back?.textContent;
  // a rule marks the open row, and so marks it whenever it comes to be drawn
  const rowStyle = document.head.appendChild(document.createElement("style"));

  function go() {
    const doc = decodeURIComponent(docInAddress()) || home;
    const [first, key] = doc.split("/") as [string, string | undefined];
    const its = key ? beside[first] : undefined;
    const listBefore = list?.getAttribute("doc");

    if (list) {
      setDoc(list, key ? its?.list : doc);
      setDoc(here, key ? doc : null);
    } else setDoc(here, doc);
    rowStyle.textContent = its
      ? `#${list!.id} ${its.row}[key=${JSON.stringify(key)}]::part(open) { background: var(--open-row); }`
      : "";
    if (back && its) {
      back.href = `#/${its.list}`;
      const inNav = document.querySelector(`nav a[href="#/${its.list}"]`);
      back.textContent = inNav?.textContent ?? (backWords || its.list);
    } else back?.removeAttribute("href");

    document.body.dataset.doc = doc;
    document.body.dataset.route = first;
    mark();
    opened(doc);

    // at a desk, a list stays where it was scrolled to while one of its things opens beside it
    const listStays = list && list.getAttribute("doc") === listBefore;
    if (!listStays || matchMedia("(max-width: 42rem)").matches) scrollTo(0, 0);
  }
  addEventListener("hashchange", go);
  go();
}

const docInAddress = () => (location.hash.startsWith("#/") ? location.hash.slice(2) : "");
const setDoc = (el: HTMLElement, doc: string | null | undefined) =>
  doc ? el.setAttribute("doc", doc) : el.removeAttribute("doc");
