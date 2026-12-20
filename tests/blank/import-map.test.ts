// Blank's page maps every `catboat/*` module an assembly may import, so an approved assembly that imports one runs:
// the page is a static file, so its import map is a copy of `PUBLIC_MODULES`, and this holds the copy to it.
import { expect, test } from "bun:test";

import { PUBLIC_MODULES } from "../../src/public-modules.ts";

test("blank's import map is every public module", async () => {
  const html = await Bun.file(new URL("../../examples/blank/index.html", import.meta.url)).text();
  const map = /<script type="importmap">([\s\S]*?)<\/script>/.exec(html)![1]!;
  expect((JSON.parse(map) as { imports: Record<string, string> }).imports).toEqual(
    Object.fromEntries(PUBLIC_MODULES.map((m) => [`catboat/${m}`, `/_catboat/${m}.js`])),
  );
});
