// The map of Northwind on catboat: its documents, their routes, who reads and writes each.
// A drawing for approval, placed by hand. `bun docs/northwind/map.ts` writes map.svg beside it.

const W = 1700;
const H = 1010;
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

// a document: its route, what it is, its kinds, who reads (ring) or writes (filled), its rules
const BW = 240;
const BH = 190;
function doc(
  x: number,
  y: number,
  d: { route: string; is: string; kinds: string; chips: Chip[]; rules: string[]; exists?: boolean },
) {
  out.push(
    `<rect x="${x}" y="${y}" width="${BW}" height="${BH}" rx="8" class="${d.exists ? "box exists" : "box"}"/>`,
    `<path d="M${x} ${y + 8} a8 8 0 0 1 8 -8 h${BW - 16} a8 8 0 0 1 8 8 v22 h-${BW} z" class="${d.exists ? "head exists" : "head"}"/>`,
  );
  text(x + 12, y + 20, d.route, "route");
  text(x + BW - 10, y + 19, d.exists ? "exists" : "new", "tag", "end");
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
text(30, 42, "Northwind on catboat: the documents and their routes", "title");
text(
  30,
  66,
  "A route is #/ and a document's name. A box is a document; an arrow is a link a visitor follows; a chip is who reads it (ring) or writes it (filled).",
  "sub",
);
text(30, 86, "A drawing for approval, 11 Dec 2026. Nothing here is built but what says exists.", "sub2");

// ---- who: the ReportsTo tree
const P = { x: 30, y: 120, w: 360 };
out.push(`<rect x="${P.x}" y="${P.y}" width="${P.w}" height="720" rx="10" class="panel"/>`);
text(P.x + 16, P.y + 28, "Who: the ReportsTo tree", "h2");
text(P.x + 16, P.y + 46, "nine employees, each a member", "is");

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
text(P.x + 28, ry + 82, "new: a view of its own, below (who, employee),", "rule");
text(P.x + 28, ry + 96, "read by orders, order, customer and sales", "rule");

ry += 122;
const other = (y: number, k: Who, name: string, lines: string[], exists: string) => {
  const x = P.x + 20;
  const w = P.w - 40;
  out.push(
    `<rect x="${x}" y="${y}" width="${w}" height="62" rx="6" fill="#fff" stroke="${who[k].colour}" stroke-width="1.5" stroke-dasharray="${k === "agent" ? "4 3" : "0"}"/>`,
  );
  out.push(`<rect x="${x}" y="${y}" width="6" height="62" rx="3" fill="${who[k].colour}"/>`);
  text(x + 14, y + 17, name, "name");
  text(x + w - 8, y + 17, exists, "tag exists", "end");
  lines.forEach((s, i) => text(x + 14, y + 34 + i * 14, s, "rule"));
};
other(
  ry,
  "cust",
  "A customer's link",
  ["carried, as the café's order link:", "sees their own company and its orders"],
  "exists",
);
other(
  ry + 74,
  "agent",
  "An agent at the door",
  ["stands for whoever made its link:", "reads and writes as they may"],
  "exists",
);

// ---- the documents: the order in the middle, what it links to around it
const cx = [440, 770, 1100, 1430];
const cy = [120, 380, 640];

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
  route: "the avatar",
  is: "who's in, and links for agents",
  kinds: "a-member · a-link",
  chips: [
    ["vp", "w"],
    ["mgr", "w"],
    ["rep", "w"],
  ],
  rules: ["catboat/members, as it is", "a member is an employee,", "by their name"],
  exists: true,
});

// the router, beside the documents it opens
{
  const x = cx[3]!;
  const y = cy[0]!;
  out.push(`<rect x="${x}" y="${y}" width="${BW}" height="${BH}" rx="8" class="routerbox"/>`);
  text(x + 12, y + 22, "The router", "h3");
  text(x + BW - 10, y + 21, "new", "tag", "end");
  text(x + 12, y + 46, "doc = location.hash.slice(2)", "kinds");
  text(x + 12, y + 70, "exists: <catboat-doc doc> closes", "rule");
  text(x + 12, y + 84, "the old and opens the new, on the", "rule");
  text(x + 12, y + 98, "same socket", "rule");
  text(x + 12, y + 122, "exists: each thing is an element", "rule");
  text(x + 12, y + 136, "named by its kind, so a document", "rule");
  text(x + 12, y + 150, "chooses its components:", "rule");
  text(x + 12, y + 164, "no table of routes", "rule");
}

