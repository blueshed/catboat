// The pattern and live page benches take the same filter and sizes.
const args = process.argv.slice(2);
const flag = args.indexOf("--people");
export const only = args.find((a, i) => !a.startsWith("--") && args[i - 1] !== "--people");
export const people = flag < 0 ? undefined : (args[flag + 1] ?? "").split(",").map(Number);
/** `--file`: the live pages' provider reads a file at each check, as one that keeps its sessions in a file would. */
export const file = args.includes("--file");
if (people?.some((n) => !Number.isSafeInteger(n) || n < 1))
  throw new Error("--people takes positive whole numbers separated by commas");

export const median = (ts: number[]) => ts.sort((a, b) => a - b)[ts.length >> 1]!;
export const machine = `Run ${new Date().toISOString().slice(0, 10)}, Bun ${Bun.version}, ${process.platform} ${process.arch}.`;
