// A customer's own page, opened by their link: their company, and their orders, each opened by its route.
import type { LightsailDoc } from "lightsail/doc";

import { $, route } from "./route.ts";

route({ here: $<LightsailDoc>("here") }, "customer");
