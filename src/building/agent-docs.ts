// What an agent at an app's door is told of assemblies: what one is, and then each reference, asked for by its name. They are the
// same documents that an agent working in catboat's repository reads, so that there is one of each.
import elements from "../../.claude/skills/catboat/reference/elements.md" with { type: "text" };
import page from "../../.claude/skills/catboat/reference/page-and-routes.md" with { type: "text" };
import patterns from "../../.claude/skills/catboat/reference/patterns.md" with { type: "text" };
import query from "../../.claude/skills/catboat/reference/query.md" with { type: "text" };
import writes from "../../.claude/skills/catboat/reference/writes-and-rules.md" with { type: "text" };
import modelling from "../../.claude/skills/modelling-catboat/SKILL.md" with { type: "text" };
import needs from "../features/compute/needs/needs.md" with { type: "text" };
import type { Instructions } from "../features/door/mcp.ts";
import assembly from "./assemblies.md" with { type: "text" };

/** A document as the door gives it. An agent there has no files to open, so a link becomes its words alone, and what only the
 * repository's reader needs is left out: the frontmatter, the contents, and any paragraph that begins "In catboat's
 * repository, ". A document in some other shape is an error as the app starts, so that no agent is given a broken one. */
export function served(reference: string, name = "reference"): string {
  const text = reference
    .replaceAll("\r\n", "\n")
    .replace(/^---\n[\s\S]*?\n---\n+/, "")
    .replace(/^## Contents\n+(?:[ \t]*- \[.*\n+)+/m, "")
    .replace(/^In catboat's repository, [\s\S]*?(?:\n\n|(?![\s\S]))/gm, "")
    .replace(/^\n+/, "")
    .replace(/\n{3,}/g, "\n\n");
  const told = text
    .split(/(```[\s\S]*?```|~~~[\s\S]*?~~~)/g)
    .map((part, i) => {
      const isCode = i % 2 === 1;
      return isCode ? part : withoutLinks(part, name);
    })
    .join("");
  if (told.trimStart().startsWith("---")) throw new Error(`${name}: unclosed frontmatter`);
  if (/^## Contents\b/m.test(told)) throw new Error(`${name}: unstripped ## Contents`);
  if (/^In catboat's repository\b/m.test(told)) throw new Error(`${name}: unstripped repository paragraph`);
  return told;
}

/** Text with each link as its words alone. What is in backquotes is left as it is. */
function withoutLinks(text: string, name: string) {
  const told = text.replace(
    /(`[^`\n]+`)|!?\[((?:[^\]\n`]|`[^`\n]+`)+)\]\((?:[^()\s]|\([^()\s]*\))+\)/g,
    (_, code: string | undefined, words: string | undefined) => code ?? words!,
  );
  if (/\[[^\]\n]+\]\(/.test(told.replace(/`[^`\n]+`/g, ""))) throw new Error(`${name}: unstripped markdown link`);
  return told;
}

/** What an agent is told: what an assembly is, and the references by name. */
export const words = {
  instructions: served(assembly, "assemblies.md"),
  named: Object.fromEntries(
    Object.entries({ modelling, query, writes, elements, page, patterns, needs }).map(([name, text]) => [
      name,
      served(text, name),
    ]),
  ),
} satisfies Instructions;

const NO_COMPUTE = `## Compute is off here

This app keeps no cells. There are no docs called \`cells\`, \`credentials\` or \`needs\`, and a \`.needs.json\`, or a script that
imports \`catboat/the-cell\`, is refused. Keep what a member sets in a table, and what is worked out from it in a view.`;

/** The words as an app gives them, with or without compute. */
export function told(words: Exclude<Instructions, string>, compute: boolean): Instructions {
  if (compute) return words;
  const { needs: _, ...named } = words.named;
  return { instructions: `${words.instructions}\n\n${NO_COMPUTE}`, named };
}
