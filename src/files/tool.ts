// The tool by which an agent learns where to keep a file and read one.
import type { AgentTool } from "../core/feature.ts";
import type { MaybePromise, Who } from "../core/store.ts";

const string = { type: "string" };

/** `file` answers the addresses, as `paths(s)` makes it (`files.ts`). */
export const filePath = (file: (me: Who, at: string, link: string) => MaybePromise<object>): AgentTool => ({
  name: "file_path",
  description:
    "Where to keep a file and read one, for a few minutes. PUT a file's bytes to `keep` (NAME is its name, as photo.jpg): the answer is its name as kept (`file:<sha256>.<ext>`), to write into a thing's field. GET `read` (NAME as returned by `keep`; DOC the doc that holds it).",
  takes: {},
  answers: { keep: string, read: string, until: string },
  annotations: { readOnlyHint: true, openWorldHint: false },
  use: ({ who, origin, link }) => file(who, origin, link) as MaybePromise<Record<string, unknown>>,
});
