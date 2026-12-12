// Spec, started: `bun run spec`. On your own machine it says the first member's link.
import { dev, ROOT } from "lightsail/app";

import { spec } from "./server.ts";

const { server } = spec();
console.log(dev ? `${server.url}in/${ROOT}` : `${server.url}`);
