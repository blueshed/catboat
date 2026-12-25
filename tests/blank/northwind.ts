// Northwind as one assembly: its rows, a page of routes at `/`, and a customer's own page at `/customer`.
import { drawn, page } from "../../examples/assemblies/as-code.ts";
import { propose } from "../../examples/assemblies/door.ts";
import { packed } from "./packed.ts";

const { text, js, css, rows, sql, components } = packed("northwind");

export async function written() {
  const { tables, sql: own, instructions } = await sql();
  const code: Record<string, string> = {
    "northwind.migration.sql": [
      tables,
      await rows(),
      await text("dates.sql"),
      // the first member is whoever is at the top of the tree: the VP
      `update member set name = (select first || ' ' || last from employee where reports_to is null)
        where id = 1 and name = 'Root';`,
    ].join("\n"),
    "northwind.sql": own,
    "instructions.sql": instructions,
    "home-page.js": page("home-page", drawn(await text("index.html")), await js("page.ts")),
    "customer-page.js": page("customer-page", drawn(await text("customer.html")), await js("customer.ts")),
    ...(await css()),
    // a customer's page is narrower, and has no corner of who's in: they aren't one of us
    "customer.css": `:root:has(customer-page) {\n  body { --page: 46rem; }\n  #shell-members { display: none; }\n}`,
    "route.js": await js("route.ts"),
    "choices.js": await js("../choices.ts"),
    ...(await components()),
  };
  return {
    says: "Northwind: a trading company's orders, customers, products and suppliers, each a route, and who sees which; a customer's own page; its rows; and what an agent is told.",
    code,
    places: Object.keys(code).filter((name) => name.endsWith(".css")),
  };
}

export const write = async (door: string) => propose(door, await written());
