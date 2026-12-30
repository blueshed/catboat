// Which addresses are out on the internet, and which are this machine's or its network's own.
import { BlockList, isIP } from "node:net";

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
