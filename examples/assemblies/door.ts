// What an agent does at a door (`http://…/mcp/<link>`), as a script does it: call one of its tools, read what is live, and
// propose an assembly for a person to try and approve.

/** What a door answers a link that opens nothing with (`src/features/door/mcp.ts`). */
const NO_LINK = -32001;

/** Call one MCP tool on a door: what it answers, a refusal (`isError`) among them. */
export async function call(door: string, name: string, args: object) {
  const res = await fetch(door, {
    method: "POST",
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
  });
  // a page's address, given for an agent's link, answers with the page
  const answer: unknown = res.headers.get("content-type")?.startsWith("application/json") ? await res.json() : {};
  const { result, error } = answer as {
    result?: { isError?: boolean; content: { text: string }[] };
    error?: { code: number; message: string };
  };
  if (result) return result;
  if (error && error.code !== NO_LINK) throw new Error(error.message);
  throw new Error("that link opens nothing here: copy your agent's link again, from its page");
}

/** Call one, and answer its first words; refused, those are thrown. */
export async function callTool(door: string, name: string, args: object) {
  const { isError, content } = await call(door, name, args);
  if (isError) throw new Error(content[0]!.text);
  return content[0]!.text;
}

/** What is live in the app a door is to: its files, by name. */
export async function live(door: string): Promise<Record<string, string>> {
  const things = JSON.parse(await callTool(door, "read_doc", { doc: "code" })) as {
    key: string;
    fields: { code?: string };
  }[];
  return Object.fromEntries(
    things.flatMap(({ key, fields }) => (fields.code === undefined ? [] : [[key, fields.code]])),
  );
}

/** An assembly, as it is written: what it does, its files by name, and the order they stand in, unless by name. */
export type Assembly = { says: string; code: Record<string, string>; places?: string[] | undefined };

/** Write an assembly through a door. Answers what the door said. */
export const propose = (door: string, fields: Assembly) =>
  callTool(door, "add_thing", { doc: "assemblies", kind: "an-assembly", fields });
