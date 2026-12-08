// The example, started: `bun run dev`. On your own machine it says the first member's link.
import { dev, lists, ROOT } from "./server.ts";

const { server } = lists();
console.log(dev ? `${server.url}in/${ROOT}` : `${server.url}`);
