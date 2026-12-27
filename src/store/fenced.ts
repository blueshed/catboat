// What is thrown where the store is no longer there for what asked. Asked of any store, so it is apart from the bucket's.

/** The store is another process's now, or may be: this one serves and writes no more. */
export class FencedError extends Error {
  constructor(message = "snapshot store is fenced") {
    super(message);
    this.name = "FencedError";
  }
}

/** Whether an error says the store is no longer there for what asked: another process has it, or it was closed. A
 * timer's error is nobody's to catch and would end the process, so one that meets this asks no more. */
export const isStoreGone = (e: unknown) =>
  e instanceof FencedError || /closed database|database has closed/i.test(String(e));
