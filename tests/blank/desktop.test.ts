import { expect, spyOn, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";

import { folder } from "catboat/files";

import { read } from "../../examples/assemblies/carry.ts";
import { blank } from "../../examples/blank/server.ts";
import { browser, enter, leave, loaded, until } from "../dom.ts";

test("I gain Count words while writing a note and find it once when I return", async () => {
  const dir = mkdtempSync(tmpdir() + "/desktop-");
  const { db, server, s } = blank(dir + "/test.sqlite", { port: 0, root: "foo", store: folder(dir + "/files") });
  const url = "http://localhost:" + server.port + "/";
  const page = import.meta.dir + "/../../examples/blank/page.ts";
  async function install(name: string) {
    const code = await read(import.meta.dir + "/../../examples/assemblies/" + name);
    s.write(1, { doc: "assemblies", kind: "an-assembly", fields: { code } });
    const draft = () => s.read(1, "assemblies")[0]!;
    await until(() => draft()?.fields?.tested, "store trial for " + name);
    const { key, fields } = draft();
    if (!fields) throw Error("Missing draft for " + name);
    s.write(1, {
      doc: "assemblies",
      kind: "an-assembly",
      key,
      fields: { approve: { draft: fields.draft, version: fields.version } },
    });
  }
  const note = () => document.querySelector<HTMLTextAreaElement>("home-page textarea")!;
  const buttons = () => document.querySelectorAll<HTMLButtonElement>("home-page button");
  async function count(expected: string) {
    await until(() => buttons().length, "the command");
    expect(buttons()).toHaveLength(1);
    expect(buttons()[0]!.textContent).toBe("Count words");
    buttons()[0]!.click();
    expect(document.querySelector("home-page output")!.textContent).toBe(expected);
  }
  browser.link = "foo";
  enter(url);
  try {
    await install("desktop");
    await loaded(url, page);
    await until(note, "the desktop");
    expect(buttons()).toHaveLength(0);
    const original = note();
    original.value = "Hamble  Point";
    const reload = spyOn(location, "reload").mockImplementation(() => {});
    try {
      await install("words");
      await count("2");
      expect(reload).not.toHaveBeenCalled();
      expect(note()).toBe(original);
      expect(note().value).toBe("Hamble  Point");
    } finally {
      reload.mockRestore();
    }
    await loaded(url, page);
    await until(note, "a fresh desktop");
    expect(note().value).toBe("");
    note().value = "Welcome back aboard";
    await count("3");
  } finally {
    await leave();
    await server.stop(true);
    db.close();
    rmSync(dir, { force: true, recursive: true });
  }
});
