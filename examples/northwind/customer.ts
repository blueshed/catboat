// A customer's own page, opened by their link: their company, and their orders, each opened by its route.
import type { CatboatDoc } from "catboat/doc";

import "./components/an-order.ts";
import "./components/the-order.ts";
import "./components/an-order-line.ts";
import "./components/the-customer.ts";
import { $, route } from "./route.ts";

route({ places: { here: $<CatboatDoc>("here") }, home: "customer" });
