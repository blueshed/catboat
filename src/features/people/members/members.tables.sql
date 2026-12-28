-- The members' tables, each made once. An app's own tables may refer to `member`, and an app may say what else goes with a member who
-- is removed, by a trigger `before delete on member`. The rest, whose names begin with `catboat_`, are catboat's alone.
create table if not exists member (
  -- `autoincrement`, so that a removed member's number is never given to somebody else, and what still has it, as an undo may, is never
  -- taken for theirs
  id integer primary key autoincrement,
  name unique constraint "a member needs a name" check (name is not null and trim(name) <> ''),
  inviter integer references member,
  -- 1 for an agent that is a member itself. Its link opens the MCP endpoint, and no page
  agent integer default 0,
  -- the fields of the invitation, for the app to use: a role, say
  said default '{}'
);
-- Every sign-in link. `token` is the link, encrypted if the app has a secret: SQL reads and writes it by `decrypt` and `encrypt`.
-- `autoincrement` here too, as an agent is known by its link's number (`agent/<id>`).
create table if not exists catboat_link (
  id integer primary key autoincrement,
  token unique not null,
  member integer references member,
  -- null for a member's own link, and a name for one they made for an agent
  label constraint "a link for an agent needs a name" check (label is null or trim(label) <> ''),
  -- the moment it stops working (2027-01-31T00:00:00Z), or null
  until
);
create index if not exists catboat_link_member on catboat_link (member);
create index if not exists catboat_member_inviter on member (inviter);
-- a member has only one link of their own
create unique index if not exists catboat_link_own on catboat_link (member) where label is null;
-- so that an agent can be found without reading every link
create index if not exists catboat_link_agent on catboat_link ('agent/' || id) where label is not null;
-- The account a member signs in with, where the app has a sign-in (`catboat/sign-in`): which service it is at, and what the service
-- calls it. A member has one at most.
create table if not exists catboat_account (
  issuer not null,
  subject not null,
  member integer not null unique references member,
  primary key (issuer, subject)
) without rowid;
-- A browser that a member signed in on. `token` is a hash of what is in its cookie, `made` and `used` are in milliseconds, and `sid` is
-- a name for it that can be shown. When the row goes, the browser is signed out.
create table if not exists catboat_session (
  token primary key,
  member integer not null references member,
  made integer not null,
  used integer not null default 0,
  sid not null default ''
) without rowid;
create index if not exists catboat_session_member on catboat_session (member);
-- Has a row if people sign in with accounts. The app then refuses to start without a sign-in, when a link alone would let them in.
create table if not exists catboat_auth (
  mode primary key,
  at integer not null,
  max_age integer not null default 28800000,
  idle integer not null default 1800000
) without rowid;
-- Who has a page open now.
create table if not exists catboat_present (who not null primary key) without rowid;
