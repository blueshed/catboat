// A store kept as one object in a bucket (Google Cloud Storage), for an app with no disk of its own (Cloud Run): SQLite
// in memory, loaded as it starts and put back whole at each commit.
//
// Two things keep it safe:
// - One process at a time has it. Whoever has it says so in a second object, the lease, and renews it. Every write to
//   either object names the generation it replaces, so a late one of a process before this can't land. A process that
//   loses the lease, or can't renew it in time, is fenced: it serves and writes no more.
// - A commit is seen only once it is kept. A write is made on a copy, the copy is uploaded, and only then read from. An
//   upload whose outcome isn't known is never said to have failed, unless one of what was before has taken its place.
//
// So read `store.db` afresh each time: a commit puts another in its place and closes the last.
import { Database } from "bun:sqlite";
import { sign } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

import type { Store } from "./files.ts";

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

/** A commit that was not kept, and can't be any more: what was before it stands. */
export class AbortedError extends Error {
  constructor(message = "snapshot commit aborted before acceptance") {
    super(message);
    this.name = "AbortedError";
  }
}

export type SnapshotOptions = {
  /** The store's object (default: `"store.sqlite"`). */
  storeKey?: string;
  /** The lease's object (default: `"store.lease"`). */
  leaseKey?: string;
  /** This process's name, no other's (default: a random one). */
  owner?: string;
  /** How long a lease lasts, in ms (default: 30_000). */
  leaseTtlMs?: number;
  /** How often it is renewed, in ms (default: a third of `leaseTtlMs`). */
  renewEveryMs?: number;
  /** What must be left of the lease to write under it; with less, the store is fenced (default: 5_000 ms, or a third of
   * `leaseTtlMs` where that is less). */
  leaseMarginMs?: number;
  /** How many times more an upload is tried whose outcome isn't known (default: 2). */
  maxRetries?: number;
  /** The wait before the first of those, in ms, doubled each time (default: 100). */
  retryDelayMs?: number;
  /** Called once, as the store is lost: close the sockets, and say the app isn't ready. */
  onFence?: (reason: Error) => void;
  /** Another clock, for a test. */
  now?: () => number;
  /** Another wait, for a test. */
  sleep?: (ms: number) => Promise<void>;
  /** Sets up each database as it is opened (`pragma foreign_keys = on`). */
  configure?: (db: Database) => void;
  /** Which version of the app this is (Cloud Run's `K_REVISION`). One that starts while another version has the lease asks
   * for it and waits; one of the same version is refused. */
  revision?: string;
  /** How long it waits, in ms (default: `leaseTtlMs + 5_000`). */
  handoffTimeoutMs?: number;
  /** How often it looks meanwhile, in ms (default: 250). */
  handoffPollMs?: number;
};

/** Who has the store, until when, and who asks for it. */
type Lease = { owner: string; expiresAt: number; revision?: string; handoffTo?: string };

/** A lease as it was kept: one that can't be read is nobody's. */
function leaseIn(bytes: Uint8Array): Lease | null {
  try {
    const lease = JSON.parse(new TextDecoder().decode(bytes)) as Lease;
    return typeof lease.owner === "string" && typeof lease.expiresAt === "number" ? lease : null;
  } catch {
    return null;
  }
}

/** A database of `bytes`, or an empty one, set up. */
function opened(bytes: Uint8Array | undefined, configure?: (db: Database) => void): Database {
  const db = bytes ? Database.deserialize(bytes) : new Database(":memory:");
  try {
    configure?.(db);
    return db;
  } catch (e) {
    db.close();
    throw e;
  }
}

export type SnapshotStore = {
  /** The database as last committed; throws `FencedError` once the store is lost. Read it afresh each time. */
  readonly db: Database;
  /** Whether the store is lost, or was let go. */
  readonly fenced: boolean;
  /** Make a change, all at once, on a copy; it resolves once the copy is uploaded and is `db`. One waits for another. */
  commit<T>(mutate: (db: Database) => T): Promise<T>;
  /** Take no more commits, wait for the one under way, and let the lease go. */
  release(): Promise<void>;
};

