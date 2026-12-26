-- Where the dungeon begins, put in once, when it is approved: its tables, chambers, squares and what stands on them,
-- kept as they start (`start_square`, `start_piece`), and the board made from them. Beginning again reads them too.
create table if not exists chamber (id integer primary key, name text not null, x1 integer not null,
  y1 integer not null, x2 integer not null, y2 integer not null, lore text not null);
create table if not exists start_square (x integer not null, y integer not null, ground text not null,
  locked integer not null default 0, prop text, primary key (x, y)) without rowid;
create table if not exists start_piece (id integer primary key, what text not null, name text not null,
  sprite text not null, x integer not null, y integer not null, hp integer not null, atk integer not null,
  unseen integer not null default 0);
create table if not exists square (x integer not null, y integer not null, ground text not null,
  open integer not null default 0, locked integer not null default 0, prop text, chamber integer references chamber,
  primary key (x, y)) without rowid;
create table if not exists piece (id integer primary key, what text not null, name text not null,
  sprite text not null, member integer unique references member on delete cascade, x integer not null,
  y integer not null, hp integer not null, max_hp integer not null, atk integer not null default 0,
  vision integer not null default 3, keys integer not null default 0, gold integer not null default 0,
  unseen integer not null default 0);
create index if not exists piece_at on piece (x, y);
create table if not exists seen (member integer not null references member on delete cascade,
  x integer not null, y integer not null, primary key (member, x, y)) without rowid;
create table if not exists line (id integer primary key, at text not null default (strftime('%H:%M', 'now')),
  by integer references member on delete set null, to_member integer references member on delete cascade,
  to_master integer not null default 0, tone text not null default 'event', text text not null);

-- What a person asks of the game, each a row while it is done: a step, a blow, a hand up. Their triggers read
-- what was asked once, as columns, and take the row away when it is done.
create table if not exists stride (member integer not null, piece integer not null, x integer, y integer);
create table if not exists blow (member integer not null, at integer, hurt integer not null);
create table if not exists hand (member integer not null, at integer);

insert or ignore into chamber (id, name, x1, y1, x2, y2, lore) values
  (1, 'Entry Hall', 1, 1, 4, 4, 'Worn stairs come down into a torchlit hall. Two oak doors lead on.'),
  (2, 'Mossy Cistern', 6, 1, 8, 5, 'Damp flagstones glisten with moss around a cold, still pool.'),
  (3, 'Sunken Crypt', 1, 6, 5, 10, 'Water drips down mossy vaults where old bones lie.'),
  (4, 'Bone Gallery', 6, 7, 8, 10, 'Rattling echoes drift between cracked pillars.'),
  (5, 'Treasury Vault', 10, 1, 14, 3, 'Cold air swirls around gilded stone and an ironbound chest.'),
  (6, 'Dragon''s Lair', 10, 5, 14, 10, 'Heat rolls out of the far cavern. Claw marks scar the floor.');

-- the map, a row of 16 squares a line: # wall, . floor, , moss, ~ water, D a door, L a locked door,
-- S the stairs, C a locked chest, T a torch and F the campfire (each on the floor, and in the way)
with recursive
  map (y, row) as (values
    (0, '################'),
    (1, '#S..T#,,,#T...C#'),
    (2, '#....D,,,D.....#'),
    (3, '#...F#,~~#....T#'),
    (4, '#T...#,~,###D###'),
    (5, '##D###,,,#,,,,##'),
    (6, '#T,,,##D##,##,##'),
    (7, '#,,,,,,,,#,T...#'),
    (8, '#,~~,#...D,....#'),
    (9, '#,,,,#...#.....#'),
    (10, '#....#..T#....T#'),
    (11, '################')),
  col (x) as (select 0 union all select x + 1 from col where x < 15),
  mark (x, y, c) as (select col.x, map.y, substr(map.row, col.x + 1, 1) from map join col)
