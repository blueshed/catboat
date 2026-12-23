// Loaded before each test file (`bunfig.toml`): the stores it makes in the temporary folder are in one of its own, taken
// away after it. Named by the process's number and left behind, one was opened by a later run given the same number.
import { afterAll } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const own = mkdtempSync(join(tmpdir(), "catboat-tests-"));
process.env.TMPDIR = own;
afterAll(() => rmSync(own, { recursive: true, force: true }));