/** Take the lease, load the store, and keep both. */
export async function openSnapshotStore(objects: ObjectStore, opts: SnapshotOptions = {}): Promise<SnapshotStore> {
  const {
    storeKey = "store.sqlite",
    leaseKey = "store.lease",
    owner = crypto.randomUUID(),
    leaseTtlMs = 30_000,
    renewEveryMs = Math.max(50, Math.floor(leaseTtlMs / 3)),
    leaseMarginMs = Math.min(5_000, Math.floor(leaseTtlMs / 3)),
    maxRetries = 2,
    retryDelayMs = 100,
    now = Date.now,
    sleep = Bun.sleep,
    configure,
    revision,
    handoffTimeoutMs = leaseTtlMs + 5_000,
    handoffPollMs = 250,
  } = opts;

  let leaseGen = "0";
  let leaseExpiresAt = 0;
  let storeGen = "0";
  let fenced = false;
  let closing = false;
  /** The last commit asked for, and the renewal under way: letting go waits for both. */
  let tail: Promise<unknown> = Promise.resolve();
  let renewal: Promise<void> | undefined;

  const putLease = (lease: Lease, ifGenerationMatch: string) =>
    objects.put(leaseKey, Buffer.from(JSON.stringify(lease)), { ifGenerationMatch, contentType: "application/json" });

  /** Say the lease is this process's from now on, where `generation` of it is still there. */
  const hold = async (generation: string) => {
    const expiresAt = now() + leaseTtlMs;
    leaseGen = (await putLease({ owner, expiresAt, revision }, generation)).generation;
    leaseExpiresAt = expiresAt;
  };

  /** Take the lease where nobody has it, or its time is over. From a process of another version it is asked for, and
   * waited for: it finishes its commit, and lets go. */
  const acquire = async () => {
    const giveUpAt = now() + handoffTimeoutMs;
    for (;;) {
      const kept = await objects.get(leaseKey);
      const lease = kept && leaseIn(kept.bytes);
      if (!lease || lease.expiresAt <= now())
        return hold(kept?.generation ?? "0").catch((e) => {
          throw e instanceof ConflictError
            ? new FencedError("store lease acquired concurrently by another instance")
            : e;
        });
      if (!revision || !lease.revision || lease.revision === revision)
        throw new FencedError(`store lease held by ${lease.owner} until ${lease.expiresAt}`);
      if (now() >= giveUpAt) throw new FencedError(`timed out waiting for lease handoff from ${lease.owner}`);
      if (lease.handoffTo !== owner)
        await putLease({ ...lease, handoffTo: owner }, kept.generation).catch((e) => {
          if (!(e instanceof ConflictError)) throw e; // renewed meanwhile: asked again at the next look
        });
      await sleep(handoffPollMs);
    }
  };

  /** Let go of a lease another has asked for: asking made another generation of it than the one held here. */
  const handOver = async () => {
    try {
      const kept = await objects.get(leaseKey);
      const lease = kept && leaseIn(kept.bytes);
      if (lease?.owner === owner && lease.handoffTo) await objects.delete(leaseKey, kept!.generation);
    } catch {
      // it lapses by itself, a little later
    }
  };

  const putStore = async (bytes: Uint8Array, opId: string) => {
    const put = { ifGenerationMatch: storeGen, contentType: "application/x-sqlite3", opId };
    storeGen = (await objects.put(storeKey, bytes, put)).generation;
  };

  /** Load the store, and put it back as it was: a write of the process before this one that is still on its way now
   * finds another generation than it names. */
  const load = async () => {
    const kept = await objects.get(storeKey);
    // a file in WAL mode says so in its header, which SQLite refuses in memory
    kept?.bytes.fill(1, 18, 20);
    storeGen = kept?.generation ?? "0";
    const db = opened(kept?.bytes, configure);
    try {
      await putStore(kept?.bytes ?? db.serialize(), `acquire-${owner}-${crypto.randomUUID()}`);
      return db;
    } catch (e) {
      db.close();
      throw e instanceof ConflictError ? new FencedError("snapshot modified during takeover") : e;
    }
  };

  await acquire();
  let active = await load().catch(async (e) => {
    await objects.delete(leaseKey, leaseGen).catch(() => {});
    throw e;
  });

  let deadline: Timer | undefined;
  const stopTimers = () => {
    clearInterval(renewing);
    clearTimeout(deadline);
  };

  /** Lose the store, and give the error that says why. */
  const fence = (why: string) => {
    const reason = new FencedError(why);
    if (!fenced) {
      fenced = true;
      stopTimers();
      opts.onFence?.(reason);
    }
    return reason;
  };

  /** Fence before the lease is over, though a renewal never answers. */
  const armDeadline = () => {
    clearTimeout(deadline);
    const left = Math.max(0, leaseExpiresAt - leaseMarginMs - now());
    deadline = setTimeout(() => fence("lease renewal missed deadline"), left);
    deadline.unref();
  };

  const hasMargin = () => !fenced && leaseExpiresAt - now() > leaseMarginMs;

  /** One that fails is tried again at the next, until the deadline; one that finds another generation has lost the lease,
   * or is asked for it. */
  const renew = async () => {
    try {
      await hold(leaseGen);
      if (!fenced && !closing) armDeadline();
    } catch (e) {
      if (fenced || closing || !(e instanceof ConflictError)) return;
      fence(`lease renewal failed: ${e.message}`);
      await tail;
      await handOver();
    }
  };
  const renewing = setInterval(() => {
    renewal ??= renew().finally(() => (renewal = undefined));
  }, renewEveryMs);
  renewing.unref();
  armDeadline();

  /** Whether the store there now is of the write `opId`, whose answer was lost: where it isn't, another has it. */
  const landed = async (opId: string) => {
    const head = await objects.head(storeKey).catch((e: Error) => {
      throw fence(`snapshot outcome unknown: ${e.message}`);
    });
    if (head?.opId !== opId) throw fence("snapshot updated by another writer");
    storeGen = head.generation;
  };

  /** Upload `after` in place of `before`. */
  const keep = async (before: Uint8Array, after: Uint8Array) => {
    const opId = `${owner}-${crypto.randomUUID()}`;
    for (let retries = 0; retries <= maxRetries; retries++) {
      if (retries) await sleep(retryDelayMs * 2 ** (retries - 1));
      if (!hasMargin()) break;
      try {
        return await putStore(after, opId);
      } catch (e) {
        if (e instanceof ConflictError) return landed(opId);
        if (e instanceof RejectedError) {
          if (!retries) throw e;
          break; // this one was refused, but one before it may still land
        }
      }
    }
    if (!hasMargin()) throw fence("lease margin exhausted while snapshot outcome was unknown");
    // what was before, put again: whatever is still on its way then finds another generation than it names
    try {
      await putStore(before, `abort-${opId}`);
    } catch (e) {
      if (e instanceof ConflictError) return landed(opId);
      throw fence(`snapshot outcome unknown: ${(e as Error).message}`);
    }
    throw new AbortedError();
  };

  const change = async <T>(mutate: (db: Database) => T): Promise<T> => {
    if (!hasMargin()) throw fence("insufficient lease margin to start commit");
    const before = active.serialize();
    let copy = opened(before, configure);
    try {
      const result = mutate(copy);
      if (typeof (result as { then?: unknown } | null | undefined)?.then === "function")
        throw new Error("snapshot commit mutate() must be synchronous");
      if (copy.inTransaction) throw new Error("snapshot commit mutate() left an open transaction");
      const after = copy.serialize();
      if (!before.equals(after)) {
        await keep(before, after);
        [active, copy] = [copy, active]; // so what is closed is what was before
      }
      return result;
    } finally {
      copy.close();
    }
  };

  return {
    get db() {
      if (fenced) throw new FencedError();
      return active;
    },
    get fenced() {
      return fenced;
    },
    commit<T>(mutate: (db: Database) => T): Promise<T> {
      if (closing || fenced) return Promise.reject(new FencedError());
      const next = tail.then(() => change(mutate));
      tail = next.catch(() => {});
      return next;
    },
    async release() {
      if (closing) return;
      closing = true;
      stopTimers();
      await tail;
      await renewal;
      const held = !fenced;
      fenced = true;
      if (held)
        await objects.delete(leaseKey, leaseGen).catch((e) => (e instanceof ConflictError ? handOver() : undefined));
      active.close();
    },
  };
}