insert or ignore into start_square (x, y, ground, locked, prop)
select x, y, case c when '#' then 'wall' when ',' then 'moss' when '~' then 'water' when 'D' then 'door'
    when 'L' then 'door' when 'S' then 'stairs' when 'C' then 'chest' else 'floor' end, c in ('L', 'C'),
    case c when 'T' then 'torch' when 'F' then 'campfire' end
  from mark;

insert or ignore into start_piece (id, what, name, sprite, x, y, hp, atk, unseen) values
  (101, 'monster', 'Mossjaw Goblin', 'goblin', 7, 2, 8, 2, 0),
  (102, 'monster', 'Ochre Slime', 'slime', 3, 7, 10, 2, 0),
  (103, 'monster', 'Torch-Snatcher Goblin', 'goblin', 6, 8, 8, 2, 0),
  (104, 'monster', 'Crypt Warden', 'skeleton', 7, 9, 12, 3, 0),
  (105, 'monster', 'Vault Wraith', 'ghost', 12, 2, 11, 3, 0),
  (106, 'monster', 'Ignis the Red Wyrm', 'dragon', 13, 9, 28, 5, 0),
  (107, 'item', 'Crimson Healing Potion', 'potion', 8, 4, 1, 0, 0),
  (108, 'item', 'Elixir of Vitality', 'potion', 10, 6, 1, 0, 0),
  (109, 'item', 'Brass Vault Key', 'key', 1, 10, 1, 0, 0),
  (110, 'trap', 'Rusty Spike Trap', 'trap', 12, 3, 1, 3, 1),
  (111, 'trap', 'Ember Spike Trap', 'trap', 11, 8, 1, 3, 1);

insert or ignore into square (x, y, ground, locked, prop, chamber)
select s.x, s.y, s.ground, s.locked, s.prop,
    (select c.id from chamber c where s.x between c.x1 and c.x2 and s.y between c.y1 and c.y2)
  from start_square s;
insert or ignore into piece (id, what, name, sprite, x, y, hp, max_hp, atk, unseen)
select id, what, name, sprite, x, y, hp, hp, atk, unseen from start_piece;
insert into line (text) values ('Stairs lead down into the dungeon. A campfire crackles beside two oak doors.');

-- A dungeon of 16 by 12 squares, each holding what stands on it. Each person steps in as a hero, who sees as far
-- as their vision, round, and remembers where they have been; what is out of sight is not said to them. An agent
-- is the game's master, and sees all.

-- A hero's calling, and what it starts with.
create view calling (sprite, hp, atk, vision) as
values ('knight', 22, 5, 3), ('ranger', 18, 4, 5), ('mage', 16, 6, 4), ('rogue', 18, 5, 4);

-- Where heroes stand when they step in, nearest the stairs first: the hall, and past it as it fills; never where a
-- piece starts, so beginning again has a place for each.
create view hall (n, x, y) as
select row_number() over (order by (x - 1) * (x - 1) + (y - 1) * (y - 1), y, x), x, y
  from square where ground in ('floor', 'moss', 'stairs') and prop is null
    and not exists (select 1 from start_piece p where p.x = square.x and p.y = square.y);

-- Who sees which square: as far as their hero's vision, round.
create view sight (member, x, y) as
select h.member, s.x, s.y
  from piece h join square s on (s.x - h.x) * (s.x - h.x) + (s.y - h.y) * (s.y - h.y) <= h.vision * h.vision
  where h.member is not null;

-- Each piece as each reader is shown it: one view, for the square that holds it and for its own row. An agent sees
-- all, the unseen traps too; a person their own hero, and what is in sight.
create view shown_piece (who, id, x, y, fields) as
select a.who, p.id, p.x, p.y, json_object('what', p.what, 'name', p.name, 'sprite', p.sprite, 'x', p.x, 'y', p.y,
    'hp', p.hp, 'max_hp', p.max_hp, 'mine', p.member is a.member, 'down', p.what = 'hero' and p.hp <= 0,
    'unseen', p.unseen)
  from asks a join piece p
  where a.agent or p.member is a.member
    or (not p.unseen and exists (select 1 from sight v where v.member = a.member and v.x = p.x and v.y = p.y));

