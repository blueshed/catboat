// Brings shinko's formula language forward from a checkout of blueshed/shinko, with the tests that hold it there:
// `bun run shinko <checkout>`. What it writes is changed only by running it again, so the copy is shinko's, at a
// commit it names, and the gate runs shinko's own tests on it.
import { $ } from "bun";

const from = Bun.argv[2];
if (!from) throw new Error("say where shinko is checked out: bun run shinko ../blueshed/shinko");
const at = (await $`git -C ${from} rev-parse --short HEAD`.text()).trim();
const TAKEN = ["src/formula.ts", "test/formula.test.ts", "test/destructuring.test.ts", "test/host-functions.test.ts"];
const changed = (await $`git -C ${from} status --porcelain -- ${TAKEN}`.text()).trim();
if (changed) throw new Error(`shinko's copy has changes not committed, so no commit names it:\n${changed}`);

const root = Bun.fileURLToPath(new URL("../../", import.meta.url));
const said = (file: string) =>
  `// Brought from blueshed/shinko ${file} at ${at} by \`bun run shinko\` (tests/shinko/bring.ts): change it there\n`;
const written: string[] = [];
for (const file of TAKEN) {
  const text = await Bun.file(`${from}/${file}`).text();
  const to =
    file === "src/formula.ts"
      ? "src/features/compute/cells/shinko/formula.ts"
      : `tests/shinko/${file.slice("test/".length)}`;
  await Bun.write(
    `${root}${to}`,
    said(file) + text.replaceAll(`"../src/formula"`, `"../../src/features/compute/cells/shinko/formula.ts"`),
  );
  written.push(to);
}
await $`bun fmt ${written}`.cwd(root).quiet();
console.log(`shinko's formula language and its tests, at ${at}: ${written.join(", ")}`);
