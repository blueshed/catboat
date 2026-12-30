// Sets needs up on a Preview's copy of the store, so that a page is seen working: the member's own, and what their sources
// would bring, as a Preview runs none.
import type { Database } from "bun:sqlite";

import { readNeeds } from "./needs.ts";

/** What to set up for the member who looks at a Preview: the keys, in their `needs` doc (`things`), of all that these needs
 * files (`code`) require and the member hasn't set up. */
export function needsToSetUp(things: { key?: unknown; fields?: unknown }[], code: string[]) {
  const required = new Set<unknown>(
    code.flatMap((text) =>
      Object.entries(readNeeds(text).cells)
        .filter(([, { optional }]) => !optional)
        .map(([name]) => name),
    ),
  );
  return things
    .filter(({ key, fields }) => required.has(key) && !(fields as { met: unknown }).met)
    .map(({ key }) => key as string);
}

/** Put the example of what each source brings in the cell that it feeds, for each member who has the source as its needs
 * file gives it, where that cell holds nothing yet. The cell's `trouble` says it is an example, and so does all that is
 * worked out from it. */
export function placeExamples(db: Database) {
  const examples = db
    .query<{ member: number; source: string; into: string; example: string; type: string }, []>(
      `select c.member, c.path source, substr(json_extract(n.value, '$.json.into'), 3) "into",
         json(n.value -> 'example') example, iif(json_type(n.value, '$.example') = 'text', 'text/plain', 'application/json') type
       from catboat_assembly_live l join catboat_assembly_code a on a.assembly = l.assembly and a.name = l.name,
         json_each(iif(json_valid(a.code), a.code, '{}'), '$.cells') n
       join catboat_cell c on c.path = n.key and c.value is json(n.value -> 'json')
       where l.name glob '*.needs.json' and n.value -> 'example' is not null`,
    )
    .all();
  for (const { member, source, into, example, type } of examples)
    db.run(
      `insert into catboat_cell (member, path, value, type, trouble, at)
       values (?1, ?2, ?3, ?4, ?5, strftime('%Y-%m-%dT%H:%M:%fZ'))
       on conflict (member, path) do update set value = ?3, type = coalesce(type, ?4), trouble = ?5, at = excluded.at
         where value is null and formula is null`,
      [member, into, example, type, `${source}: an example, as Preview runs no source`],
    );
}
