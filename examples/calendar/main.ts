// Calendar, started: `bun run calendar`. On your own machine it says the first member's link.
import { dev, ROOT } from "catboat/app";

import { calendar } from "./server.ts";

const { server } = calendar();
console.log(dev ? `${server.url}in/${ROOT}` : `${server.url}`);