export type GcsCredentials =
  | { type: "authorized_user"; client_id: string; client_secret: string; refresh_token: string }
  | { type: "service_account"; client_email: string; private_key: string; token_uri?: string };

export type GcsOptions = {
  bucket: string;
  /** What each object's name begins with (`"catboat/"`). */
  prefix?: string;
  /** Gives a bearer token, in place of what `credentials` finds. */
  getToken?: () => Promise<string>;
  /** Google's credentials, or the path of their file. Unsaid, they are looked for: `GOOGLE_APPLICATION_CREDENTIALS`, then
   * `gcloud`'s own. With none, or `null`, a token comes from the machine it runs on (Cloud Run's). */
  credentials?: string | GcsCredentials | null;
  /** Where the API is (default: `STORAGE_EMULATOR_HOST`, asked with no token, or Google's). */
  endpoint?: string;
  /** How long a request may take, in ms (default: 10_000). */
  timeoutMs?: number;
  /** Another `fetch`, for a test. */
  fetch?: typeof globalThis.fetch;
};

const OAUTH_TOKEN_URL = "https://oauth2.googleapis.com/token";
const METADATA_TOKEN_URL = "http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token";

function credentialsOf(given: GcsOptions["credentials"]): GcsCredentials | null {
  if (typeof given === "object") return given;
  if (given === undefined && process.env.K_SERVICE) return null;
  const path =
    given ??
    (process.env.GOOGLE_APPLICATION_CREDENTIALS ||
      join(homedir(), ".config", "gcloud", "application_default_credentials.json"));
  if (given === undefined && !existsSync(path)) return null;
  return JSON.parse(readFileSync(path, "utf8")) as GcsCredentials;
}

