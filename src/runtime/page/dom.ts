import type { Soon } from "../../store/step.ts";
// The DOM (docs/spec.md, runtime 4), as the server draws it: each `<catboat-doc>` of a page filled with an element for each
// thing in its doc. A browser draws a thing by the same mapping (`attrs.ts`).
import type { Thing } from "../read/json.ts";
import type { Whole } from "../read/parts.ts";
import { attrs, element, split } from "./attrs.ts";

/** A thing as HTML, with the things in it. A kind that is no element's name isn't drawn. */
function html({ kind, key, fields }: Thing): string {
  if (!element(kind)) return "";
  const { own, inside } = split(fields);
  const attributes = attrs(key, own).map(([name, value]) => ` ${name}="${Bun.escapeHTML(value)}"`);
  return `<${kind}${attributes.join("")}>${inside.map(html).join("")}</${kind}>`;
}

/** A page with each of its docs filled in, as `read` gives it. `mark` is an attribute each doc is given. */
export const filled = (page: string, read: (doc: string) => Soon<Whole> | undefined, mark?: string) =>
  new HTMLRewriter()
    .on("catboat-doc", {
      async element(el) {
        if (mark) el.setAttribute(mark, "");
        const now = await read(el.getAttribute("doc") ?? "");
        if (!now) return;
        el.setAttribute("rev", now.rev);
        el.setInnerContent(now.top.map(html).join(""), { html: true });
      },
    })
    .transform(new Response(page))
    .text();
