// Another server asked, for a source: only at a public address, never the server's own, or its network's; and at the address
// it found public, not one its name answers when asked again.
import { BlockList, isIP } from "node:net";

import type { Sent } from "../source-types.ts";
import { heldBack, type Kept } from "./credential-entry.ts";

/** What a fetch reaches the web with: the platform's, or a test's. */
export type Net = {
  fetch: (
    url: URL,
    init: {
      method?: "POST";
      body?: string;
      headers: Record<string, string>;
      tls?: { serverName: string };
      redirect: "error";
      signal: AbortSignal;
    },
  ) => Promise<Response>;
  lookup: (host: string) => Promise<{ address: string }[]>;
};
export const NET: Net = { fetch: (url, init) => fetch(url, init), lookup: (host) => Bun.dns.lookup(host) };

/** How long a fetch waits for its answer, and a post, whose service may think before it says anything. */
const WAIT = 10_000;
export const POST_WAIT = 120_000;
/** What Bun says of an address it couldn't connect to, before anything was sent: another of the host's is tried. */
const UNCONNECTED = new Set(["ECONNREFUSED", "ENETUNREACH", "EHOSTUNREACH", "EADDRNOTAVAIL", "FailedToOpenSocket"]);

/** Ask `url`, with a credential where one is given, which goes to its own host alone, over https; or post it `sent`. */
export async function ask(net: Net, url: unknown, kept?: Kept, sent?: Sent) {
  const at = typeof url === "string" && URL.canParse(url) ? new URL(url) : undefined;
  if (!at || (at.protocol !== "https:" && at.protocol !== "http:")) throw new Error("url is an http or https address");
  // some servers refuse what `fetch` says of itself (Bun's name and version)
  const headers: Record<string, string> = { "User-Agent": "catboat" };
  // a header is one by its name whatever its case: what is put later stands, and the credential's is the credential
  const put = (name: string, value: string) => {
    for (const had of Object.keys(headers)) if (had.toLowerCase() === name.toLowerCase()) delete headers[had];
    headers[name] = value;
  };
  for (const [name, value] of Object.entries(sent?.headers ?? {})) put(name, value);
  if (sent) put("Content-Type", "application/json");
  if (kept) {
    const held = heldBack(kept, at, !!sent);
    if (held) throw new Error(held);
    if (kept.header) put(kept.header, kept.value!);
    else at.searchParams.set(kept.query!, kept.value!);
  }
  const host = at.hostname.replace(/^\[|\]$/g, "");
  const named = !isIP(host);
  const addresses = named ? (await net.lookup(host).catch(() => [])).map((a) => a.address) : [host];
  if (!addresses.length) throw new Error(`${at.hostname} can't be found`);
  if (!addresses.every(isPublic)) throw new Error(`${at.hostname} is not a public address`);
  if (named) put("Host", at.host);
  // a post that was sent and not answered may have been done
  const had = sent ? ": it may have had what was posted, and charged for it" : "";
  return {
    at,
    had,
    answer: await reached(net, at, addresses, { headers, had, body: sent?.body, name: named ? host : undefined }),
  };
}

/** What `at` answers at the first of its `addresses` that is reached (a host may say an IPv6 one first that this machine
 * can't reach), all within one wait. The address asked is one of those checked, as a name looked up again could answer a
 * private one: its `name` is what the certificate is checked against. What goes wrong is said by its host alone, as an
 * error may say the address, and that the credential. */
async function reached(
  net: Net,
  at: URL,
  addresses: string[],
  { headers, had, body, name }: { headers: Record<string, string>; had: string; body?: string; name?: string },
) {
  const wait = body === undefined ? WAIT : POST_WAIT;
  const signal = AbortSignal.timeout(wait);
  for (const address of addresses) {
    const to = new URL(at);
    if (name) to.hostname = address.includes(":") ? `[${address}]` : address;
    const answer = await net
      .fetch(to, {
        ...(body !== undefined && { method: "POST" as const, body }),
        headers,
        ...(name && { tls: { serverName: name } }),
        redirect: "error",
        signal,
      })
      .catch((e: Error & { code?: string }) => e);
    if (!(answer instanceof Error)) return answer;
    if (answer.name === "TimeoutError") throw new Error(`${at.host} didn't answer in ${wait / 1000} s${had}`);
    // the next is tried only where this one couldn't be connected to: one that was may have had what was sent (a post,
    // once an address), and answered otherwise than yes (a redirect, a certificate)
    if (!UNCONNECTED.has(answer.code ?? "")) throw new Error(`${at.host} couldn't be reached${had}`);
  }
  throw new Error(`${at.host} couldn't be reached`);
}

/** What isn't out on the internet: this machine, its network, a link's own, those for many, and those kept for a
 * network's own use or for examples in writing. */
const INSIDE = new BlockList();
for (const [address, bits] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["168.63.129.16", 32], // the machine an Azure server runs on, to that server
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 3],
] as const) {
  INSIDE.addSubnet(address, bits, "ipv4");
  INSIDE.addSubnet(`64:ff9b::${address}`, 96 + bits, "ipv6"); // the same, reached by NAT64
}
for (const [address, bits] of [
  ["::", 96], // this machine, and an IPv4 address as it was once carried
  ["::ffff:0:0:0", 96], // one translated
  ["64:ff9b:1::", 48], // NAT64 within a network
  ["100::", 64], // discarded
  ["2001::", 32], // Teredo
  ["2001:db8::", 32], // examples in writing
  ["2002::", 16], // 6to4, which is retired
  ["fc00::", 7], // a network's own
  ["fe80::", 10], // a link's own
  ["fec0::", 10], // a site's own
  ["ff00::", 8], // for many
] as const)
  INSIDE.addSubnet(address, bits, "ipv6");

/** Whether an address is out on the internet. An IPv4 one mapped in an IPv6 one (`::ffff:…`) is judged as itself. */
export function isPublic(address: string) {
  const kind = isIP(address);
  return kind !== 0 && !INSIDE.check(address, kind === 6 ? "ipv6" : "ipv4");
}
