// What files add to an app that asks for them (`files`): the route `/file/:name`, by which who may read a doc reads the files that
// its things refer to; the tables of who kept each; and a sweep, every hour, of those that nothing refers to. The door is told where
// the files are, so that an agent can keep and read them too. PostgreSQL's is in `files.pg.ts`.
import type { Database } from "bun:sqlite";

import type { AppFeature } from "../core/feature.ts";
import type { Catboat } from "../core/loop.ts";
import { madeAround, type SQL, type Store } from "../core/store.ts";
import { files, type FilesOptions, paths } from "./files.ts";
import { fileTables } from "./sqlite-files.ts";
import { filePath } from "./tool.ts";

export type AskedFiles = { files?: Store | ({ store: Store } & FilesOptions) };
type Start = { sql: SQL; asked: AskedFiles };

/** Where an app's files are, and its options. */
export const askedFiles = ({ files }: AskedFiles) => files && ("file" in files ? { store: files } : files);

export const filesFeature = {
  name: "files",
  make({ sql, asked }) {
    const kept = askedFiles(asked);
    if (!kept) return undefined;
    const { store } = kept;
    return {
      sql: madeAround(sql, (on: Database) => {
        fileTables(on);
        return typeof sql === "string" ? sql : sql(on);
      }),
      serve: (s: Catboat) => files(s, store, kept),
      tools: (s: Catboat) => [filePath(paths(s))],
      /** Where `read_doc` finds an image. */
      store,
    };
  },
} satisfies AppFeature<"files", Start, unknown>;
