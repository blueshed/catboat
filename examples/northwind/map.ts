// The map of Northwind's docs on catboat: their routes, who reads and writes each, and its rules in a line. Placed by hand.
// `bun examples/northwind/map.ts` writes map.svg beside it.

const W = 1700;
const H = 1120;
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

// who, by how far they reach down the ReportsTo tree
const who = {
  vp: { label: "VP", colour: "#3060c0" },
  mgr: { label: "manager", colour: "#b35c00" },
  rep: { label: "rep", colour: "#2e7d32" },
  cust: { label: "customer", colour: "#7b3fc4" },
  agent: { label: "agent", colour: "#5f6670" },
} as const;
type Who = keyof typeof who;
type Chip = [Who, "w" | "r"];

const out: string[] = [];
const text = (x: number, y: number, s: string, cls: string, anchor = "start") =>
  out.push(`<text x="${x}" y="${y}" class="${cls}" text-anchor="${anchor}">${esc(s)}</text>`);

function chip(x: number, y: number, [k, how]: Chip) {
  const { label, colour } = who[k];
  const w = label.length * 6.4 + 16;
  const fill = how === "w" ? colour : "#fff";
  const ink = how === "w" ? "#fff" : colour;
  out.push(
    `<rect x="${x}" y="${y}" width="${w}" height="18" rx="9" fill="${fill}" stroke="${colour}" stroke-width="1.5"/>`,
  );
  text(x + w / 2, y + 13, label, "chip", "middle");
  out[out.length - 1] = out[out.length - 1]!.replace('class="chip"', `class="chip" style="fill: ${ink}"`);
  return w;
}

// a doc: its route, what it is, its kinds, who reads (ring) or writes (filled), its rules
const BW = 240;
const BH = 190;
function doc(x: number, y: number, d: { route: string; is: string; kinds: string; chips: Chip[]; rules: string[] }) {
  out.push(
    `<rect x="${x}" y="${y}" width="${BW}" height="${BH}" rx="8" class="box"/>`,
    `<path d="M${x} ${y + 8} a8 8 0 0 1 8 -8 h${BW - 16} a8 8 0 0 1 8 8 v22 h-${BW} z" class="head"/>`,
  );
  text(x + 12, y + 20, d.route, "route");
  text(x + 12, y + 50, d.is, "is");
  text(x + 12, y + 70, d.kinds, "kinds");
  let cx = x + 12;
  for (const c of d.chips) cx += chip(cx, y + 84, c) + 6;
  d.rules.forEach((r, i) => text(x + 12, y + 126 + i * 16, r, "rule"));
}

// an arrow along an axis: the line stops at the back of its head, and the head touches the box
function arrow(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  label: string[],
  side: "above" | "right" | "left" = "above",
) {
  const L = 11;
  const hw = 5.5;
  const dx = Math.sign(x2 - x1);
  const dy = Math.sign(y2 - y1);
  const bx = x2 - dx * L;
  const by = y2 - dy * L;
  out.push(`<line x1="${x1}" y1="${y1}" x2="${bx}" y2="${by}" class="link"/>`);
  const px = -dy * hw;
  const py = dx * hw;
  out.push(`<path d="M${x2} ${y2} L${bx + px} ${by + py} L${bx - px} ${by - py} z" class="linkhead"/>`);
  if (side === "above") {
    const mx = (x1 + x2) / 2;
    label.forEach((s, i) => text(mx, Math.min(y1, y2) - 8 - (label.length - 1 - i) * 13, s, "linklabel", "middle"));
  } else {
    const my = (y1 + y2) / 2 - (label.length - 1) * 6.5 + 4;
    const lx = side === "right" ? x1 + 8 : x1 - 8;
    label.forEach((s, i) => text(lx, my + i * 13, s, "linklabel", side === "right" ? "start" : "end"));
  }
}

// ---- title
text(30, 42, "Northwind on catboat: the docs and their routes", "title");
text(
  30,
  66,
  "A route is #/ and a doc's name. A box is a doc; an arrow is a link a visitor follows; a chip is who reads it (ring) or writes it (filled).",
  "sub",
);

// ---- who: the ReportsTo tree
const P = { x: 30, y: 120, w: 360 };
out.push(`<rect x="${P.x}" y="${P.y}" width="${P.w}" height="720" rx="10" class="panel"/>`);
text(P.x + 16, P.y + 28, "Who: the ReportsTo tree", "h2");
text(P.x + 16, P.y + 46, "nine employees; a member is one of them, by name", "is");

