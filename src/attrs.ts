// One mapping from a thing's id and body to its element's attributes, used on the server and in the page.
export function attrs(id: string | number, body: Record<string, unknown> | null): [string, string][] {
  const out: [string, string][] = [["key", String(id)]];
  for (const [name, value] of Object.entries(body ?? {}))
    if (name !== "key" && value != null) out.push([name, String(value)]);
  return out;
}
