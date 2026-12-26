// A bucket, as a snapshot store needs it, and what it refuses with. Google's is `google.ts`.

/** Which generation of an object it is, and the write that made it. */
export type ObjectMeta = { generation: string; opId?: string };

/** A bucket, as a snapshot store needs it: a write or a delete names the generation it replaces, and throws
 * `ConflictError` where another is there. */
export interface ObjectStore {
  head(key: string): Promise<ObjectMeta | null>;
  get(key: string): Promise<(ObjectMeta & { bytes: Uint8Array }) | null>;
  /** `ifGenerationMatch: "0"` writes only where there is no object yet. */
  put(
    key: string,
    bytes: Uint8Array,
    opts: { ifGenerationMatch: string; contentType?: string; opId?: string },
  ): Promise<ObjectMeta>;
  delete(key: string, ifGenerationMatch: string): Promise<void>;
}

/** Another generation is there than the one a write named (`412`). */
export class ConflictError extends Error {
  constructor(message = "precondition failed") {
    super(message);
    this.name = "ConflictError";
  }
}

/** The bucket refused a request outright (`400`, `401`, `403`): a write it carried was never taken. */
export class RejectedError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "RejectedError";
  }
}