-- The board: each square I see now (`lit`), or have seen, referencing what stands on it that I see. An agent sees all.
create view doc_dungeon (who, doc, kind, key, fields) as
select a.who, 'dungeon', 'a-square', s.x || ',' || s.y,
    json_object('x', s.x, 'y', s.y, 'ground', s.ground, 'open', s.open, 'locked', s.locked, 'prop', s.prop,
      'lit', a.agent or v.x is not null,
      'here', json((select json_group_array(json_object('kind', 'a-piece', 'key', p.id))
        from shown_piece p where p.who = a.who and p.x = s.x and p.y = s.y)))
  from asks a join square s left join sight v on v.member = a.member and v.x = s.x and v.y = s.y
  where a.agent or v.x is not null or exists (select 1 from seen e where e.member = a.member and e.x = s.x and e.y = s.y)
union all
select p.who, 'dungeon', 'a-piece', p.id, p.fields from shown_piece p;

-- My hero, and where they stand; before I step in, `in` is 0.
create view doc_hero (who, doc, kind, key, fields) as
select a.who, 'hero', 'my-hero', 'me',
    json_object('in', h.id is not null, 'name', h.name, 'sprite', h.sprite, 'hp', h.hp,
      'max_hp', h.max_hp, 'atk', h.atk, 'keys', h.keys, 'gold', h.gold, 'chamber', c.name, 'lore', c.lore,
      'explored', (select count(*) from seen e where e.member = a.member))
  from asks a left join piece h on h.member = a.member left join square q on q.x = h.x and q.y = h.y
  left join chamber c on c.id = q.chamber;

-- The tale: its last 50 lines, newest first. A whisper is said to one alone, and the master: the master's to one
-- person, or a person's to the master, which they see they said.
create view doc_tale (who, doc, kind, key, fields, sort) as
select a.who, 'tale', 'a-line', l.id,
    json_object('at', l.at, 'text', l.text, 'tone', l.tone, 'whisper', l.to_member is not null or l.to_master), -l.id
  from asks a join line l
  where l.id >= coalesce((select id from line order by id desc limit 1 offset 49), 0)
    and (a.agent or l.to_member = a.member or (l.to_master and l.by = a.member)
      or (l.to_member is null and not l.to_master));

-- A person steps in, as the calling they choose: a hero of their own, at the stairs. A hero's id is above every piece's,
-- and above those the dungeon starts with, which are put back beside the heroes when it begins again.
create trigger step_in instead of insert on doc_hero when new.kind = 'a-hero' begin
  select raise(abort, 'an agent is the game''s master, with no hero of its own')
    where (select agent from asks where who = new.who);
  select raise(abort, 'you are in already') where exists (select 1 from piece p join asks a on a.member = p.member
    where a.who = new.who);
  select raise(abort, 'a hero is a knight, a ranger, a mage or a rogue')
    where not exists (select 1 from calling where sprite = new.fields ->> 'sprite');
  select raise(abort, 'the stairs are crowded: wait for someone to move on')
    where not exists (select 1 from hall h where not exists (select 1 from piece p where p.x = h.x and p.y = h.y));
  insert into piece (id, what, name, sprite, member, x, y, hp, max_hp, atk, vision)
  select (select max(id) + 1 from (select id from piece union all select id from start_piece)), 'hero', m.name || ' the ' || upper(substr(c.sprite, 1, 1)) || substr(c.sprite, 2), c.sprite, m.id, h.x, h.y,
      c.hp, c.hp, c.atk, c.vision
    from asks a join member m on m.id = a.member join calling c on c.sprite = new.fields ->> 'sprite'
    join (select x, y from hall h where not exists (select 1 from piece p where p.x = h.x and p.y = h.y)
      order by n limit 1) h
    where a.who = new.who;
  insert or ignore into seen select v.member, v.x, v.y from sight v join asks a on a.member = v.member
    where a.who = new.who;
  insert into line (by, text) select member, name || ' comes down the stairs.' from piece
    where member = (select member from asks where who = new.who);
