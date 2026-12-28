// Shopping lists, as an app's SQL says them, for the tests of each layer: whose each list is, who it is shared with, and what
// is on it. Each doc is a view, and a write to it is what the view's triggers do.

/** The lists, for a store that has a `member` table and says who `asks` for whom. */
export const LISTED = `
  create table list (id integer primary key, name text, maker integer references member);
  create table share (list integer references list, member integer references member, primary key (list, member));
  create table item (
    id integer primary key,
    list integer references list,
    text constraint "an item needs words" check (trim(text) <> ''),
    done integer not null default 0
  );

  create view sees (who, list) as
    select a.who, l.id from asks a join list l on l.maker = a.member
    union
    select a.who, s.list from asks a join share s on s.member = a.member;

  create view doc_lists (who, doc, kind, key, fields) as
    select s.who, 'lists', 'a-list', l.id, json_object('name', l.name, 'by', m.name)
      from sees s join list l on l.id = s.list join member m on m.id = l.maker;
  create view doc_list (who, doc, kind, key, fields) as
    select s.who, 'list/' || l.id, 'the-list', l.id, json_object('name', l.name, 'by', m.name)
      from sees s join list l on l.id = s.list join member m on m.id = l.maker
    union all
    select s.who, 'list/' || i.list, 'an-item', i.id, json_object('text', i.text, 'done', i.done)
      from sees s join item i on i.list = s.list;
  create trigger make_list instead of insert on doc_lists begin
    insert into list (name, maker) select new.fields ->> 'name', member from asks where who = new.who;
  end;
  create trigger name_list instead of update on doc_list when new.kind = 'the-list' begin
    select raise(abort, 'only its maker names a list') where not exists
      (select 1 from list l join asks a on a.member = l.maker where l.id = old.key and a.who = old.who);
    update list set name = new.fields ->> 'name' where id = old.key and name is not new.fields ->> 'name';
  end;
  create trigger add_item instead of insert on doc_list when new.kind = 'an-item' begin
    insert into item (list, text) select list, new.fields ->> 'text' from sees
      where who = new.who and 'list/' || list = new.doc;
  end;
  create trigger change_item instead of update on doc_list when new.kind = 'an-item' begin
    update item set text = new.fields ->> 'text', done = new.fields ->> 'done'
      where id = old.key and (text is not new.fields ->> 'text' or done is not new.fields ->> 'done');
  end;
  create trigger drop_item instead of delete on doc_list when old.kind = 'an-item' begin
    delete from item where id = old.key;
  end;`;

/** The lists on a store with nothing else, which says for itself who is in. */
export const LISTS = `
  create table if not exists member (id integer primary key, name text);
  -- each member comes in as themselves, and as an agent that acts for them
  create view asks (who, member) as select id, id from member union all select 'agent/' || id, id from member;
  create view doc_members (who, doc, kind, key, fields) as
    select a.who, 'members', 'a-member', m.id, json_object('name', m.name) from asks a, member m;
${LISTED}
  create view docs (who, doc) as
    select who, 'members' from asks union select who, 'lists' from sees union select who, 'list/' || list from sees;`;
