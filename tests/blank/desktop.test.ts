import { expect, spyOn, test } from "bun:test";

import { write } from "../../examples/assemblies/carry.ts";
import { until } from "../dom.ts";
import { opened, reopened, started } from "./started.ts";

const { at, door, approved } = started("desktop");

test("I gain Count words while writing a note and find it once when I return", async () => {
  const install = async (name: string) =>
    approved(await write(door, `${import.meta.dir}/../../examples/assemblies/${name}`));
  const note = () => document.querySelector<HTMLTextAreaElement>("home-page textarea")!;
  const buttons = () => document.querySelectorAll<HTMLButtonElement>("home-page button");
  async function count(expected: string) {
    await until(() => buttons().length, "the command");
    expect(buttons()).toHaveLength(1);
    expect(buttons()[0]!.textContent).toBe("Count words");
    buttons()[0]!.click();
    expect(document.querySelector("home-page output")!.textContent).toBe(expected);
  }
  await install("desktop");
  await opened(`${at}/`);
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
  await reopened(`${at}/`);
  await until(note, "a fresh desktop");
  expect(note().value).toBe("");
  note().value = "Welcome back aboard";
  await count("3");
});