/** What a service account signs to ask for a token. */
function assertionOf(account: Extract<GcsCredentials, { type: "service_account" }>, aud: string): string {
  const iat = Math.floor(Date.now() / 1000);
  const scope = "https://www.googleapis.com/auth/devstorage.read_write";
  const said = [
    { alg: "RS256", typ: "JWT" },
    { iss: account.client_email, scope, aud, iat, exp: iat + 3600 },
  ]
    .map((part) => Buffer.from(JSON.stringify(part)).toString("base64url"))
    .join(".");
  return `${said}.${sign("sha256", Buffer.from(said), account.private_key).toString("base64url")}`;
}

/** How a token is asked for: what it is called where that fails, and the request. */
function tokenRequest(creds: GcsCredentials | null): [what: string, url: string, init: RequestInit] {
  if (!creds) return ["metadata token request", METADATA_TOKEN_URL, { headers: { "Metadata-Flavor": "Google" } }];
  const post = (form: Record<string, string>) => ({ method: "POST", body: new URLSearchParams(form) });
  if (creds.type === "authorized_user") {
    const { client_id, client_secret, refresh_token } = creds;
    const form = { grant_type: "refresh_token", client_id, client_secret, refresh_token };
    return ["ADC refresh token request", OAUTH_TOKEN_URL, post(form)];
  }
  if (creds.type === "service_account") {
    const url = creds.token_uri || OAUTH_TOKEN_URL;
    const form = { grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: assertionOf(creds, url) };
    return ["service account token request", url, post(form)];
  }
  throw new Error(`unsupported GCS credentials type: ${String((creds as { type?: unknown }).type)}`);
}

/** The bucket, asked by Google's JSON API. */
function bucketOf({ bucket, prefix = "", timeoutMs = 10_000, fetch = globalThis.fetch, ...opts }: GcsOptions) {
  const emulator = opts.endpoint ? undefined : process.env.STORAGE_EMULATOR_HOST;
  const said = (opts.endpoint ?? (emulator || "https://storage.googleapis.com")).replace(/\/$/, "");
  const endpoint = /^https?:\/\//i.test(said) ? said : `http://${said}`;
  const creds = opts.getToken || emulator ? null : credentialsOf(opts.credentials);

  const send = (url: string, init: RequestInit) => fetch(url, { signal: AbortSignal.timeout(timeoutMs), ...init });
  const checked = async (what: string, res: Response) => {
    if (res.ok) return res;
    if (res.status === 412) throw new ConflictError();
    const detail = await res.text().catch(() => "");
    const message = `${what} failed (${res.status})${detail && `: ${detail}`}`;
    throw [400, 401, 403].includes(res.status) ? new RejectedError(message, res.status) : new Error(message);
  };

  let token = { value: "", expiresAt: 0 };
  const newToken = async () => {
    if (token.expiresAt <= Date.now() + 60_000) {
      const [what, url, init] = tokenRequest(creds);
      const res = await checked(what, await send(url, init));
      const { access_token, expires_in = 300 } = (await res.json()) as { access_token: string; expires_in?: number };
      token = { value: access_token, expiresAt: Date.now() + expires_in * 1000 };
    }
    return token.value;
  };
  const getToken = opts.getToken ?? (emulator ? undefined : newToken);

  const request = async (url: string, { headers, ...init }: Asked = {}) =>
    send(url, { ...init, headers: { ...headers, ...(getToken && { Authorization: `Bearer ${await getToken()}` }) } });
  const within = `storage/v1/b/${encodeURIComponent(bucket)}/o`;
  return {
    /** What the bucket calls `key`. */
    nameOf: (key: string) => prefix + key,
    objectUrl: (key: string) => `${endpoint}/${within}/${encodeURIComponent(prefix + key)}`,
    uploadUrl: `${endpoint}/upload/${within}`,
    ask: async (what: string, url: string, init?: Asked) => checked(what, await request(url, init)),
    /** As `ask`, for what may not be there: `null` then. */
    find: async (what: string, url: string, init?: Asked) => {
      const res = await request(url, init);
      return res.status === 404 ? null : checked(what, res);
    },
  };
}
type Asked = Omit<RequestInit, "headers"> & { headers?: Record<string, string> };