type Node = [string, string, Who, number];
const tree: Node[] = [
  ["Andrew Fuller", "Vice President, Sales", "vp", 0],
  ["Nancy Davolio", "Sales Representative", "rep", 1],
  ["Janet Leverling", "Sales Representative", "rep", 1],
  ["Margaret Peacock", "Sales Representative", "rep", 1],
  ["Laura Callahan", "Inside Sales Coordinator", "rep", 1],
  ["Steven Buchanan", "Sales Manager", "mgr", 1],
  ["Michael Suyama", "Sales Representative", "rep", 2],
  ["Robert King", "Sales Representative", "rep", 2],
  ["Anne Dodsworth", "Sales Representative", "rep", 2],
];
const top = P.y + 66;
const step = 42;
const nodeX = (d: number) => P.x + 20 + d * 30;
// the tree's lines, drawn first: each child hangs from its parent's left edge
const parentOf = (i: number) => {
  for (let j = i - 1; j >= 0; j--) if (tree[j]![3] < tree[i]![3]) return j;
  return -1;
};
tree.forEach((n, i) => {
  const p = parentOf(i);
  if (p < 0) return;
  const x = nodeX(tree[p]![3]) + 12;
  const y0 = top + p * step + 32;
  const y = top + i * step + 16;
  out.push(`<path d="M${x} ${y0} V${y} H${nodeX(n[3])}" class="tree"/>`);
});
tree.forEach(([name, title, k, depth], i) => {
  const x = nodeX(depth);
  const y = top + i * step;
  const w = P.w - 40 - depth * 30;
  out.push(
    `<rect x="${x}" y="${y}" width="${w}" height="32" rx="6" fill="#fff" stroke="${who[k].colour}" stroke-width="1.5"/>`,
  );
  out.push(`<rect x="${x}" y="${y}" width="6" height="32" rx="3" fill="${who[k].colour}"/>`);
  text(x + 14, y + 14, name, "name");
  text(x + 14, y + 27, title, "title2");
});

let ry = top + tree.length * step + 14;
out.push(`<rect x="${P.x + 16}" y="${ry}" width="${P.w - 32}" height="104" rx="6" class="rulebox"/>`);
text(P.x + 28, ry + 22, "The rule, in one sentence", "h3");
text(P.x + 28, ry + 42, "You see the orders taken by you", "say");
text(P.x + 28, ry + 60, "or by anyone below you.", "say");
text(P.x + 28, ry + 82, "a view of its own, sees (who, employee), read by", "rule");
text(P.x + 28, ry + 96, "orders, order, customer, sales, employees, employee", "rule");

ry += 122;
const other = (y: number, k: Who, name: string, lines: string[]) => {
  const x = P.x + 20;
  const w = P.w - 40;
  out.push(
    `<rect x="${x}" y="${y}" width="${w}" height="62" rx="6" fill="#fff" stroke="${who[k].colour}" stroke-width="1.5" stroke-dasharray="${k === "agent" ? "4 3" : "0"}"/>`,
  );
  out.push(`<rect x="${x}" y="${y}" width="6" height="62" rx="3" fill="${who[k].colour}"/>`);
  text(x + 14, y + 17, name, "name");
  lines.forEach((s, i) => text(x + 14, y + 34 + i * 14, s, "rule"));
};
other(ry, "cust", "A customer's link", ["/customer?link=…, with no account:", "their own company and its orders"]);
other(ry + 74, "agent", "An agent at the door", [
  "acts as whoever made its link: reads and writes as",
  "they may, but gives no link and invites nobody",
]);

// ---- the docs: the order in the middle, what it links to around it
const cx = [440, 770, 1100, 1430];
const cy = [120, 380, 640, 900];

