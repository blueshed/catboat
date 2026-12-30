// Which of catboat's own tables have rows in a copy of the store. A table added to catboat is added here, and a test
// (`tests/core/catboat-tables.test.ts`) fails where it isn't.

/** Each table, and whether a copy has its rows. An assembly's SQL can read a copy, so it has none that say who did what or how
 * people sign in, nor those that only a running server uses. A link and a credential are replaced in the copy itself
 * (`trial/copy.ts`). */
export const IN_A_COPY: Record<string, boolean> = {
  catboat_account: false,
  catboat_assembly: true,
  catboat_assembly_code: true,
  catboat_assembly_live: true,
  catboat_assembly_seen: true,
  catboat_auth: false,
  catboat_bag_due: true,
  catboat_cell: true,
  catboat_cell_dirty: true,
  catboat_cell_input: true,
  catboat_compute_credential: true,
  catboat_compute_lead: false,
  catboat_compute_log: true,
  catboat_credential_posts: true,
  catboat_file: true,
  catboat_forward: true,
  catboat_link: true,
  catboat_pass: false,
  catboat_post: true,
  catboat_present: true,
  catboat_present_instance: false,
  catboat_preview: false,
  catboat_session: false,
  catboat_source_set: true,
  catboat_sweeping: true,
  catboat_trail: false,
  catboat_trail_limit: true,
  catboat_undo: false,
};

/** The tables that are empty in a copy. */
export const CLEARED = Object.keys(IN_A_COPY).filter((table) => !IN_A_COPY[table]);
