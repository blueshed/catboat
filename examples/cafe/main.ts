// The café, started: `bun run cafe`. On your own machine it says the first member's link.
import { dev, ROOT } from "lightsail/app";

import { cafe } from "./server.ts";

const { server } = cafe();
console.log(dev ? `${server.url}in/${ROOT}` : `${server.url}`);
