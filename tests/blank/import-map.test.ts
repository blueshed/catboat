// Blank's page maps every `catboat/*` module an assembly may import, so an approved assembly that imports one runs, and
// the modules the page itself is made of, which it loads from there too: the page is a static file, so its import map
// is a copy of `PUBLIC_MODULES` and `SHELL_MODULES`, and this holds the copy to them.
import { expect, test } from "bun:test";

import { PUBLIC_MODULES, SHELL_MODULES } from "../../src/public-modules.ts";

test("blank's page, bundled, holds no copy of catboat's: each module is loaded from /_catboat/, one of each", async () => {
  const built = await Bun.build({
    entrypoints: [new URL("../../examples/blank/page.ts", import.meta.url).pathname],
    target: "browser",
    format: "esm",
  });
  const page = await built.outputs[0]!.text();
  expect([page.includes("customElements"), page.includes("/_catboat/${name}.js")]).toEqual([false, true]);
});

test("blank's import map is every public module, and the page's own", async () => {
  const html = await Bun.file(new URL("../../examples/blank/index.html", import.meta.url)).text();
  const map = /<script type="importmap">([\s\S]*?)<\/script>/.exec(html)![1]!;
  expect((JSON.parse(map) as { imports: Record<string, string> }).imports).toEqual(
    Object.fromEntries([...PUBLIC_MODULES, ...SHELL_MODULES].map((m) => [`catboat/${m}`, `/_catboat/${m}.js`])),
  );
});
