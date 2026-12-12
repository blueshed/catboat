// The example, started: `bun run blank`. On your own machine it says the first member's link, and the door
// of the agent's link that writes the page: `bun run blank:lists <door>` writes lists there.
import { dev, ROOT } from "lightsail/app";

import { blank } from "./server.ts";

const { server, writer } = blank();
const at = String(server.url).replace(/\/$/, "");
console.log(dev ? `${at}/in/${ROOT}\n${at}${writer}` : at);
