// A credential as a member gives it, or as a needs file says it is needed: its name, where it goes, and whether it may post.
// One that can't be is refused with why.

/** A credential as it is kept, with its value opened: null where this server can't open it. */
export type Credential = CredentialPlace & { value: string | null; posts: boolean };
/** Where a credential goes: to its host, in a header there or in a query parameter. */
type CredentialPlace = { name: string; host: string; header: string | null; query: string | null };

const NAME = /^[\w-]{1,40}$/;
const HEADER_NAME = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;
const LONGEST_VALUE = 4096;

/** The headers that the server writes itself, of what it sends and to whom. No credential goes in one, and no post gives
 * one. */
export const SERVER_HEADERS = /^(host|content-type|content-length|connection|transfer-encoding)$/i;

const isHost = (host: string) => URL.canParse(`https://${host}`) && new URL(`https://${host}`).hostname === host;

/** Read where a credential goes, or throw why it can't go there. */
export function credentialPlace(name: unknown, { host, header, query }: Record<string, unknown>): CredentialPlace {
  if (typeof name !== "string" || !NAME.test(name)) throw new Error("a credential's name is letters, digits, - or _");
  if (typeof host !== "string" || !isHost(host)) throw new Error("host is a host's name, as api.example.com");
  if ((header === undefined) === (query === undefined)) throw new Error("a credential goes in a header or a query");
  if (header !== undefined && (typeof header !== "string" || !HEADER_NAME.test(header)))
    throw new Error("header is a header's name, as Authorization");
  if (typeof header === "string" && SERVER_HEADERS.test(header))
    throw new Error(`${header} is said by the server, of what it sends: a credential goes in another header`);
  if (query !== undefined && (typeof query !== "string" || !query)) throw new Error("query is a parameter's name");
  return { name, host, header: header ?? null, query: query ?? null };
}

/** Read a credential as it is given, or throw why it can't be. With no value it keeps the value of the one that `findKept`
 * has by that name, and only its place changes. A new host needs the value given again, so that a value goes only where it
 * was given for. */
export function readCredential(
  name: unknown,
  given: unknown,
  findKept?: (name: string) => Credential | null,
): Credential {
  const { value, posts = false, ...where } = (given ?? {}) as Record<string, unknown>;
  if (Object.keys(where).some((key) => !["host", "header", "query"].includes(key)))
    throw new Error("a credential is { host, header or query, value, posts? }");
  if (typeof posts !== "boolean") throw new Error("posts is true or false: whether it may post");
  const place = credentialPlace(name, where);
  if (value === undefined || value === "") return { ...place, posts, value: keptValue(place, findKept?.(place.name)) };
  if (typeof value !== "string") throw new Error("value is the credential, in words");
  if (value.length > LONGEST_VALUE) throw new Error(`value is longer than ${LONGEST_VALUE} characters`);
  return { ...place, posts, value };
}

function keptValue({ name, host }: CredentialPlace, kept?: Credential | null) {
  if (!kept) throw new Error("value is empty: give the credential, as its service gave it");
  if (kept.host !== host) throw new Error(`${name}'s value was given for ${kept.host}: give it again for ${host}`);
  return kept.value;
}

/** Why a credential isn't sent to `url`, if it isn't: its member hasn't said it may post, or it is kept for another host, or
 * the address isn't https, or this server can't open it. */
export function whyWithheld({ name, host, posts, value }: Credential, url: URL, isPost: boolean) {
  if (isPost && !posts) return `${name} may not post: say it may, in Credentials at your page`;
  if (url.protocol !== "https:" || url.hostname !== host) return `${name} goes only to https://${host}`;
  if (value === null) return `${name} can't be opened with this server's LINK_KEY: give it again`;
}
