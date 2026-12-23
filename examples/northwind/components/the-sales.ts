// What was sold, drawn: a column for each month, and who sold it, for one month or all of them. It draws the `a-sum`s the
// page gives it, and keeps none of its own.
import { define } from "catboat/thing";

import { month, to, today } from "./fields.ts";

type Sum = { month: string; employee: string; name: string; orders: number; total: number };

/** What some of them come to. */
const all = (sums: Sum[]) => ({
  orders: sums.reduce((n, s) => n + s.orders, 0),
  total: sums.reduce((n, s) => n + s.total, 0),
});
const orders = (n: number) => (n === 1 ? "1 order" : `${n.toLocaleString("en-US")} orders`);
/** Dollars without their cents; and as a scale says them, `$50K`. */
const said = (cents: number, how: Intl.NumberFormatOptions) =>
  (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD", ...how });
const dollars = (cents: number) => said(cents, { maximumFractionDigits: 0 });
const short = (cents: number) => said(cents, { notation: "compact" });

/** The months from the first sale to the last, none left out, and no more than two years of them. */
export function months(sums: { month: string }[]) {
  const said = sums.map((s) => s.month).sort();
  if (!said.length) return [];
  const at = (m: string) => Number(m.slice(0, 4)) * 12 + Number(m.slice(5)) - 1;
  const last = at(said.at(-1)!);
  const first = Math.max(at(said[0]!), last - 23);
  return Array.from(
    { length: last - first + 1 },
    (_, n) => `${Math.floor((first + n) / 12)}-${String(((first + n) % 12) + 1).padStart(2, "0")}`,
  );
}

/** A scale's marks up to `most`, or a hundred dollars where that is less: four at most, each a round number. */
export function marks(sold: number) {
  const most = Math.max(sold, 100_00);
  const tenth = 10 ** Math.floor(Math.log10(most / 4));
  const step = tenth * [1, 2, 5, 10].find((n) => n * tenth * 4 >= most)!;
  return Array.from({ length: Math.ceil(most / step) }, (_, n) => (n + 1) * step);
}

export class TheSales extends HTMLElement {
  #sums: Sum[] = [];
  #months: string[] = [];
  /** The month looked at; none, all of them. */
  #month = "";

  #$ = (q: string) => this.querySelector<HTMLElement>(q)!;

  connectedCallback() {
    if (this.firstChild) return;
    this.innerHTML =
      `<dl class="tiles"><div><dt>Sales</dt><dd></dd></div><div><dt>Orders</dt><dd></dd></div>` +
      `<div><dt>Average order</dt><dd></dd></div></dl>` +
      `<section class="by-month"><h2>Month by month</h2><p class="press"></p>` +
      `<div class="plot"><div class="marks" aria-hidden="true"></div><div class="months" role="group" aria-label="Months"></div></div></section>` +
      `<section class="by-person"><h2>Who sold it</h2><p class="when"></p><div class="people"></div></section>`;
    this.#$(".months").addEventListener("click", (e) => {
      const pressed = (e.target as Element).closest<HTMLElement>("[data-month]")?.dataset.month;
      if (!pressed) return;
      this.#month = this.#month === pressed ? "" : pressed;
      this.#say();
    });
  }

  /** Draw these, along the months of `whole`: whoever is looked at, the months are the same. */
  draw(sums: Iterable<HTMLElement>, whole: Iterable<HTMLElement>) {
    const read = ({ dataset: d }: HTMLElement): Sum => ({
      month: d.month!,
      employee: d.employee!,
      name: d.name!,
      orders: Number(d.orders),
      total: Number(d.total),
    });
    this.#sums = [...sums].map(read);
    const now = months([...whole].map(read));
    // made again only when there are others, so a column pressed is there still, and grows to what it now says
    if (now.join() !== this.#months.join()) {
      this.#months = now;
      if (!now.includes(this.#month)) this.#month = "";
      // the first month of each quarter is named beneath it, and its year where that is new
      const named = now.filter((m) => ["01", "04", "07", "10"].includes(m.slice(5)));
      this.#$(".months").replaceChildren(
        ...now.map((m) => {
          const button = Object.assign(document.createElement("button"), { type: "button" });
          button.dataset.month = m;
          button.toggleAttribute("data-now", m === today().slice(0, 7));
          const [name, year] = month(m).split(" ");
          const at = named.indexOf(m);
          button.innerHTML =
            `<i></i><span class="tip"></span>` +
            (at < 0 ? "" : `<small>${name}${!at || name === "Jan" ? `<br />${year}` : ""}</small>`);
          return button;
        }),
      );
    }
    this.#say();
  }

  #say() {
    const by = this.#months.map((m) => all(this.#sums.filter((s) => s.month === m)));
    const most = Math.max(0, ...by.map((s) => s.total));
    const scale = marks(most);
    const top = scale.at(-1)!;
    this.#$(".marks").replaceChildren(
      ...[0, ...scale].map((v) => {
        const mark = Object.assign(document.createElement("span"), { textContent: short(v) });
        mark.style.setProperty("--at", `${(v / top) * 100}%`);
        return mark;
      }),
    );
    for (const [n, button] of [...this.#$(".months").children].entries()) {
      const m = this.#months[n]!;
      const { orders: count, total } = by[n]!;
      const when = month(m) + (button.hasAttribute("data-now") ? ", so far" : "");
      (button as HTMLElement).style.setProperty("--at", `${(total / top) * 100}%`);
      button.setAttribute("aria-pressed", String(m === this.#month));
      button.setAttribute("aria-label", `${when}: ${dollars(total)} from ${orders(count)}`);
      button.querySelector(".tip")!.innerHTML = `<b>${dollars(total)}</b>${when}<br />${orders(count)}`;
    }
    this.toggleAttribute("narrowed", Boolean(this.#month));
    this.#$(".press").textContent = this.#month
      ? "Press it again for every month."
      : "Press a month to see who sold what in it.";

    const told = this.#month ? this.#sums.filter((s) => s.month === this.#month) : this.#sums;
    const { orders: count, total } = all(told);
    const [sales, taken, average] = this.querySelectorAll(".tiles dd");
    sales!.textContent = dollars(total);
    taken!.textContent = count.toLocaleString("en-US");
    average!.textContent = count ? dollars(total / count) : "–";
    this.#$(".when").textContent = this.#month
      ? month(this.#month)
      : this.#months.length
        ? `${month(this.#months[0]!)} to ${month(this.#months.at(-1)!)}`
        : "Nothing sold yet";
    // everyone is there, whatever the month: one who sold nothing in it says so
    const people = [...Map.groupBy(this.#sums, (s) => s.employee)]
      .map(([employee, [s]]) => ({ employee, name: s!.name, ...all(told.filter((t) => t.employee === employee)) }))
      .sort((a, b) => b.total - a.total);
    this.#$(".people").replaceChildren(
      ...people.map((p) => {
        const row = Object.assign(document.createElement("a"), { href: to(`employee/${p.employee}`) });
        row.style.setProperty("--at", `${(p.total / (people[0]!.total || 1)) * 100}%`);
        const [name, figure, bar, much] = ["span", "b", "i", "small"].map((tag) => document.createElement(tag));
        name!.textContent = p.name;
        figure!.textContent = dollars(p.total);
        much!.textContent = orders(p.orders);
        row.append(name!, figure!, bar!, much!);
        return row;
      }),
    );
  }
}
define("the-sales", TheSales);
