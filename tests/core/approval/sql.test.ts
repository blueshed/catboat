// What a trial asks of a store's docs (`src/approval/sql.ts`): whether one says a thing twice, differently.
import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";

import { whatIsRepeated } from "../../../src/approval/sql.ts";

test("a thing said twice in a doc is found where the two differ, null and JSON, as a row and where it is held", () => {
  // Duplicate rows where one has SQL NULL fields
  const db = new Database(":memory:");
  try {
    db.run(
      `create view docs (who, doc, kind, key, fields) as
       select 1, 'd', 'a-card', 1, null
       union all
       select 1, 'd', 'a-card', 1, '{"a":1}'`,
    );
    expect(whatIsRepeated(db)).toBe("a-card 1 is said twice in d, differently");
    // Equal JSON values with different text encodings pass
    db.run(`drop view docs;
      create view docs (who, doc, kind, key, fields) as
        select 1, 'd', 'a-card', 1, '{"n":1.0,"s":"\\u00e9"}'
        union all
        select 1, 'd', 'a-card', 1, '{"n":1,"s":"é"}';`);
    expect(whatIsRepeated(db)).toBeUndefined();
    // Trail rows carrying serialized `"fields":"..."` strings are not treated as inline children
    db.run(`drop view docs;
      create view docs (who, doc, kind, key, fields) as
        select 1, 'trail', 'a-write', 1, '{"fields":"{\\"kind\\":\\"an-item\\",\\"key\\":1}"}'
        union all
        select 1, 'trail', 'an-item', 1, '{"x":2}';`);
    expect(whatIsRepeated(db)).toBeUndefined();
    // Single-pass inline check fetches rows via doc_* view when present and via docs when absent
    db.run(`drop view docs;
      create view doc_d (who, doc, kind, key, fields) as
        select 1, 'd', 'a-card', 1, '{"child":{"kind":"an-item","key":1,"fields":{"x":1}}}'
        union all
        select 1, 'd', 'an-item', 1, '{"x":2}';
      create view docs (who, doc, kind, key, fields) as select * from doc_d;`);
    expect(whatIsRepeated(db)).toBe("an-item 1 is said twice in d, differently");
    db.run(`drop view docs;
      create view docs (who, doc, kind, key, fields) as
        select 1, 'other', 'a-card', 1, '{"child":{"kind":"an-item","key":1,"fields":{"x":1}}}'
        union all
        select 1, 'other', 'an-item', 1, null;`);
    expect(whatIsRepeated(db)).toBe("an-item 1 is said twice in other, differently");
  } finally {
    db.close();
  }
});
