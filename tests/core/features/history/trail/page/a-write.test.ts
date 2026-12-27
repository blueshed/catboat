// `catboat/a-write`, in happy-dom, with no server: how one audit trail entry renders for humans, agents, and guests.
import { afterAll, beforeAll, expect, test } from "bun:test";

import { enter, leave, part } from "../../../../../dom.ts";

beforeAll(async () => {
  enter("http://localhost/");
  await import("catboat/a-write");
});
afterAll(leave);

test("an entry says who wrote, by which hand, what they did, when, and the fields or the steps they sent", async () => {
  document.body.innerHTML = `
    <a-write id="human" key="1" data-at="2026-12-13T23:16:05Z" data-who="1" data-by="Peter" data-colour="1" data-op="add" data-doc="list/1" data-kind="an-item" data-fields='{"text":"bread"}'></a-write>
    <a-write id="via" key="2" data-at="2026-12-13T23:17:00Z" data-who="agent/3" data-by="Peter" data-via="Writer" data-colour="1" data-op="edit" data-doc="list/1" data-kind="an-item" data-target="2" data-fields='{}'></a-write>
    <a-write id="bot" key="3" data-at="2026-12-13T23:18:00Z" data-who="4" data-by="Bot" data-via="Bot" data-colour="4" data-op="remove" data-doc="list/1" data-kind="an-item" data-target="2"></a-write>
    <a-write id="guest" key="4" data-at="2026-12-13T23:19:00Z" data-who="customer/ALFKI" data-op="edit" data-doc="order/1" data-kind="a-line" data-target="1" data-fields='[{"op":"test","path":"/quantity","value":1},{"op":"replace","path":"/note/words","value":"soon"}]'></a-write>
  `;
  await Promise.resolve();
  const [human, via, bot, guest] = ["human", "via", "bot", "guest"].map((id) => document.getElementById(id)!);
  const local = new Date("2026-12-13T23:16:05Z").toLocaleString(undefined, { dateStyle: "short", timeStyle: "short" });

  // human add with fields (formatted in reader's local clock; title & datetime keep ISO UTC)
  expect([
    part(human, "kind").getAttribute("aria-label"),
    part(human, "who").textContent,
    part(human, "via").hidden,
    part(human, "at").textContent,
    part(human, "at").getAttribute("title"),
    part(human, "op").textContent,
    part(human, "target").textContent,
    part(human, "fields").hidden,
    part(human, "preview").textContent,
    part(human, "lines").textContent,
  ]).toEqual([
    "Person",
    "Peter",
    true,
    local,
    "2026-12-13T23:16:05Z",
    "added",
    "an-item in list/1",
    false,
    "text",
    '{\n  "text": "bread"\n}',
  ]);

  // member's agent link edit with target key and empty object fields
  expect([
    part(via, "kind").getAttribute("aria-label"),
    part(via, "who").textContent,
    part(via, "via").hidden,
    part(via, "via").textContent,
    part(via, "op").textContent,
    part(via, "target").textContent,
    part(via, "preview").textContent,
  ]).toEqual(["Agent", "Peter", false, "via Writer", "edited", "an-item #2 in list/1", "{}"]);

  // agent-member remove (no fields, shows "agent" badge instead of "via Bot")
  expect([
    part(bot, "kind").getAttribute("aria-label"),
    part(bot, "who").textContent,
    part(bot, "via").textContent,
    part(bot, "op").textContent,
    part(bot, "fields").hidden,
  ]).toEqual(["Agent", "Bot", "agent", "removed", true]);

  // guest with no `by`; a patch is named by the places its steps change, not by their numbers
  expect([
    part(guest, "who").textContent,
    part(guest, "via").hidden,
    part(guest, "op").textContent,
    part(guest, "preview").textContent,
    JSON.parse(part(guest, "lines").textContent),
  ]).toEqual([
    "customer/ALFKI",
    true,
    "edited",
    "quantity, note/words",
    [
      { op: "test", path: "/quantity", value: 1 },
      { op: "replace", path: "/note/words", value: "soon" },
    ],
  ]);
});
