// Northwind, started: `bun run northwind`. On your own machine it says the first member's link: the VP's.
import { dev, ROOT } from "lightsail/app";

import { northwind } from "./server.ts";

const { server } = northwind();
console.log(dev ? `${server.url}in/${ROOT}` : `${server.url}`);