doc(cx[0]!, cy[0]!, {
  route: "#/sales",
  is: "sums by person and month",
  kinds: "a-sum",
  chips: [
    ["vp", "r"],
    ["mgr", "r"],
    ["rep", "r"],
  ],
  rules: ["rows: you and those below you", "a sum is read and heard,", "never written"],
});
doc(cx[1]!, cy[0]!, {
  route: "#/employee/5",
  is: "one of us, and who reports to them",
  kinds: "the-employee · a-report",
  chips: [
    ["vp", "w"],
    ["mgr", "r"],
    ["rep", "r"],
  ],
  rules: ["read by them and those above", "who reports to whom is the VP's", "their boss a link only for those above"],
});
doc(cx[2]!, cy[0]!, {
  route: "employees",
  is: "whose orders I see, down the tree",
  kinds: "an-employee",
  chips: [
    ["vp", "r"],
    ["mgr", "r"],
    ["rep", "r"],
  ],
  rules: ["how many orders each of them sees", "pick one to see the lists as they do"],
});
doc(cx[3]!, cy[0]!, {
  route: "members",
  is: "who's in, and links for agents",
  kinds: "a-member · a-link",
  chips: [
    ["vp", "w"],
    ["mgr", "w"],
    ["rep", "w"],
  ],
  rules: ["a member is an employee, by name,", "invited by someone above them,", "and keeps that name"],
});

doc(cx[0]!, cy[1]!, {
  route: "#/orders",
  is: "the orders I may see, newest first",
  kinds: "an-order",
  chips: [
    ["vp", "w"],
    ["mgr", "w"],
    ["rep", "w"],
  ],
  rules: ["add one: it is taken by you", "you see them by the rule"],
});
doc(cx[1]!, cy[1]!, {
  route: "#/order/10248",
  is: "one order: its head and its lines",
  kinds: "the-order · an-order-line",
  chips: [
    ["vp", "w"],
    ["mgr", "w"],
    ["rep", "w"],
    ["cust", "r"],
  ],
  rules: [
    "edited until it ships, then only read",
    "ships with a line and a shipper",
    "a discontinued product isn't sold",
  ],
});
doc(cx[2]!, cy[1]!, {
  route: "#/product/11",
  is: "one product and its supplier",
  kinds: "the-product",
  chips: [
    ["vp", "w"],
    ["mgr", "w"],
    ["rep", "r"],
  ],
  rules: ["VP and manager set its price, stock", "and supplier, and discontinue it"],
});
doc(cx[3]!, cy[1]!, {
  route: "#/supplier/5",
  is: "one supplier, what they supply",
  kinds: "the-supplier · a-product",
  chips: [
    ["vp", "w"],
    ["mgr", "w"],
    ["rep", "r"],
  ],
  rules: ["VP and manager keep it"],
});

doc(cx[0]!, cy[2]!, {
  route: "#/customers",
  is: "the companies we sell to",
  kinds: "a-customer",
  chips: [
    ["vp", "w"],
    ["mgr", "w"],
    ["rep", "w"],
  ],
  rules: ["any of us adds one, by a code of", "five letters and a name"],
});
doc(cx[1]!, cy[2]!, {
  route: "#/customer/VINET",
  is: "one customer and their orders",
  kinds: "the-customer · an-order",
  chips: [
    ["vp", "w"],
    ["mgr", "w"],
    ["rep", "w"],
  ],
  rules: ["its orders: those you may see", "its own link is ours to give"],
});
doc(cx[2]!, cy[2]!, {
  route: "#/products",
  is: "each product, in its category",
  kinds: "a-category · a-product",
  chips: [
    ["vp", "w"],
    ["mgr", "w"],
    ["rep", "r"],
  ],
  rules: ["VP and manager add products"],
});
doc(cx[3]!, cy[2]!, {
  route: "#/suppliers",
  is: "the companies we buy from",
  kinds: "a-supplier",
  chips: [
    ["vp", "w"],
    ["mgr", "w"],
    ["rep", "r"],
  ],
  rules: ["VP and manager add suppliers"],
});

doc(cx[0]!, cy[3]!, {
  route: "instructions",
  is: "what an agent at the door is told",
  kinds: "a-word",
  chips: [
    ["vp", "r"],
    ["mgr", "r"],
    ["rep", "r"],
  ],
  rules: ["whom it works for, what they see", "and may do; northwind.md after it"],
});

doc(cx[1]!, cy[3]!, {
  route: "#/customer",
  is: "a customer's own page, by their link",
  kinds: "the-customer · an-order",
  chips: [["cust", "w"]],
  rules: ["all their orders, each to open", "they keep their details,", "but not the name"],
});

// how a page opens them
{
  const x = cx[2]!;
  const y = cy[3]!;
  out.push(`<rect x="${x}" y="${y}" width="${cx[3]! + BW - x}" height="${BH}" rx="8" class="routerbox"/>`);
  text(x + 12, y + 24, "How a page opens a doc", "h3");
  text(x + 12, y + 46, "catboat/route", "kinds");
  [
    "Each thing is drawn by the element its kind names, so a doc chooses its components,",
    "and there is no table of routes. A thing's own doc opens beside its list, both live.",
    "Where the address names no doc, the staff's page opens orders, and a customer's customer.",
    "Three docs have no route: employees is over the lists, members in the avatar, and",
    "instructions at the door.",
  ].forEach((s, i) => text(x + 12, y + 74 + i * 20, s, "rule"));
}