end;

-- A person's hero steps to a square beside it.
create trigger stride instead of update on doc_dungeon
when new.kind = 'a-piece' and not (select agent from asks where who = new.who) begin
  insert into stride (member, piece, x, y)
  select member, old.key, new.fields ->> 'x', new.fields ->> 'y' from asks where who = new.who;
end;
create trigger strode after insert on stride begin
  select raise(abort, 'only your own hero moves at your word')
    where not exists (select 1 from piece where id = new.piece and member = new.member);
  select raise(abort, 'you are down: a friend beside you can help you up')
    where (select hp from piece where id = new.piece) <= 0;
  select raise(abort, 'one step at a time, and not on the slant')
    where new.x is null or new.y is null
      or (select abs(x - new.x) + abs(y - new.y) from piece where id = new.piece) <> 1;
  select raise(abort, coalesce((select case when prop = 'campfire' then 'the campfire is in the way'
      when prop = 'torch' then 'a torch stands there' when ground = 'wall' then 'a wall is in the way'
      when ground = 'water' then 'the water is too deep to cross' when ground = 'door' then 'the door is shut'
      else 'the chest is in the way' end from square where x = new.x and y = new.y), 'the dungeon ends there'))
    where not exists (select 1 from square where x = new.x and y = new.y and prop is null
      and (ground in ('floor', 'moss', 'stairs') or (ground = 'door' and open)));
  select raise(abort, 'someone stands there')
    where exists (select 1 from piece where x = new.x and y = new.y and what in ('hero', 'monster'));
  update piece set x = new.x, y = new.y where id = new.piece;
  insert or ignore into seen select member, x, y from sight where member = new.member;
  -- what lies there is taken: a potion drunk, a key kept
  insert into line (by, tone, text)
  select new.member, 'loot', h.name || ' takes the ' || i.name || iif(i.sprite = 'potion', ' and drinks it (+8).', '.')
    from piece h join piece i on i.what = 'item' and i.x = new.x and i.y = new.y where h.id = new.piece;
  update piece set hp = min(max_hp, hp + 8 * (select count(*) from piece i
      where i.what = 'item' and i.sprite = 'potion' and i.x = new.x and i.y = new.y)),
    keys = keys + (select count(*) from piece i where i.what = 'item' and i.sprite = 'key' and i.x = new.x and i.y = new.y)
    where id = new.piece;
  delete from piece where what = 'item' and x = new.x and y = new.y;
  -- a trap not seen is sprung, and seen from then on
  insert into line (by, tone, text)
  select new.member, 'combat', h.name || ' steps on a ' || t.name || ', and is hurt for ' || t.atk || ' ('
      || max(0, h.hp - t.atk) || ' of ' || h.max_hp || ' left).'
    from piece h join piece t on t.what = 'trap' and t.unseen and t.x = new.x and t.y = new.y where h.id = new.piece;
  update piece set hp = max(0, hp - coalesce((select sum(atk) from piece t
      where t.what = 'trap' and t.unseen and t.x = new.x and t.y = new.y), 0))
    where id = new.piece;
  update piece set unseen = 0 where what = 'trap' and x = new.x and y = new.y;
  delete from stride;
end;

