// What an agent is told about an app, by its tool `read_instructions`: first how to use the MCP endpoint (`door.md`), then what
// the app says of itself. Longer references are only listed there, each to be read by its name.
import type { Catboat } from "../../runtime/loop.ts";
import type { Who } from "../../store/store.ts";
import compute from "../compute/compute.md" with { type: "text" };
import door from "./door.md" with { type: "text" };

/** What an app tells every agent: words; or words and references (`named`), each a document in Markdown whose `#` heading is
 * how it is listed. */
export type Instructions = string | { instructions: string; named: Record<string, string> };

/** What an app is set up with, which `briefing` makes into its `Instructions` at the start: those; or a function that gives them, told
 * whether the app keeps compute; or `true`, for an app that has nothing of its own to say. */
export type Briefing = true | Instructions | ((compute: boolean) => Instructions);

/** The instructions an app is set up with, and the reference for compute where the app keeps it (`keeps`). */
export function briefing(told: Briefing, keeps: boolean): Instructions {
  const words = told === true ? "" : typeof told === "function" ? told(keeps) : told;
  if (!keeps) return words;
  const { instructions, named } = typeof words === "string" ? { instructions: words, named: {} } : words;
  return { instructions, named: { ...named, compute } };
}

/** An app's instructions, as `appInstructions` makes them. */
export type AppInstructions = ReturnType<typeof appInstructions>;

/** An app's instructions, to be read by its agents. */
export function appInstructions(words: string, named: Record<string, string>) {
  const list = Object.entries(named).map(([name, text]) => {
    const heading = /^# (.+)$/m.exec(text)?.[1];
    if (!heading) throw new Error(`a reference is listed by its # heading, and ${name} has none`);
    return `- \`${name}\`: ${heading}`;
  });
  const references = new Map(Object.entries(named));

  /** The reference of this name; or, with no name, everything an agent should know first. */
  async function read(app: Catboat, who: Who, name: unknown) {
    // some agents send null or "" for an argument they leave out
    return name == null || name === "" ? overview(app, who) : reference(name);
  }

  function reference(name: unknown) {
    if (typeof name !== "string") throw new Error("read_instructions takes a name as its list says it, in words");
    const text = references.get(name);
    if (text) return text;
    const names = [...references.keys()].join(", ") || "none";
    throw new Error(
      `no instructions called ${name}: read_instructions names ${names}; without a name it says how this app works`,
    );
  }

  /** How the endpoint is used, and then what this app says: to this member's agents (its `instructions` doc), in its
   * assemblies, and to every agent. */
  async function overview(app: Catboat, who: Who) {
    const forMember = (await app.read(who, "instructions")).map((thing) => textIn(thing, "text"));
    // the doc `code` has the files of the assemblies that are live, and one of words (`*.md`) is `a-word` there
    const inAssemblies = (await app.hasAssembliesFor(who))
      ? (await app.read(who, "code"))
          .filter((thing) => thing.kind === "a-word")
          .map((thing) => textIn(thing, "code")?.trim())
      : [];
    const listed =
      list.length &&
      `Each of these is read by its name (\`read_instructions\` with \`{"name": "…"}\`):\n\n${list.join("\n")}`;
    const said = [...forMember, ...inAssemblies, words, listed].filter(Boolean).join("\n\n");
    if (!said) return door;
    const heading = said.startsWith("## ") ? "" : "## This app\n\n";
    return `${door}\n${heading}${said}\n`;
  }

  return { read };
}

/** The text in one of a thing's fields. */
const textIn = ({ fields }: { fields: object | null }, field: string) =>
  (fields as Record<string, string | undefined> | null)?.[field];