// ---- the links a visitor follows
const R = (c: number) => cx[c]! + BW;
const mid = (r: number) => cy[r]! + BH / 2;
arrow(R(0), mid(0), cx[1]!, mid(0), ["a row's", "person"]);
arrow(R(0), mid(1), cx[1]!, mid(1), ["opens"]);
arrow(R(1), mid(1), cx[2]!, mid(1), ["a line's", "product"]);
arrow(R(2), mid(1) - 22, cx[3]!, mid(1) - 22, ["supplied by"]);
arrow(cx[3]!, mid(1) + 22, R(2), mid(1) + 22, []);
text((R(2) + cx[3]!) / 2, mid(1) + 40, "supplies", "linklabel", "middle");
arrow(R(0), mid(2), cx[1]!, mid(2), ["opens"]);
// up and down between the rows
const bot = (r: number) => cy[r]! + BH;
arrow(cx[1]! + 120, cy[1]!, cx[1]! + 120, bot(0), ["taken by"], "right");
arrow(cx[1]! + 90, bot(1), cx[1]! + 90, cy[2]!, ["for"], "left");
arrow(cx[1]! + 150, cy[2]!, cx[1]! + 150, bot(1), ["its orders"], "right");
arrow(cx[2]! + 120, cy[2]!, cx[2]! + 120, bot(1), ["opens"], "right");
arrow(cx[3]! + 120, cy[2]!, cx[3]! + 120, bot(1), ["opens"], "right");

// ---- the key
{
  const y = cy[3]!;
  out.push(`<rect x="${P.x}" y="${y}" width="${P.w}" height="${BH}" rx="10" class="panel"/>`);
  text(P.x + 16, y + 28, "Key", "h2");
  let x = P.x + 16;
  x += chip(x, y + 44, ["rep", "w"]) + 8;
  text(x, y + 57, "writes", "rule");
  x += 56;
  x += chip(x, y + 44, ["rep", "r"]) + 8;
  text(x, y + 57, "reads only", "rule");
  [
    "VP: reports to no one",
    "manager: someone reports to them",
    "rep: nobody does",
    "customer: comes in by their own link",
  ].forEach((s, i) => text(P.x + 16, y + 92 + i * 20, s, "rule"));
}

const css = `
text { font-family: system-ui, -apple-system, sans-serif; fill: #1b1e23; }
.title { font-size: 24px; font-weight: 700; }
.sub { font-size: 13.5px; fill: #3d424a; }
.h2 { font-size: 16px; font-weight: 700; }
.h3 { font-size: 14px; font-weight: 700; }
.panel { fill: #f6f5f2; stroke: #d8d5cf; }
.rulebox { fill: #fff; stroke: #1b1e23; stroke-width: 1.5; }
.routerbox { fill: #fff; stroke: #1b1e23; stroke-width: 1.5; stroke-dasharray: 6 4; }
.box { fill: #fff; stroke: #1b1e23; stroke-width: 1.5; }
.head { fill: #1b1e23; }
.route { font-family: ui-monospace, Menlo, monospace; font-size: 14px; font-weight: 700; fill: #fff; }
.is { font-size: 12.5px; fill: #3d424a; }
.kinds { font-family: ui-monospace, Menlo, monospace; font-size: 11.5px; fill: #1b1e23; }
.chip { font-size: 10.5px; font-weight: 700; }
.rule { font-size: 11.5px; fill: #3d424a; }
.say { font-size: 14px; font-weight: 600; }
.name { font-size: 12.5px; font-weight: 700; }
.title2 { font-size: 10.5px; fill: #5f6670; }
.tree { fill: none; stroke: #b9b5ad; stroke-width: 1.5; }
.link { stroke: #1b1e23; stroke-width: 2; }
.linkhead { fill: #1b1e23; }
.linklabel { font-size: 11px; fill: #3d424a; font-style: italic; }
`;

await Bun.write(
  `${import.meta.dir}/map.svg`,
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">
<style>${css}</style>
<rect width="${W}" height="${H}" fill="#fcfbf9"/>
${out.join("\n")}
</svg>
`,
);
