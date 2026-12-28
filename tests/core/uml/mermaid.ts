// Reads the UML in a doc of `docs/uml/`: a class diagram and a sequence, written in Mermaid. It knows the lines those docs use, and
// refuses any other, so nothing drawn there is left unchecked.

/** One part asks another for something, or answers it with a status. */
export type Step = [from: string, to: string, what: string];

export type Uml = {
  /** Each part of the class diagram, with the file that the doc links it to, and what it is drawn as having. */
  parts: Map<string, { file: string; has: string[] }>;
  /** What the class diagram's arrows say. */
  asks: Step[];
  /** The sequence, as it goes in each case of its `alt`: what comes before the cases, and then the case. */
  cases: Step[][];
};

/** Where a part has more than is drawn. */
export const MORE = "…";

export async function readUml(doc: URL): Promise<Uml> {
  const text = await Bun.file(doc).text();
  const [classes, sequence] = [...text.matchAll(/^```mermaid\n(.*?)^```$/gms)].map(([, drawn]) => drawn!);
  const links = new Map([...text.matchAll(/^- \[`(\w+)`\]\((\S+)\)/gm)].map(([, part, path]) => [part!, path!]));
  const { drawn, asks } = readClasses(linesOf(classes!, "classDiagram"));
  const parts = new Map(
    [...drawn].map(([part, has]) => {
      const path = links.get(part);
      if (!path) throw new Error(`${doc.pathname} draws ${part}, and has no link to it`);
      return [part, { file: new URL(path, doc).pathname, has }];
    }),
  );
  return { parts, asks, cases: readSequence(linesOf(sequence!, "sequenceDiagram")) };
}

function linesOf(diagram: string, kind: string) {
  const [first, ...lines] = diagram.trimEnd().split("\n");
  if (first !== kind) throw new Error(`a ${kind} was looked for, and this is a ${first}`);
  return lines.map((line) => line.trim());
}

const unknown = (line: string): never => {
  throw new Error(`tests/core/uml/mermaid.ts doesn't know this line of a diagram: ${line}`);
};

function readClasses(lines: string[]) {
  const drawn = new Map<string, string[]>();
  const asks: Step[] = [];
  let has: string[] | undefined;
  for (const line of lines) {
    const [, part] = /^class (\w+) \{$/.exec(line) ?? [];
    const [, from, to, calls] = /^(\w+) --> (\w+) : (.+)$/.exec(line) ?? [];
    if (part) drawn.set(part, (has = []));
    else if (line === "}") has = undefined;
    else if (has && /^<<.+>>$/.test(line)) continue;
    else if (has) has.push(line.replace(/\(\)$/, ""));
    else if (calls) asks.push(...calls.split(", ").map((what): Step => [from!, to!, what]));
    else unknown(line);
  }
  return { drawn, asks };
}

function readSequence(lines: string[]) {
  const before: Step[] = [];
  const cases: Step[][] = [];
  let steps = before;
  for (const line of lines) {
    const [, from, to, what] = /^(\w+)--?>>(\w+): (.+)$/.exec(line) ?? [];
    if (what) steps.push([from!, to!, what]);
    else if (/^(alt|else) /.test(line)) cases.push((steps = [...before]));
    else if (line !== "end" && !line.startsWith("participant ")) unknown(line);
  }
  return cases;
}
