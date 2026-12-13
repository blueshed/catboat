// Japan, started: `bun run japan`. On your own machine it says the first member's link.
import { dev, ROOT } from "catboat/app";

import { japan } from "./server.ts";

const { server } = japan();
console.log(dev ? `${server.url}in/${ROOT}` : `${server.url}`);
