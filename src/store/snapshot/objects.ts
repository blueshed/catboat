// What a snapshot store needs of a bucket, and the two ways a bucket can refuse. Google's is in `google/`.

/** An object's generation, which is another each time it is written, and which write made it. */
export type ObjectMeta = { generation: string; opId?: string };

/** A bucket. A write or a delete names the generation it expects to replace, and throws `ConflictError` if the object is of
 * another. */
export interface ObjectStore {
  head(key: string): Promise<ObjectMeta | null>;
  get(key: string): Promise<(ObjectMeta & { bytes: Uint8Array }) | null>;
  /** `ifGenerationMatch: "0"` writes only if there is no such object yet. */
  put(
    key: string,
    bytes: Uint8Array,
    opts: { ifGenerationMatch: string; contentType?: string; opId?: string },
  ): Promise<ObjectMeta>;
  delete(key: string, ifGenerationMatch: string): Promise<void>;
}

/** The object isn't of the generation that a write named (HTTP's 412). */
export class ConflictError extends Error {
  constructor(message = "precondition failed") {
    super(message);
    this.name = "ConflictError";
  }
}

/** The bucket refused a request outright (400, 401 or 403), so nothing was written. */
export class RejectedError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "RejectedError";
  }
}
