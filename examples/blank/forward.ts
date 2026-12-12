// A blank page written before each doc's query was a view of its own (`doc_…`) is brought forward by one change.
// Its lists' and tasks' SQL made `document` themselves; lightsail now makes it of every `doc_` view, so what they
// made is shown by nobody, though every row is kept. The change is tasks as they are written now (`tasks.ts`, from
// the page as it stands) and lists' SQL as lists has it now (the same SQL, each doc a view of its own); nothing
// else of the page is touched, so what was written into it since (its look, its aisles) stays as it was.
// `write(door)` writes it through an agent's link, as an agent would; a person approves it.
import lists from "../lists/lists.sql" with { type: "text" };
import { tasks } from "./tasks.ts";

/** The change, from the code that is everyone's now (by name): or why there is nothing to bring forward. */
export function forward(now: Record<string, string | undefined>) {
  const [sql, html] = [now["lists.sql"], now["page.html"]];
  if (!sql || !html) throw new Error("there are no lists to bring forward");
  if (!sql.includes("create view document")) throw new Error("its lists are a view of their own already");
  const { code } = tasks(html, now["tasks.sql"]);
  return {
    says: "Lists and tasks, each doc a view of its own: their SQL as lightsail now asks, and nothing else of the page changed.",
    code: { ...code, "lists.sql": lists },
  };
}

/** Write it through a door (`http://…/mcp/<link>`), in one call, from what the door reads; answers what it said. */
export async function write(door: string) {
  const call = async (name: string, args: object) => {
    const res = await fetch(door, {
      method: "POST",
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
    });
    return ((await res.json()) as { result: { content: { text: string }[] } }).result.content[0]!.text;
  };
  const views = JSON.parse(await call("read_doc", { doc: "views" })) as { id: string; body: { code?: string } }[];
  const now = Object.fromEntries(views.map((v) => [v.id, v.body.code]));
  return call("add_thing", { doc: "drafts", kind: "a-draft", body: forward(now) });
}