doc(cx[0]!, cy[1]!, {
  route: "#/orders",
  is: "the orders I may see, newest first",
  kinds: "an-order",
  chips: [
    ["vp", "w"],
    ["mgr", "w"],
    ["rep", "w"],
  ],
  rules: ["add one: it is taken by you", "sees: by the rule"],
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
  rules: ["edited until it ships, then read", "check: no discontinued product", "on a line"],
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
  rules: ["VP and manager set its price", "and stock, and discontinue it"],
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
  is: "the 91 companies we sell to",
  kinds: "a-customer",
  chips: [
    ["vp", "w"],
    ["mgr", "w"],
    ["rep", "w"],
  ],
  rules: ["any of us adds a customer"],
});
doc(cx[1]!, cy[2]!, {
  route: "#/customer/VINET",
  is: "one customer and their orders",
  kinds: "the-customer · an-order",
  chips: [
    ["vp", "w"],
    ["mgr", "w"],
    ["rep", "w"],
    ["cust", "w"],
  ],
  rules: ["its orders: those you may see;", "the customer sees all theirs and", "keeps their own address"],
});
doc(cx[2]!, cy[2]!, {
  route: "#/products",
  is: "77 products in 8 categories",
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
  is: "the 29 suppliers",
  kinds: "a-supplier",
  chips: [
    ["vp", "w"],
    ["mgr", "w"],
    ["rep", "r"],
  ],
  rules: ["VP and manager add suppliers"],
});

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

// ---- the key, and what is still to be found out
{
  const y = 870;
  out.push(`<rect x="30" y="${y}" width="${W - 60}" height="116" rx="10" class="panel"/>`);
  text(48, y + 28, "Key", "h3");
  let x = 48;
  x += chip(x, y + 42, ["rep", "w"]) + 8;
  text(x, y + 55, "writes", "rule");
  x += 56;
  x += chip(x, y + 42, ["rep", "r"]) + 8;
  text(x, y + 55, "reads only", "rule");
  out.push(`<rect x="48" y="${y + 76}" width="22" height="13" rx="3" fill="#8a8f98"/>`);
  text(78, y + 86, "exists: in catboat today", "rule");
  out.push(`<rect x="48" y="${y + 93}" width="22" height="13" rx="3" fill="#1b1e23"/>`);
  text(78, y + 103, "new: to build for Northwind", "rule");

  const c2 = 420;
  text(c2, y + 28, "To measure", "h3");
  text(c2, y + 50, "After a write, each open document that reads what changed is asked again.", "rule");
  text(c2, y + 66, "Classic Northwind is 830 orders and 2,155 lines: the first test bigger", "rule");
  text(c2, y + 82, "than a few lists. Check the counts in the copy we load; ports differ.", "rule");

  const c3 = 1010;
  text(c3, y + 28, "Not on the map yet", "h3");
  text(c3, y + 50, "Shippers (6): a choice on the order, not a document of its own.", "rule");
  text(c3, y + 66, "Regions and territories (4, 53): on employee/5 when a story asks.", "rule");
  text(c3, y + 82, "Paths, not hashes: the server would need a wildcard route to its", "rule");
  text(c3, y + 98, "one page. Hashes need nothing.", "rule");
}

const css = `
text { font-family: system-ui, -apple-system, sans-serif; fill: #1b1e23; }
.title { font-size: 24px; font-weight: 700; }
.sub { font-size: 13.5px; fill: #3d424a; }
.sub2 { font-size: 12.5px; fill: #6a707a; font-style: italic; }
.h2 { font-size: 16px; font-weight: 700; }
.h3 { font-size: 14px; font-weight: 700; }
.panel { fill: #f6f5f2; stroke: #d8d5cf; }
.rulebox { fill: #fff; stroke: #1b1e23; stroke-width: 1.5; }
.routerbox { fill: #fff; stroke: #1b1e23; stroke-width: 1.5; stroke-dasharray: 6 4; }
.box { fill: #fff; stroke: #1b1e23; stroke-width: 1.5; }
.head { fill: #1b1e23; }
.box.exists { stroke: #8a8f98; }
.head.exists { fill: #8a8f98; }
.route { font-family: ui-monospace, Menlo, monospace; font-size: 14px; font-weight: 700; fill: #fff; }
.tag { font-size: 10.5px; font-weight: 700; fill: #fff; letter-spacing: 0.06em; text-transform: uppercase; }
.tag.exists { fill: #5f6670; }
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
