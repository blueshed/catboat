// What of catboat's own tables a copy of the store hasn't. A table added to catboat is added here, and a test
// (`tests/core/app/own.test.ts`) says so where it isn't.

/** Each of catboat's own tables, and whether its rows are in a copy of the store, which a draft's SQL may read: who did
 * what, how people sign in, and what is a server's own aren't. What a copy has of a link or a credential's value is its
 * own, whichever table it is in. */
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

/** Those a copy has none of the rows of. */
export const CLEARED = Object.keys(IN_A_COPY).filter((table) => !IN_A_COPY[table]);
