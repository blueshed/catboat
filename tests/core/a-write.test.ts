// `catboat/a-write`, in happy-dom, with no server: how one audit trail entry renders for humans, agents, and guests.
import { afterAll, beforeAll, expect, test } from "bun:test";

import { enter, leave, part } from "../dom.ts";

beforeAll(async () => {
  enter("http://localhost/");
  await import("catboat/a-write");
});
afterAll(leave);

test("renders human, agent link, agent member, guest, remove, and fields edge cases", async () => {
  document.body.innerHTML = `
    <a-write id="human" key="1" at="2026-12-13T23:16:05Z" who="1" by="Peter" colour="1" op="add" doc="list/1" kind="an-item" fields='{"text":"bread"}'></a-write>
    <a-write id="via" key="2" at="2026-12-13T23:17:00Z" who="agent/3" by="Peter" via="Writer" colour="1" op="edit" doc="list/1" kind="an-item" target="2" fields='{}'></a-write>
    <a-write id="bot" key="3" at="not-a-date" who="4" by="Bot" via="Bot" colour="4" op="remove" doc="list/1" kind="an-item" target="2"></a-write>
    <a-write id="guest" key="4" who="customer/ALFKI" op="custom" doc="order/1" kind="a-line" fields="not-json"></a-write>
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

  // agent-member remove (no fields, shows "agent" badge instead of "via Bot"; non-date at falls back raw)
  expect([
    part(bot, "kind").getAttribute("aria-label"),
    part(bot, "who").textContent,
    part(bot, "via").textContent,
    part(bot, "at").textContent,
    part(bot, "op").textContent,
    part(bot, "fields").hidden,
  ]).toEqual(["Agent", "Bot", "agent", "not-a-date", "removed", true]);

  // guest with no `by`, no `at`, custom op, and non-JSON fields fallback
  expect([
    part(guest, "who").textContent,
    part(guest, "at").textContent,
    part(guest, "op").textContent,
    part(guest, "preview").textContent,
    part(guest, "lines").textContent,
  ]).toEqual(["customer/ALFKI", "", "custom", "not-json", "not-json"]);
});
