// A store's migrations: each run once, kept with its record, or not at all.
import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";

import { has, migrations } from "catboat/migrations";

test("a store is brought forward a step at a time: each run once, kept with its record, or not at all", () => {
  const old = new Database(":memory:");
  old.run(`create table thing (id integer primary key, name)`);
  old.run(`insert into thing (name) values ('one')`);
  const step = migrations(old);
  let runs = 0;
  const steps = () => {
    step("a thing has a colour", `alter table thing add column colour default 'red'`);
    step("and is counted", () => void runs++);
  };
  steps();
  steps(); // asked again, as at every start: nothing is run twice
  expect([has(old, "thing", "colour"), has(old, "thing", "size"), has(old, "nothing"), runs]).toEqual([
    true,
    false,
    false,
    1,
  ]);
  expect(old.query(`select name from catboat_forward order by rowid`).all()).toEqual([
    { name: "a thing has a colour" },
    { name: "and is counted" },
  ]);
  // a step that fails leaves the store as it stood, and isn't recorded: it is tried again at the next start
  const fails = () =>
    step("a thing is renamed", () => {
      old.run(`update thing set name = 'two'`);
      old.run(`alter table missing add column x`);
    });
  expect(fails).toThrow("no such table");
  expect(old.query(`select name from thing`).get()).toEqual({ name: "one" });
  expect(old.query(`select count(*) n from catboat_forward`).get()).toEqual({ n: 2 });
  // while a step runs a row may point at one that isn't there yet; once it's done, none may
  old.run(`pragma foreign_keys = on`);
  old.run(`create table part (id integer primary key, thing integer references thing)`);
  old.run(`insert into part (thing) values (1)`);
  expect(() => step("things are made again", `delete from thing`)).toThrow(
    `"things are made again" leaves a row pointing at one that isn't there`,
  );
  step("things are made again", `delete from thing; insert into thing (id, name) values (1, 'one again')`);
  expect(old.query(`pragma foreign_keys`).get()).toEqual({ foreign_keys: 1 });
  expect(old.query(`select name from thing`).get()).toEqual({ name: "one again" });

  // a new store has every step too, in order, each once: one that asks the store's shape does nothing there
  const fresh = new Database(":memory:");
  const first = migrations(fresh);
  const second = migrations(fresh); // an app's own, and the members' after it: one record for both
  first("a thing has a colour", () => {
    if (has(fresh, "thing") && !has(fresh, "thing", "colour")) fresh.run(`alter table thing add column colour`);
  });
  second("links are kept sealed", () => void runs++);
  second("links are kept sealed", () => void runs++);
  expect([runs, fresh.query(`select name from catboat_forward order by rowid`).values()]).toEqual([
    2,
    [["a thing has a colour"], ["links are kept sealed"]],
  ]);
});
