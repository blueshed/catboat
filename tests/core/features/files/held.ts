// Lists whose items may hold a file, for the tests of files, and of what reads them by the door.
import { fileTables } from "../../../../src/features/files/files.ts";
import { household, type HouseholdOptions, storeAt } from "../people/household.ts";

const HELD = `
  create table list (id integer primary key, name text, maker integer references member);
  create table share (list integer references list, member integer references member, primary key (list, member));
  create table item (
    id integer primary key,
    list integer references list,
    text,
    file text references catboat_file (name)
  );
  -- a list's items are said to its maker and to those it is shared with
  create view doc_list (who, doc, kind, key, fields) as
    select a.who, 'list/' || i.list, 'an-item', i.id, json_object('text', i.text, 'file', i.file)
      from asks a join item i join list l on l.id = i.list
      where a.member = l.maker or exists (select 1 from share s where s.list = l.id and s.member = a.member);
  create trigger add_item instead of insert on doc_list when new.kind = 'an-item' begin
    insert into item (list, text, file) values (substr(new.doc, 6), new.fields ->> 'text', new.fields ->> 'file');
  end;`;

/** People, and the first one's list, on a store that keeps files. */
export function holding(options: HouseholdOptions = {}) {
  const db = storeAt();
  fileTables(db);
  const its = household({ held: HELD }, { db, ...options });
  db.run(`insert into list (id, name, maker) values (1, 'Food', 1)`);
  return its;
}