-- A person opens a door or a chest beside their hero: a locked one takes a key, or a rogue picks its lock; a chest
-- gives 100 gold and a restorative draught.
create trigger open_up instead of update on doc_dungeon
when new.kind = 'a-square' and not (select agent from asks where who = new.who) begin
  select raise(abort, 'only a door or a chest opens') where old.fields ->> 'ground' not in ('door', 'chest');
  select raise(abort, 'a door or a chest is opened, and nothing else of a square is changed')
    where new.fields ->> 'open' is not 1 or new.fields ->> 'ground' is not old.fields ->> 'ground'
      or new.fields ->> 'locked' is not old.fields ->> 'locked';
  select raise(abort, 'it is open already') where old.fields ->> 'open';
  select raise(abort, 'stand beside it to open it')
    where not exists (select 1 from piece h join asks a on a.member = h.member where a.who = new.who and h.hp > 0
      and abs(h.x - (old.fields ->> 'x')) + abs(h.y - (old.fields ->> 'y')) = 1);
  -- a locked one says where a key is to be had
  select raise(abort, 'it is locked: ' || coalesce(
      (select 'the ' || k.name || ' lies somewhere in the ' || c.name from piece k
        join square q on q.x = k.x and q.y = k.y join chamber c on c.id = q.chamber
        where k.what = 'item' and k.sprite = 'key' limit 1),
      (select o.name || ' has a key' from piece o where o.keys > 0 limit 1), 'find a key')
      || ', or a rogue can pick the lock')
    where old.fields ->> 'locked' and not exists (select 1 from piece h join asks a on a.member = h.member
      where a.who = new.who and (h.keys > 0 or h.sprite = 'rogue'));
  insert into line (by, tone, text)
  select h.member, iif(old.fields ->> 'ground' = 'chest', 'loot', 'event'),
      h.name || iif(old.fields ->> 'locked', iif(h.sprite = 'rogue', ' picks the lock of', ' unlocks'), ' opens')
        || iif(old.fields ->> 'ground' = 'chest', ' the chest: 100 gold, and a restorative draught (+5).',
          ' the door.')
    from piece h join asks a on a.member = h.member where a.who = new.who;
  update piece set keys = keys - (old.fields ->> 'locked' and sprite <> 'rogue'),
    gold = gold + iif(old.fields ->> 'ground' = 'chest', 100, 0),
    hp = min(max_hp, hp + iif(old.fields ->> 'ground' = 'chest', 5, 0))
    where member = (select member from asks where who = new.who);
  update square set open = 1, locked = 0 where x = old.fields ->> 'x' and y = old.fields ->> 'y' and not open;
end;

-- A person's hero strikes a monster beside it, and is struck back by one still standing.
create trigger strike instead of insert on doc_dungeon when new.kind = 'a-blow' begin
  select raise(abort, 'the master doesn''t fight: it moves the monsters')
    where (select agent from asks where who = new.who);
  insert into blow (member, at, hurt)
  select a.member, new.fields ->> 'at', max(1, coalesce(h.atk, 0) + abs(random()) % 6 - 2)
    from asks a left join piece h on h.member = a.member where a.who = new.who;
end;
create trigger struck after insert on blow begin
  select raise(abort, 'you are down: a friend beside you can help you up')
    where not exists (select 1 from piece where member = new.member and hp > 0);
  select raise(abort, 'strike a monster beside you')
    where not exists (select 1 from piece h join piece m on m.id = new.at and m.what = 'monster'
      where h.member = new.member and abs(h.x - m.x) + abs(h.y - m.y) = 1);
  insert into line (by, tone, text)
  select new.member, 'combat', h.name || ' strikes ' || m.name || ' for ' || new.hurt || iif(m.hp <= new.hurt,
      ', and it falls: 25 gold.', ' (' || (m.hp - new.hurt) || ' of ' || m.max_hp || ' left). ' || m.name
        || ' strikes back for ' || m.atk || ' (' || max(0, h.hp - m.atk) || ' of ' || h.max_hp || ' left).')
    from piece h join piece m on m.id = new.at where h.member = new.member;
  update piece set gold = gold + iif((select hp from piece where id = new.at) <= new.hurt, 25, 0),
    hp = iif((select hp from piece where id = new.at) <= new.hurt, hp,
      max(0, hp - (select atk from piece where id = new.at)))
    where member = new.member;
  update piece set hp = hp - new.hurt where id = new.at;
  delete from piece where id = new.at and hp <= 0;
  delete from blow;
end;

