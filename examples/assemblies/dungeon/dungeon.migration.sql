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