type GcsObject = { generation: string; metadata?: { opId?: string } };
const metaOf = async (res: Response): Promise<ObjectMeta> => {
  const { generation, metadata } = (await res.json()) as GcsObject;
  return { generation, opId: metadata?.opId };
};

/** A bucket of Google Cloud Storage, for `openSnapshotStore` or `snapshotApp`. */
export function gcsObjectStore(opts: GcsOptions): ObjectStore {
  const { nameOf, objectUrl, uploadUrl, ask, find } = bucketOf(opts);
  const head = async (key: string) => {
    const res = await find("GCS head", objectUrl(key));
    return res && metaOf(res);
  };
  return {
    head,
    async get(key) {
      const meta = await head(key);
      if (!meta) return null;
      // asked for by its generation: where that has gone, another took its place, and the store isn't empty
      const res = await ask("GCS get", `${objectUrl(key)}?alt=media&generation=${encodeURIComponent(meta.generation)}`);
      return { ...meta, bytes: await res.bytes() };
    },
    async put(key, bytes, { ifGenerationMatch, contentType = "application/octet-stream", opId }) {
      const boundary = `catboat-${crypto.randomUUID()}`;
      const about = JSON.stringify({ name: nameOf(key), contentType, metadata: { opId } });
      const body = Buffer.concat([
        Buffer.from(
          `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${about}\r\n` +
            `--${boundary}\r\nContent-Type: ${contentType}\r\n\r\n`,
        ),
        bytes,
        Buffer.from(`\r\n--${boundary}--`),
      ]);
      const url = `${uploadUrl}?uploadType=multipart&ifGenerationMatch=${encodeURIComponent(ifGenerationMatch)}`;
      const headers = { "Content-Type": `multipart/related; boundary=${boundary}` };
      return metaOf(await ask("GCS put", url, { method: "POST", headers, body }));
    },
    async delete(key, ifGenerationMatch) {
      const url = `${objectUrl(key)}?ifGenerationMatch=${encodeURIComponent(ifGenerationMatch)}`;
      await find("GCS delete", url, { method: "DELETE" });
    },
  };
}

/** A bucket of Google Cloud Storage, to keep files in (`files({ store })`). */
export function gcsFileStore(opts: GcsOptions): Store {
  const { nameOf, objectUrl, uploadUrl, ask, find } = bucketOf(opts);
  return {
    file: (name) => ({
      exists: async () => (await find("GCS file exists", objectUrl(name))) !== null,
      async write(data: Uint8Array<ArrayBuffer>, options?: { type?: string }) {
        const url = `${uploadUrl}?uploadType=media&name=${encodeURIComponent(nameOf(name))}`;
        const headers = { "Content-Type": options?.type || "application/octet-stream" };
        await ask("GCS file write", url, { method: "POST", headers, body: data });
        return data.byteLength;
      },
      stream() {
        // no timeout: a large file is read for as long as whoever asked for it reads
        const stop = new AbortController();
        let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
        return new ReadableStream<Uint8Array>({
          async pull(controller) {
            reader ??= (
              await ask("GCS file get", `${objectUrl(name)}?alt=media`, { signal: stop.signal })
            ).body!.getReader();
            const { done, value } = await reader.read();
            if (done) controller.close();
            else controller.enqueue(value);
          },
          cancel: () => stop.abort(),
        });
      },
      async delete() {
        await find("GCS file delete", objectUrl(name), { method: "DELETE" });
      },
    }),
  };
}
