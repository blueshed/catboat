-- The trust network's tables and indexes, created once by `members()`.
-- `member` is a shared table apps may reference and attach `before delete` triggers to;
-- internal tables and indexes are prefixed `catboat_`.
create table if not exists member (
  id integer primary key,
  name unique constraint "a member needs a name" check (name is not null and trim(name) <> ''),
  inviter integer references member,
  -- 1 for an agent that is a member itself: its own link opens the door, not a page
  agent integer default 0,
  -- the invitation, as it was said: what an app makes of it (a role, as it might be) is the app's
  said default '{}'
);
-- `token` is encrypt(the link), and decrypt(token) says it to whoever may be told: encrypted where a secret is said,
-- the link itself where none is. `autoincrement` ensures a removed agent's who (`agent/<id>`) is never given again.
create table if not exists catboat_link (
  id integer primary key autoincrement,
  token unique not null,
  member integer references member,
  -- null for a member's own; a name, for one they made for an agent
  label constraint "a link for an agent needs a name" check (label is null or trim(label) <> ''),
  -- the moment it ends (2027-01-31T00:00:00Z), or null: it doesn't
  until
);
create index if not exists catboat_link_member on catboat_link (member);
create index if not exists catboat_member_inviter on member (inviter);
-- a member has one link of their own
create unique index if not exists catboat_link_own on catboat_link (member) where label is null;
-- an agent's who, as `asks` says it: so a doc is asked for one who without reading every link
create index if not exists catboat_link_agent on catboat_link ('agent/' || id) where label is not null;
-- and a member's compute, read as an agent of theirs (`compute/<id>`), likewise
create index if not exists catboat_member_compute on member ('compute/' || id);
-- the account of another's (Google's) a member signs in by, where AUTH names a sign-in (`catboat/sign-in`): who
-- says so, and its own name for them. A member has one at most, and a member removed takes theirs
create table if not exists catboat_account (
  issuer not null,
  subject not null,
  member integer not null unique references member,
  primary key (issuer, subject)
) without rowid;
-- a member signed in by their account, in one browser: the hash of its cookie's value, never the value, when
-- it was made and last used (milliseconds), and its public id (`sid`). Ended, by signing out or otherwise, its row
-- goes, and the cookie opens nothing, wherever it is
create table if not exists catboat_session (
  token primary key,
  member integer not null references member,
  made integer not null,
  used integer not null default 0,
  sid not null default ''
) without rowid;
create index if not exists catboat_session_member on catboat_session (member);
-- records when a store uses external accounts (AUTH), so a start in link mode refuses it (todo 208)
create table if not exists catboat_auth (
  mode primary key,
  at integer not null,
  max_age integer not null default 28800000,
  idle integer not null default 1800000
) without rowid;
-- who has a live page open right now: updated by catboat on first socket open and last close
create table if not exists catboat_present (who not null primary key) without rowid;
