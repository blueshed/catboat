// What an app can import: each name of each of `package.json`'s `exports`, with how it is declared (its type, and not
// its body or comments), as Bun writes a declaration file. `bun run exports` writes it to `exports.txt`, and
// `exports.test.ts` fails where the two differ.
import { exports } from "../../package.json";

const ROOT = new URL("../..", import.meta.url).pathname;
export const KEPT = new URL("exports.txt", import.meta.url);

/** A declaration file: what it declares, by name, and what it gives by another file's name for it. */
type File = {
  declared: Map<string, string>;
  imported: Map<string, [file: string, name: string]>;
  given: Map<string, [file: string, name: string]>;
  all: string[];
};

const tidy = (text: string) =>
  text
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "")
    // whether a type is said by where it comes from depends on what its file imports, not on what it is
    .replace(/import\("[^"]*"\)\.|\bBun\./g, "")
    .replace(/^\s*\n/gm, "")
    .replace(/^export (?:default )?(?:declare )?|^declare /, "")
    .trim();

/** Read one declaration file: Bun begins each statement at a line's start, and nothing else but a closing brace. */
function read(path: string, text: string): File {
  const file: File = { declared: new Map(), imported: new Map(), given: new Map(), all: [] };
  const at = (from: string) => new URL(from.replace(/\.js$/, ".d.ts"), `file:///${path}`).pathname.slice(1);
  const bare = text.replace(/^[ \t]*\/\*[\s\S]*?\*\/\n/gm, "");
  for (const statement of bare.split(/^(?=[a-z])/m)) {
    const names = /^(import|export) (?:type )?\{([^}]*)\}(?: from "([^"]+)")?/.exec(statement);
    const every = /^export \* from "([^"]+)"/.exec(statement);
    const one =
      /^(export )?(default )?(?:declare )?(?:abstract )?(?:function|class|const|let|type|interface) ([\w$]+)/.exec(
        statement,
      );
    if (names) {
      const [, how, list, from] = names;
      for (const said of list!.split(",").filter((s) => s.trim())) {
        const [name, as = name] = said
          .trim()
          .replace(/^type /, "")
          .split(" as ") as [string, string?];
        (how === "import" ? file.imported : file.given).set(as, [from ? at(from) : path, name]);
      }
    } else if (every) file.all.push(at(every[1]!));
    else if (one) {
      const name = one[3]!;
      // a function given twice, for what it takes, is said twice
      file.declared.set(name, [file.declared.get(name), tidy(statement)].filter(Boolean).join("\n"));
      if (one[1]) file.given.set(one[2] ? "default" : name, [path, name]);
    } else if (statement.startsWith("export default ")) file.given.set("default", [path, "_default"]);
  }
  return file;
}

/** What each of `exports` gives, as text: `catboat/said` and under it each name, in order. */
export async function given() {
  const entries = Object.entries(exports).filter(([, path]) => path.endsWith(".ts"));
  const { outputs } = await Bun.build({
    entrypoints: entries.map(([, path]) => `${ROOT}${path.slice(2)}`),
    root: ROOT,
    target: "bun",
    packages: "external",
    dts: true,
  });
  const files = new Map<string, File>();
  for (const o of outputs)
    if (o.path.endsWith(".d.ts")) {
      const path = o.path.replace(/^\.?\//, "");
      files.set(path, read(path, await o.text()));
    }

  const namesOf = (path: string): string[] => {
    const file = files.get(path)!;
    return [...file.given.keys(), ...file.all.flatMap(namesOf).filter((n) => n !== "default")];
  };
  const declared = (path: string, name: string): string => {
    const file = files.get(path)!;
    const its = file.given.get(name);
    if (its && (its[0] !== path || its[1] !== name)) return declared(...its);
    const here = file.declared.get(name);
    if (here) return here;
    const from = file.imported.get(name);
    if (from) return declared(...from);
    const inside = file.all.find((f) => namesOf(f).includes(name));
    if (!inside) throw new Error(`${path} gives ${name}, which isn't declared`);
    return declared(inside, name);
  };

  const said = entries.map(([entry, path]) => {
    const file = path.slice(2).replace(/\.ts$/, ".d.ts");
    const names = [...new Set(namesOf(file))].sort();
    return `# catboat${entry.slice(1)}\n\n${names.map((n) => `${n}: ${declared(file, n)}\n`).join("\n")}`;
  });
  return said.join("\n");
}

if (import.meta.main) await Bun.write(KEPT, await given());
