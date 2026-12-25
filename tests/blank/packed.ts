// An example in code (`examples/<name>/`), packed as an assembly, for the tests that write a whole app of many pages into
// Blank. An app is grown by an assembly written for it: this is no way to make one.
import { Glob } from "bun";

import { module, moduleName, parted } from "../../examples/assemblies/as-code.ts";
import { stylesheets } from "../../examples/assemblies/carry.ts";
import { mergeInstructions } from "../../examples/assemblies/instructions.ts";
import { statements } from "../../src/sql.ts";

/** SQL without the view it makes by this `name`. */
export const without = (sql: string, name: string) =>
  statements(sql)
    .filter(({ head }) => head[2] !== name)
    .map(({ text }) => text)
    .join("\n");

export function packed(name: string) {
  const at = (path: string) => new URL(`../../examples/${name}/${path}`, import.meta.url).pathname;
  const text = (path: string) => Bun.file(at(path)).text();
  const js = async (path: string) => module(await text(path));
  return {
    text,
    js,
    /** Its stylesheet, and those it shares. */
    css: () => stylesheets(at(`${name}.css`)),
    /** Its rows, written so that those there already are left as they are. */
    rows: async () => (await text("data.sql")).replace(/^insert into /gm, "insert or ignore into "),
    /** Its SQL: its tables, run once; its views and triggers; and apart from them what an agent is told, its own words
     * (`<name>.md`) after what its SQL tells some. */
    sql: async () => {
      const [tables, all] = parted(await text(`${name}.migration.sql`));
      const told = statements(all).find(({ head }) => head[2] === "doc_instructions")!.text;
      return {
        tables,
        sql: without(all, "doc_instructions"),
        instructions: mergeInstructions(told, name, (await text(`${name}.md`)).trim()),
      };
    },
    /** Its web components, each by the name it is imported by. */
    components: async (): Promise<Record<string, string>> =>
      Object.fromEntries(
        await Promise.all(
          [...new Glob("*.ts").scanSync(at("components"))].map(async (file) => [
            moduleName(file),
            await js(`components/${file}`),
          ]),
        ),
      ),
  };
}
