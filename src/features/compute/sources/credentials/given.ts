// A credential as a member gives it, or an assembly says it needs it: its name, where it goes, and whether it may post; or why it
// can't be so.

const isHost = (host: string) => URL.canParse(`https://${host}`) && new URL(`https://${host}`).hostname === host;

const NAME = /^[\w-]{1,40}$/;
const HEADER = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;
/** Headers the server says itself, of what it sends and to whom: no credential goes in one, and no post says one. */
export const SERVER_SAYS = /^(host|content-type|content-length|connection|transfer-encoding)$/i;

/** A credential as it is kept, its value opened. */
export type Kept = {
  name: string;
  host: string;
  header: string | null;
  query: string | null;
  value: string | null;
  posts: boolean;
};
/** Why a credential doesn't go to `at`, if it doesn't: posted with, where its member hasn't said it may be; to a host that
 * isn't its own, or not over https; or where it can't be opened. */
export const heldBack = ({ name, host, posts, value }: Kept, at: URL, post: boolean) =>
  post && !posts
    ? `${name} may not post: say it may, in Credentials at your page`
    : at.protocol !== "https:" || at.hostname !== host
      ? `${name} goes only to https://${host}`
      : value === null
        ? `${name} can't be opened with this server's LINK_KEY: give it again`
        : undefined;

/** Where a credential goes, by its name: its host, and a header or a query parameter there; or why it can't go. What a
 * member gives is held to it, and so is what an assembly says it needs (`src/features/compute/needs/needs.ts`). */
export function placed(name: unknown, { host, header, query }: Record<string, unknown>) {
  if (typeof name !== "string" || !NAME.test(name)) throw new Error("a credential's name is letters, digits, - or _");
  if (typeof host !== "string" || !isHost(host)) throw new Error("host is a host's name, as api.example.com");
  if ((header === undefined) === (query === undefined)) throw new Error("a credential goes in a header or a query");
  if (header !== undefined && (typeof header !== "string" || !HEADER.test(header)))
    throw new Error("header is a header's name, as Authorization");
  if (typeof header === "string" && SERVER_SAYS.test(header))
    throw new Error(`${header} is said by the server, of what it sends: a credential goes in another header`);
  if (query !== undefined && (typeof query !== "string" || !query)) throw new Error("query is a parameter's name");
  return { name, host, header: header ?? null, query: query ?? null };
}

/** A credential as it is given, or why it can't be: kept, or only tried. A value left out is the one kept by that name
 * (`was`), changed only in where it goes: one sent to another host is given again, so it goes only where it was given
 * for. */
export function given(name: unknown, said: unknown, was?: (name: string) => Kept | null): Kept {
  const { value, posts = false, ...where } = (said ?? {}) as Record<string, unknown>;
  if (Object.keys(where).some((k) => !["host", "header", "query"].includes(k)))
    throw new Error("a credential is { host, header or query, value, posts? }");
  if (typeof posts !== "boolean") throw new Error("posts is true or false: whether it may post");
  const place = { ...placed(name, where), posts };
  if (value === undefined || value === "") {
    const kept = was?.(place.name);
    if (!kept) throw new Error("value is empty: give the credential, as its service gave it");
    if (kept.host !== place.host)
      throw new Error(`${place.name}'s value was given for ${kept.host}: give it again for ${place.host}`);
    return { ...place, value: kept.value };
  }
  if (typeof value !== "string") throw new Error("value is the credential, in words");
  if (value.length > 4096) throw new Error("value is longer than 4096 characters");
  return { ...place, value };
}
