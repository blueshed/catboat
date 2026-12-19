// The example, started: `bun run blank`. On your own machine it says the first member's link, and the door
// of the agent's link that writes the page: `bun run blank:lists <door>` writes lists there.
// Set `GCS_BUCKET` (and optional `GCS_PREFIX`) to run backed by Google Cloud Storage instead of a local file.
import { dev, ROOT } from "catboat/app";
import { gcsFileStore, gcsObjectStore } from "catboat/snapshot";

import { blank, blankSnapshot } from "./server.ts";

const bucket = process.env.GCS_BUCKET?.trim();
const rawPrefix = process.env.GCS_PREFIX?.trim().replace(/^\/+|\/+$/g, "");
const prefix = rawPrefix ? `${rawPrefix}/` : "";
const { server, writer } = bucket
  ? await blankSnapshot(gcsObjectStore({ bucket, prefix: `${prefix}store/` }), {
      store: gcsFileStore({ bucket, prefix: `${prefix}files/` }),
    })
  : blank();
const at = String(server.url).replace(/\/$/, "");
console.log(dev ? `${at}/in/${ROOT}\n${at}${writer}` : at);
