// A customer's own page, opened by their link: their company, and their orders, each opened by its route.
import type { CatboatDoc } from "catboat/doc";

import { $, route } from "./route.ts";

route({ places: { here: $<CatboatDoc>("here") }, home: "customer" });
