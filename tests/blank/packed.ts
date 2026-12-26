// An example in code (`examples/<name>/`), packed as an assembly, for the tests that write a whole app of many pages into
// Blank. An app is grown by an assembly written for it: this is no way to make one.
import { Glob } from "bun";

import { module, moduleName } from "../../examples/assemblies/as-code.ts";
import { stylesheets } from "../../examples/assemblies/carry.ts";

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
    /** Its SQL (with `drop view if exists` before overridable default views) and its own words (`<name>.md`). */
    sql: async () => {
      const migration = (await text(`${name}.migration.sql`)).replace(
        /^create view (link|doc_members|approvers)\b/gm,
        "drop view if exists $1;\ncreate view $1",
      );
      return {
        sql: migration,
        words: (await text(`${name}.md`)).trim(),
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
