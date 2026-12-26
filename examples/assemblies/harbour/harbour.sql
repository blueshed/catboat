-- The harbour: who of the members is aboard the boat, each saying it for themself.
create table if not exists sailor (member integer primary key references member on delete cascade,
  aboard integer not null default 0 constraint "aboard is 1 or 0" check (aboard in (0, 1)));

-- The harbour's crew: each member who is a person, by name, aboard or ashore, which is me, and their colour, in the
-- order they joined. Whether to sail is
-- worked out in each member's cells (`harbour-page.js`), which read this doc by a doc source.

create view doc_crew (who, doc, kind, key, fields, sort) as
select a.who, 'crew', 'a-sailor', m.id, json_object('name', m.name, 'aboard', coalesce(s.aboard, 0),
    'me', m.id is a.member, 'colour', c.colour), m.id
  from asks a join member m join catboat_member_colour c on c.member = m.id left join sailor s on s.member = m.id
  where not m.agent;

-- aboard or ashore is my own to say, and an agent of mine says it for me
create trigger sailor_aboard instead of update on doc_crew when new.kind = 'a-sailor' begin
  select raise(abort, 'only they say whether they are aboard')
    where not exists (select 1 from asks where who = new.who and member = old.key);
  insert into sailor (member, aboard) values (old.key, iif(new.fields ->> 'aboard', 1, 0))
    on conflict (member) do update set aboard = excluded.aboard;
end;
