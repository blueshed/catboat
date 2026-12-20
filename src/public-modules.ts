// The `catboat/*` modules a page and an assembly may import: served under `/_catboat/` (`browser-modules.ts`),
// allowed in an assembly's code (`assembly-sql.ts`), and mapped in Preview's frame (`an-assembly.ts`). One list, so
// what is served, allowed and mapped are the same.
export const PUBLIC_MODULES = [
  "thing",
  "route",
  "said",
  "qr",
  "doc",
  "patch",
  "a-member",
  "a-link",
  "the-members",
  "the-undo",
  "the-compute",
  "the-credentials",
  "the-cells",
] as const;
