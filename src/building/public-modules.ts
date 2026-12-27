// The `catboat/*` modules a page and an assembly may import: served under `/_catboat/` (`browser-modules.ts`),
// allowed in an assembly's code (`assembly-trial.ts`), and mapped in Preview's frame (`preview-page.ts`). One list, so
// what is allowed and mapped are the same, and served, but for compute's where an app has none; blank's own page's
// (`SHELL_MODULES`) are served beside them.

/** Those that show a member's compute, not an assembly's to import where the app has none. */
export const COMPUTE_MODULES = ["the-credentials", "the-cell", "the-cells", "the-needs"] as const;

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
  ...COMPUTE_MODULES,
] as const;

/** The modules blank's own page is made of beside those: served under `/_catboat/` too, so the page loads every one
 * from there, as an app's code does, and a window holds one of each; but not an assembly's to import. */
export const SHELL_MODULES = ["code", "an-assembly", "a-write"] as const;
