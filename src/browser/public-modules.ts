// The `catboat/*` modules, by name. One list says which an assembly may import (`trials/check-files.ts`), which Preview's frame
// has in its import map (`preview/preview-page.ts`), and which are served under `/_catboat/` (`browser-modules.ts`).

/** Those that show a member's compute. An assembly may import them only where the app has compute. */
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

/** The other modules of Blank's own page. They are served from the same place, so that a page never loads two copies of a module,
 * but an assembly may not import them. */
export const SHELL_MODULES = ["code", "an-assembly", "a-write"] as const;