-- A person's hero helps a fallen friend beside it up, to half their strength.
create trigger help instead of insert on doc_dungeon when new.kind = 'a-hand' begin
  select raise(abort, 'the master heals a hero by writing their hp, not with a hand')
    where (select agent from asks where who = new.who);
  insert into hand (member, at) select member, new.fields ->> 'at' from asks where who = new.who;
end;
create trigger helped after insert on hand begin
  select raise(abort, 'you are down yourself') where not exists (select 1 from piece where member = new.member and hp > 0);
  select raise(abort, 'help up a fallen friend beside you')
    where not exists (select 1 from piece h join piece f on f.id = new.at and f.what = 'hero' and f.hp <= 0
      where h.member = new.member and abs(h.x - f.x) + abs(h.y - f.y) = 1);
  insert into line (by, text) select new.member, h.name || ' helps ' || f.name || ' up, to half their strength.'
    from piece h join piece f on f.id = new.at where h.member = new.member;
  update piece set hp = max(1, max_hp / 2) where id = new.at;
  delete from hand;
end;

-- The master moves, hurts, heals or shows any piece; puts a monster, an item or a trap anywhere that is open; takes
-- one away; and changes any square. A hero moved sees where they are put.
create trigger master_moves instead of update on doc_dungeon
when new.kind = 'a-piece' and (select agent from asks where who = new.who) begin
  select raise(abort, 'a piece always has its x, y, hp and unseen: write a number, not nothing')
    where new.fields ->> 'x' is null or new.fields ->> 'y' is null or new.fields ->> 'hp' is null
      or new.fields ->> 'unseen' is null;
  select raise(abort, 'that is off the board: x is 0 to 15, y 0 to 11')
    where not exists (select 1 from square where x = new.fields ->> 'x' and y = new.fields ->> 'y');
  update piece set x = new.fields ->> 'x', y = new.fields ->> 'y',
    hp = max(0, min(max_hp, new.fields ->> 'hp')), unseen = new.fields ->> 'unseen'
    where id = old.key and (x, y, hp, unseen) is not (new.fields ->> 'x', new.fields ->> 'y',
      max(0, min(max_hp, new.fields ->> 'hp')), new.fields ->> 'unseen');
  insert or ignore into seen select v.member, v.x, v.y from sight v join piece h on h.member = v.member
    where h.id = old.key;
end;
create trigger master_adds instead of insert on doc_dungeon
when new.kind = 'a-piece' and (select agent from asks where who = new.who) begin
  select raise(abort, 'the master puts a monster, an item or a trap')
    where coalesce(new.fields ->> 'what', '') not in ('monster', 'item', 'trap');
  select raise(abort, 'a piece has a name and a sprite')
    where trim(coalesce(new.fields ->> 'name', '')) = '';
  select raise(abort, 'a sprite is goblin, skeleton, slime, dragon, ghost, spider, potion, key or trap')
    where coalesce(new.fields ->> 'sprite', '')
      not in ('goblin', 'skeleton', 'slime', 'dragon', 'ghost', 'spider', 'potion', 'key', 'trap');
  select raise(abort, 'put it on an open square, where nothing stands')
    where not exists (select 1 from square where x = new.fields ->> 'x' and y = new.fields ->> 'y'
      and ground in ('floor', 'moss', 'stairs') and prop is null);
  insert into piece (what, name, sprite, x, y, hp, max_hp, atk, unseen)
  values (new.fields ->> 'what', new.fields ->> 'name', new.fields ->> 'sprite', new.fields ->> 'x',
    new.fields ->> 'y', coalesce(new.fields ->> 'hp', 1), coalesce(new.fields ->> 'hp', 1),
    coalesce(new.fields ->> 'atk', 0), coalesce(new.fields ->> 'unseen', 0));
end;
create trigger master_takes instead of delete on doc_dungeon
when old.kind = 'a-piece' and (select agent from asks where who = old.who) begin
  select raise(abort, 'a hero is a person''s, and stays') where old.fields ->> 'what' = 'hero';
  delete from piece where id = old.key;
