// Asks another server something for a member's source. A member writes the address, so it could be one that only this server
// can reach. So a request goes only to a public address, and to the very one that was found public: a name looked up a
// second time could answer a private one.
import { BlockList, isIP } from "node:net";

import { type Credential, type PostBody, whyWithheld } from "../cells/source-entry.ts";

/** What a request reaches the network with: the platform's, or a test's. */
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

/** How long a fetch waits for its answer; and a post, whose service may think before it says anything. */
const FETCH_WAIT = 10_000;
export const POST_WAIT = 120_000;

/** The errors Bun gives where it couldn't connect, so that nothing was sent. */
const NOT_CONNECTED = new Set(["ECONNREFUSED", "ENETUNREACH", "EHOSTUNREACH", "EADDRNOTAVAIL", "FailedToOpenSocket"]);

/** Fetch `url`, or post `post` to it, with a credential where one is given, which goes only where it may (`whyWithheld`).
 * Answers what came back and from which host; and, for a post, what to say if the rest of the answer fails to arrive, as the
 * service may have done what was asked. */
export async function askServer(net: Net, url: unknown, credential?: Credential, post?: PostBody) {
  const target = typeof url === "string" ? URL.parse(url) : null;
  if (!target || !/^https?:$/.test(target.protocol)) throw new Error("url is an http or https address");
  const headers = requestHeaders(post);
  if (credential) addCredential(credential, target, headers, !!post);

  const host = target.hostname.replace(/^\[|\]$/g, "");
  const isNamed = !isIP(host);
  const addresses = isNamed ? await addressesOf(net, host) : [host];
  if (!addresses.length) throw new Error(`${target.hostname} can't be found`);
  if (!addresses.every(isPublic)) throw new Error(`${target.hostname} is not a public address`);
  if (isNamed) setHeader(headers, "Host", target.host);

  const mayHaveArrived = post ? ": it may have had what was posted, and charged for it" : "";
  const request = { target, headers, body: post?.body, certificateName: isNamed ? host : undefined, mayHaveArrived };
  return { host: target.host, mayHaveArrived, answer: await askFirstReachable(net, addresses, request) };
}

function requestHeaders(post?: PostBody) {
  // some servers refuse what `fetch` calls itself (Bun's name and version)
  const headers: Record<string, string> = { "User-Agent": "catboat" };
  for (const [name, value] of Object.entries(post?.headers ?? {})) setHeader(headers, name, value);
  if (post) setHeader(headers, "Content-Type", "application/json");
  return headers;
}

/** Set a header in place of any that has its name in other letters, as `x-key` and `X-Key` are one header. */
function setHeader(headers: Record<string, string>, name: string, value: string) {
  for (const other of Object.keys(headers)) if (other.toLowerCase() === name.toLowerCase()) delete headers[other];
  headers[name] = value;
}

function addCredential(credential: Credential, target: URL, headers: Record<string, string>, isPost: boolean) {
  const why = whyWithheld(credential, target, isPost);
  if (why) throw new Error(why);
  if (credential.header) setHeader(headers, credential.header, credential.value!);
  else target.searchParams.set(credential.query!, credential.value!);
}

const addressesOf = async (net: Net, host: string) => (await net.lookup(host).catch(() => [])).map((a) => a.address);

type AskedRequest = {
  target: URL;
  headers: Record<string, string>;
  body?: string;
  certificateName?: string;
  mayHaveArrived: string;
};

/** What the first of these addresses that can be reached answers, all within one wait: a host may give an IPv6 address first
 * that this machine can't reach. The certificate is checked against the host's name, though the request goes to an address.
 * An error names the host alone, as the platform's own may repeat the address, and so a credential in it. */
async function askFirstReachable(
  net: Net,
  addresses: string[],
  { target, headers, body, certificateName, mayHaveArrived }: AskedRequest,
) {
  const wait = body === undefined ? FETCH_WAIT : POST_WAIT;
  const signal = AbortSignal.timeout(wait);
  for (const address of addresses) {
    const url = new URL(target);
    if (certificateName) url.hostname = address.includes(":") ? `[${address}]` : address;
    const answer = await net
      .fetch(url, {
        ...(body !== undefined && { method: "POST" as const, body }),
        headers,
        ...(certificateName && { tls: { serverName: certificateName } }),
        redirect: "error",
        signal,
      })
      .catch((e: Error & { code?: string }) => e);
    if (!(answer instanceof Error)) return answer;
    if (answer.name === "TimeoutError")
      throw new Error(`${target.host} didn't answer in ${wait / 1000} s${mayHaveArrived}`);
    // the next address is tried only where this one was never connected to: a server that was may have had the post, and a
    // redirect or a wrong certificate would be the same at the next
    if (!NOT_CONNECTED.has(answer.code ?? "")) throw new Error(`${target.host} couldn't be reached${mayHaveArrived}`);
  }
  throw new Error(`${target.host} couldn't be reached`);
}

// Which addresses are out on the internet, and which are this machine's or its network's own.

/** Every range that isn't out on the internet: this machine, its network, its link, many at once, and those kept for a
 * network's own use or for examples in writing. */
const PRIVATE = new BlockList();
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
  PRIVATE.addSubnet(address, bits, "ipv4");
  PRIVATE.addSubnet(`64:ff9b::${address}`, 96 + bits, "ipv6"); // the same, reached by NAT64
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
  PRIVATE.addSubnet(address, bits, "ipv6");

/** Whether an address is out on the internet. An IPv4 address written as an IPv6 one (`::ffff:…`) is judged as itself. */
export function isPublic(address: string) {
  const kind = isIP(address);
  return kind !== 0 && !PRIVATE.check(address, kind === 6 ? "ipv6" : "ipv4");
}