end;
create trigger master_builds instead of update on doc_dungeon
when new.kind = 'a-square' and (select agent from asks where who = new.who) begin
  select raise(abort, 'a square is a wall, floor, moss, water, a door, the stairs or a chest')
    where coalesce(new.fields ->> 'ground', '') not in ('wall', 'floor', 'moss', 'water', 'door', 'stairs', 'chest');
  select raise(abort, 'what stands on a square is a torch, the campfire, or nothing')
    where new.fields ->> 'prop' is not null and new.fields ->> 'prop' not in ('torch', 'campfire');
  select raise(abort, 'a square is always open or shut, locked or not: write 0 or 1, not nothing')
    where new.fields ->> 'open' is null or new.fields ->> 'locked' is null;
  update square set ground = new.fields ->> 'ground', open = new.fields ->> 'open', locked = new.fields ->> 'locked',
    prop = new.fields ->> 'prop'
    where x = old.fields ->> 'x' and y = old.fields ->> 'y' and (ground, open, locked, prop)
      is not (new.fields ->> 'ground', new.fields ->> 'open', new.fields ->> 'locked', new.fields ->> 'prop');
end;

-- Anyone says something to the table. The master may say it to one person alone (`to`, their member's id); a person
-- may say it to the master alone (`whisper` 1).
create trigger say instead of insert on doc_tale when new.kind = 'a-line' begin
  select raise(abort, 'say something') where trim(coalesce(new.fields ->> 'text', '')) = '';
  select raise(abort, 'only the master says something to one person alone')
    where new.fields ->> 'to' is not null and not (select agent from asks where who = new.who);
  select raise(abort, 'nobody here has that id: `to` is a member''s id, from `members`')
    where new.fields ->> 'to' is not null and not exists (select 1 from member where id = new.fields ->> 'to');
  select raise(abort, 'the master whispers to one person, by `to`')
    where new.fields ->> 'whisper' and (select agent from asks where who = new.who);
  insert into line (by, to_member, to_master, tone, text)
  select m.id, new.fields ->> 'to', coalesce(new.fields ->> 'whisper', 0) <> 0, 'said',
      iif(a.agent, 'The master', m.name) || iif(new.fields ->> 'whisper', ', to the master', '') || ': '
        || trim(new.fields ->> 'text')
    from asks a join member m on m.id = a.member where a.who = new.who;
end;

-- A d20, rolled for the table to see: a 20 and a 1 are said as what they are.
create trigger roll instead of insert on doc_tale when new.kind = 'a-roll' begin
  insert into line (by, tone, text)
  select m.id, 'roll', iif(a.agent, 'The master', m.name) || ' rolls a d20: ' || r.n
      || case r.n when 20 then ', a natural 20!' when 1 then ', a fumble!' else '.' end
    from asks a join member m on m.id = a.member join (select 1 + abs(random()) % 20 as n) r where a.who = new.who;
end;

-- The dungeon begins again: as it started, every hero back at the stairs, whole, with nothing, remembering nothing.
create trigger begin_again instead of insert on doc_tale when new.kind = 'a-start' begin
  delete from piece where member is null;
  insert into piece (id, what, name, sprite, x, y, hp, max_hp, atk, unseen)
  select id, what, name, sprite, x, y, hp, hp, atk, unseen from start_piece;
  update square set ground = s.ground, open = 0, locked = s.locked, prop = s.prop from start_square s
    where s.x = square.x and s.y = square.y and (square.ground, square.open, square.locked, square.prop)
      is not (s.ground, 0, s.locked, s.prop);
  update piece set (x, y) = (select h.x, h.y from hall h
      where h.n = (select count(*) from piece o where o.member is not null and o.id <= piece.id)),
    hp = max_hp, keys = 0, gold = 0
    where member is not null;
  delete from seen;
  insert or ignore into seen select member, x, y from sight;
  delete from line;
  insert into line (by, text) select member, 'The dungeon begins again.' from asks where who = new.who;
end;

-- What an agent is told of the dungeon is its words, `dungeon.md`, in the app's `instructions` doc.
