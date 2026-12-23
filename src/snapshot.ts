// Fenced remote snapshot persistence for in-memory SQLite on remote object storage (Cloud Run / GCS, no volume).
//
// Two invariants keep an in-memory store safe on remote object storage without external dependencies:
//   1. Exclusive writer ownership via a conditional lease object (`store.lease`) renewed periodically, paired with
//      a one-shot deadline timer (`leaseExpiresAt - leaseMarginMs`) and a takeover barrier PUT on `store.sqlite` so
//      delayed writes from a previous owner always fail with 412. Losing the lease or hitting the deadline fences
//      the instance immediately (`db` throws `FencedError`, `onFence` fires to close all WebSockets).
//   2. Serialized commit-before-visibility: each mutation runs synchronously on a deserialized staging copy while
//      `handle.db` serves the last durable snapshot. Always read `handle.db` per operation rather than caching the
//      `Database` handle across commits (each durable commit atomically swaps `handle.db` and closes the old one).
//      Ambiguous network errors never claim rollback unless an abort barrier lands on the original generation.
import { Database } from "bun:sqlite";
import { createSign } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

import type { Store } from "./files.ts";

/** Versioned object metadata returned by `ObjectStore.head` / `get`. */
export type ObjectMeta = { generation: string; opId?: string };

/** Minimal conditional object-store interface (GCS JSON API or test fake). */
export interface ObjectStore {
  head(key: string): Promise<ObjectMeta | null>;
  get(key: string): Promise<(ObjectMeta & { bytes: Uint8Array }) | null>;
  /** Conditional write: `ifGenerationMatch: "0"` creates only if absent; else requires the exact generation. */
  put(
    key: string,
    bytes: Uint8Array,
    opts: { ifGenerationMatch: string; contentType?: string; opId?: string },
  ): Promise<ObjectMeta>;
  /** Conditional delete used to release a lease cleanly on shutdown. */
  delete(key: string, ifGenerationMatch: string): Promise<void>;
}

/** Error signalling a confirmed precondition mismatch (`412`). */
export class ConflictError extends Error {
  constructor(message = "precondition failed") {
    super(message);
    this.name = "ConflictError";
  }
}

/** Error signalling a confirmed pre-acceptance rejection (400/401/403 — the write was never accepted). */
export class RejectedError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "RejectedError";
  }
}

/** Error signalling this instance lost exclusive ownership (or outcome is unknown) and must stop serving. */
export class FencedError extends Error {
  constructor(message = "snapshot store is fenced") {
    super(message);
    this.name = "FencedError";
  }
}

/** Whether an error says the store is no longer there for what asked: another instance has it, or it was closed (its server
 * stopped). A timer's error is nobody's to catch and would end the process, so one that meets this asks no more (todo 244). */
export const isStoreGone = (e: unknown) =>
  e instanceof FencedError || /closed database|database has closed/i.test(String(e));

/** Error signalling a mutation was durably aborted via a barrier snapshot (safe to report rollback). */
export class AbortedError extends Error {
  constructor(message = "snapshot commit aborted before acceptance") {
    super(message);
    this.name = "AbortedError";
  }
}

export type SnapshotOptions = {
  /** Key for the binary SQLite snapshot object (default: `"store.sqlite"`). */
  storeKey?: string;
  /** Key for the exclusive writer lease object (default: `"store.lease"`). */
  leaseKey?: string;
  /** Unique identifier for this process (never share across Cloud Run instances; default: `crypto.randomUUID()`). */
  owner?: string;
  /** Lease duration in ms (default: 30_000). */
  leaseTtlMs?: number;
  /** Renewal interval in ms (default: `leaseTtlMs / 3`). */
  renewEveryMs?: number;
  /** Minimum remaining lease margin before starting/retrying a commit or fencing on deadline (default: 5_000). */
  leaseMarginMs?: number;
  /** Max retries of the identical candidate snapshot on ambiguous errors before attempting an abort barrier. */
  maxRetries?: number;
  /** Initial retry backoff in ms (doubled per attempt; default: 100). */
  retryDelayMs?: number;
  /** Called immediately when ownership is lost (close all WebSockets and fail readiness checks). */
  onFence?: (reason: Error) => void;
  /** Optional clock override for deterministic tests. */
  now?: () => number;
  /** Optional sleep override for deterministic tests. */
  sleep?: (ms: number) => Promise<void>;
  /** Optional SQLite setup run on every freshly opened/deserialized `Database` (e.g. `pragma foreign_keys = on`). */
  configure?: (db: Database) => void;
  /** Revision identifier (e.g. Cloud Run's `K_REVISION`). A different revision cooperatively requests lease handoff
   * instead of failing immediately against a warm predecessor, while same-revision overshoot stays fenced. */
  revision?: string;
  /** Max time in ms a newer revision waits for cooperative lease handoff on startup (default: `leaseTtlMs + 5_000`). */
  handoffTimeoutMs?: number;
  /** Poll interval in ms while waiting for cooperative lease handoff (default: 250). */
  handoffPollMs?: number;
};

type LeaseDoc = { owner: string; leaseGen: number; expiresAt: number; revision?: string; handoffTo?: string };

const decoder = new TextDecoder();
const encoder = new TextEncoder();

function prepare(db: Database, configure?: (db: Database) => void): Database {
  try {
    configure?.(db);
    return db;
  } catch (e) {
    db.close();
    throw e;
  }
}

function restore(bytes: Uint8Array, configure?: (db: Database) => void): Database {
  const copy = new Uint8Array(bytes);
  // A snapshot taken from a WAL-mode file carries journal flags 2/2, which SQLite rejects in memory.
  if (copy.length >= 20 && (copy[18] === 2 || copy[19] === 2)) copy[18] = copy[19] = 1;
  return prepare(Database.deserialize(copy), configure);
}

function emptyDb(configure?: (db: Database) => void): Database {
  return prepare(new Database(":memory:"), configure);
}

function parseLease(bytes: Uint8Array): LeaseDoc | null {
  try {
    const parsed = JSON.parse(decoder.decode(bytes)) as Partial<LeaseDoc>;
    if (typeof parsed.owner === "string" && typeof parsed.expiresAt === "number") {
      return {
        owner: parsed.owner,
        leaseGen: typeof parsed.leaseGen === "number" ? parsed.leaseGen : 0,
        expiresAt: parsed.expiresAt,
        ...(typeof parsed.revision === "string" ? { revision: parsed.revision } : {}),
        ...(typeof parsed.handoffTo === "string" ? { handoffTo: parsed.handoffTo } : {}),
      };
    }
    return null;
  } catch {
    return null;
  }
}

function encodeLease(doc: LeaseDoc): Uint8Array {
  return encoder.encode(JSON.stringify(doc));
}

export type SnapshotStore = {
  /** Currently committed in-memory database (throws `FencedError` once fenced). Always read per operation. */
  readonly db: Database;
  /** Whether this instance has lost exclusive ownership (or been released) and must stop serving. */
  readonly fenced: boolean;
  /** Run synchronous `mutate` on a staging copy, upload durably before swapping `db`, and serialize all commits. */
  commit<T>(mutate: (db: Database) => T): Promise<T>;
  /** Stop accepting new commits, drain in-flight commit and renewal, release the lease, and close `db`. */
  release(): Promise<void>;
};

/** Acquire an exclusive lease, barrier-fence `store.sqlite`, renew with a hard deadline, and commit durably. */
export async function openSnapshotStore(objects: ObjectStore, opts: SnapshotOptions = {}): Promise<SnapshotStore> {
  const storeKey = opts.storeKey ?? "store.sqlite";
  const leaseKey = opts.leaseKey ?? "store.lease";
  const owner = opts.owner ?? crypto.randomUUID();
  const leaseTtlMs = opts.leaseTtlMs ?? 30_000;
  const renewEveryMs = opts.renewEveryMs ?? Math.max(50, Math.floor(leaseTtlMs / 3));
  const leaseMarginMs = opts.leaseMarginMs ?? Math.min(5_000, Math.floor(leaseTtlMs / 3));
  const maxRetries = opts.maxRetries ?? 2;
  const retryDelayMs = opts.retryDelayMs ?? 100;
  const now = opts.now ?? Date.now;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const configure = opts.configure;
  const revision = opts.revision || undefined;
  const handoffTimeoutMs = opts.handoffTimeoutMs ?? leaseTtlMs + 5_000;
  const handoffPollMs = opts.handoffPollMs ?? 250;
  const handoffDeadline = now() + handoffTimeoutMs;

  // 1. Acquire exclusive lease before loading or serving anything (never take over an unexpired same-revision lease;
  //    a different revision cooperatively requests handoff so rolling deploys drain cleanly without deadlock).
  let currentLease: (ObjectMeta & { bytes: Uint8Array }) | null;
  let nextLeaseGen = 1;
  for (;;) {
    currentLease = await objects.get(leaseKey);
    nextLeaseGen = 1;
    if (!currentLease) break;
    const doc = parseLease(currentLease.bytes);
    if (!doc) break;
    nextLeaseGen = doc.leaseGen + 1;
    if (doc.expiresAt <= now()) break;
    if (!revision || !doc.revision || doc.revision === revision) {
      throw new FencedError(`store lease held by ${doc.owner} until ${doc.expiresAt}`);
    }
    if (now() >= handoffDeadline) {
      throw new FencedError(`timed out waiting for lease handoff from ${doc.owner}`);
    }
    if (doc.handoffTo !== owner) {
      try {
        await objects.put(leaseKey, encodeLease({ ...doc, handoffTo: owner }), {
          ifGenerationMatch: currentLease.generation,
          contentType: "application/json",
        });
      } catch (e) {
        if (e instanceof ConflictError) continue;
        throw e;
      }
    }
    await sleep(handoffPollMs);
  }
  let leaseExpiresAt = now() + leaseTtlMs;
  let leaseGen: string;
  try {
    leaseGen = (
      await objects.put(
        leaseKey,
        encodeLease({ owner, leaseGen: nextLeaseGen, expiresAt: leaseExpiresAt, ...(revision && { revision }) }),
        {
          ifGenerationMatch: currentLease?.generation ?? "0",
          contentType: "application/json",
        },
      )
    ).generation;
  } catch (e) {
    if (e instanceof ConflictError) throw new FencedError("store lease acquired concurrently by another instance");
    throw e;
  }

  // 2. Load snapshot and land a takeover barrier PUT on `store.sqlite` so delayed writes from an old owner fail (412).
  let active: Database;
  let expectedGen: string;
  try {
    const loaded = await objects.get(storeKey);
    active = loaded ? restore(loaded.bytes, configure) : emptyDb(configure);
    try {
      const barrier = await objects.put(storeKey, loaded ? loaded.bytes : active.serialize(), {
        ifGenerationMatch: loaded?.generation ?? "0",
        contentType: "application/x-sqlite3",
        opId: `acquire-${owner}-${crypto.randomUUID()}`,
      });
      expectedGen = barrier.generation;
    } catch (e) {
      active.close();
      if (e instanceof ConflictError) throw new FencedError("snapshot modified during takeover");
      throw e;
    }
  } catch (e) {
    await objects.delete(leaseKey, leaseGen).catch(() => {});
    throw e;
  }

  let fenced = false;
  let closing = false;
  let seq = 0;
  let tail: Promise<unknown> = Promise.resolve();
  let renewal: Promise<void> | undefined;
  let deadlineTimer: Timer | undefined;

  const stopTimers = () => {
    clearInterval(timer);
    if (deadlineTimer) {
      clearTimeout(deadlineTimer);
      deadlineTimer = undefined;
    }
  };

  const fence = (reason: Error) => {
    if (fenced) return;
    fenced = true;
    stopTimers();
    opts.onFence?.(reason);
  };

  // Hard one-shot deadline: even if renewal hangs forever, fence before the lease expires.
  const armDeadline = () => {
    if (deadlineTimer) clearTimeout(deadlineTimer);
    const wait = Math.max(0, leaseExpiresAt - leaseMarginMs - now());
    deadlineTimer = setTimeout(() => {
      if (!fenced && !closing) fence(new FencedError("lease renewal missed deadline"));
    }, wait);
    deadlineTimer.unref?.();
  };

  const hasMargin = () => !fenced && leaseExpiresAt - now() > leaseMarginMs;

  const deleteHandoff = async () => {
    try {
      const cur = await objects.get(leaseKey);
      const parsed = cur ? parseLease(cur.bytes) : null;
      if (cur && parsed?.owner === owner && parsed.handoffTo) {
        await objects.delete(leaseKey, cur.generation);
      }
    } catch {
      // Best effort: if the lease vanished or storage is unreachable, TTL expiry still bounds handoff.
    }
  };

  const renew = async () => {
    if (fenced || closing || renewal) return;
    const run = (async () => {
      try {
        const nextExpiry = now() + leaseTtlMs;
        const body = encodeLease({
          owner,
          leaseGen: nextLeaseGen,
          expiresAt: nextExpiry,
          ...(revision && { revision }),
        });
        const meta = await objects.put(leaseKey, body, {
          ifGenerationMatch: leaseGen,
          contentType: "application/json",
        });
        leaseGen = meta.generation;
        if (fenced || closing) return;
        leaseExpiresAt = nextExpiry;
        armDeadline();
      } catch (e) {
        if (fenced || closing) return;
        // 412 or exhausted margin fences immediately; cooperative handoff drains any in-flight commit and deletes the lease.
        if (e instanceof ConflictError) {
          fence(new FencedError(`lease renewal failed: ${e.message}`));
          await tail;
          await deleteHandoff();
        } else if (e instanceof FencedError || !hasMargin()) {
          fence(e instanceof FencedError ? e : new FencedError(`lease renewal failed: ${(e as Error).message}`));
        }
      }
    })();
    renewal = run;
    try {
      await run;
    } finally {
      if (renewal === run) renewal = undefined;
    }
  };

  const timer = setInterval(() => void renew(), renewEveryMs);
  timer.unref?.();
  armDeadline();

  async function checkHeadAfterConflict(opId: string, context: string): Promise<ObjectMeta> {
    let head: ObjectMeta | null;
    try {
      head = await objects.head(storeKey);
    } catch (e) {
      const err = new FencedError(`snapshot outcome unknown during ${context}: ${(e as Error).message}`);
      fence(err);
      throw err;
    }
    if (head?.opId === opId) return head;
    const err = new FencedError(`snapshot updated by another writer during ${context}`);
    fence(err);
    throw err;
  }

  async function settleOutcome(
    beforeBytes: Uint8Array,
    afterBytes: Uint8Array,
    opId: string,
    attemptsLeft: number,
    delay: number,
  ): Promise<ObjectMeta> {
    // Never claim rollback while an earlier PUT against expectedGen may still land.
    if (attemptsLeft > 0 && hasMargin()) {
      await sleep(delay);
      if (!hasMargin()) {
        const err = new FencedError("lease margin exhausted while snapshot outcome was unknown");
        fence(err);
        throw err;
      }
      try {
        return await objects.put(storeKey, afterBytes, {
          ifGenerationMatch: expectedGen,
          contentType: "application/x-sqlite3",
          opId,
        });
      } catch (e) {
        if (e instanceof RejectedError) return settleAbort(beforeBytes, opId);
        if (e instanceof ConflictError) return checkHeadAfterConflict(opId, "retry");
        return settleOutcome(beforeBytes, afterBytes, opId, attemptsLeft - 1, delay * 2);
      }
    }
    return settleAbort(beforeBytes, opId);
  }

  async function settleAbort(beforeBytes: Uint8Array, opId: string): Promise<ObjectMeta> {
    if (!hasMargin()) {
      const err = new FencedError("lease margin exhausted while snapshot outcome was unknown");
      fence(err);
      throw err;
    }
    // Fence-out abort barrier: landing pre-write bytes on expectedGen guarantees any delayed PUT fails with 412.
    try {
      const barrier = await objects.put(storeKey, beforeBytes, {
        ifGenerationMatch: expectedGen,
        contentType: "application/x-sqlite3",
        opId: `abort-${opId}`,
      });
      expectedGen = barrier.generation;
      throw new AbortedError();
    } catch (e) {
      if (e instanceof AbortedError) throw e;
      if (e instanceof ConflictError) return checkHeadAfterConflict(opId, "abort");
      const err = new FencedError(`snapshot outcome unknown: ${(e as Error).message}`);
      fence(err);
      throw err;
    }
  }

  async function runCommit<T>(mutate: (db: Database) => T): Promise<T> {
    if (fenced) throw new FencedError();
    if (!hasMargin()) {
      const err = new FencedError("insufficient lease margin to start commit");
      fence(err);
      throw err;
    }
    const beforeBytes = active.serialize();
    const staging = restore(beforeBytes, configure);
    let result: T;
    let afterBytes: Uint8Array;
    try {
      result = mutate(staging);
      if (result != null && typeof (result as { then?: unknown }).then === "function") {
        throw new Error("snapshot commit mutate() must be synchronous");
      }
      if (staging.inTransaction) throw new Error("snapshot commit mutate() left an open transaction");
      afterBytes = staging.serialize();
    } catch (e) {
      staging.close();
      throw e;
    }
    // Skip upload when bytes did not change (catches no-op writes/updates while keeping `pragma user_version` etc.).
    if (Buffer.compare(beforeBytes, afterBytes) === 0) {
      staging.close();
      return result;
    }

    const opId = `${owner}-${++seq}-${crypto.randomUUID()}`;
    let committed: ObjectMeta;
    try {
      committed = await objects.put(storeKey, afterBytes, {
        ifGenerationMatch: expectedGen,
        contentType: "application/x-sqlite3",
        opId,
      });
    } catch (e) {
      try {
        if (e instanceof RejectedError) {
          staging.close();
          throw e;
        }
        if (e instanceof ConflictError) committed = await checkHeadAfterConflict(opId, "commit");
        else committed = await settleOutcome(beforeBytes, afterBytes, opId, maxRetries, retryDelayMs);
      } catch (settleErr) {
        staging.close();
        throw settleErr;
      }
    }

    expectedGen = committed.generation;
    const old = active;
    active = staging;
    old.close();
    return result;
  }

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
      const next = tail.then(() => runCommit(mutate));
      tail = next.catch(() => {});
      return next;
    },
    async release() {
      if (closing) return;
      closing = true;
      stopTimers();
      // Drain in-flight commit and renewal before yielding the lease or closing `active`.
      await tail;
      await renewal;
      const shouldDelete = !fenced;
      fenced = true;
      if (shouldDelete) {
        await objects.delete(leaseKey, leaseGen).catch(async (e) => {
          if (e instanceof ConflictError) await deleteHandoff();
        });
      }
      active.close();
    },
  };
}

export type GcsCredentials =
  | { type: "authorized_user"; client_id: string; client_secret: string; refresh_token: string }
  | { type: "service_account"; client_email: string; private_key: string; token_uri?: string };

export type GcsOptions = {
  bucket: string;
  /** Optional prefix (e.g. `"catboat/"`). */
  prefix?: string;
  /** OAuth2 bearer token supplier (overrides local ADC and Cloud Run metadata server). */
  getToken?: () => Promise<string>;
  /** Local ADC credential file path or parsed object, or `null` to skip local ADC lookup and use metadata server only. */
  credentials?: string | GcsCredentials | null;
  /** API endpoint base URL (defaults to `STORAGE_EMULATOR_HOST` when set, else `"https://storage.googleapis.com"`). */
  endpoint?: string;
  /** Per-request timeout in ms (default: 10_000). */
  timeoutMs?: number;
  /** Custom fetch override for tests. */
  fetch?: typeof globalThis.fetch;
};

const OAUTH_TOKEN_URL = "https://oauth2.googleapis.com/token";
const GCS_SCOPE = "https://www.googleapis.com/auth/devstorage.read_write";

function normalizeEndpoint(raw: string) {
  const trimmed = raw.replace(/\/$/, "");
  return /^https?:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`;
}

function loadCredentials(opt: GcsOptions["credentials"]): GcsCredentials | null {
  if (opt === null) return null;
  if (opt && typeof opt === "object") return opt;
  if (typeof opt === "string") return JSON.parse(readFileSync(opt, "utf8")) as GcsCredentials;
  if (process.env.K_SERVICE) return null;
  const path =
    process.env.GOOGLE_APPLICATION_CREDENTIALS ||
    join(homedir(), ".config", "gcloud", "application_default_credentials.json");
  if (!existsSync(path)) return null;
  return JSON.parse(readFileSync(path, "utf8")) as GcsCredentials;
}

function signServiceAccountJwt(sa: Extract<GcsCredentials, { type: "service_account" }>, tokenUri: string): string {
  const iat = Math.floor(Date.now() / 1000);
  const header = Buffer.from(JSON.stringify({ alg: "RS256", typ: "JWT" })).toString("base64url");
  const payload = Buffer.from(
    JSON.stringify({ iss: sa.client_email, scope: GCS_SCOPE, aud: tokenUri, iat, exp: iat + 3600 }),
  ).toString("base64url");
  const input = `${header}.${payload}`;
  const sig = createSign("RSA-SHA256").update(input).sign(sa.private_key).toString("base64url");
  return `${input}.${sig}`;
}

function gcsClient(opts: GcsOptions) {
  const emulator = !opts.endpoint && process.env.STORAGE_EMULATOR_HOST ? process.env.STORAGE_EMULATOR_HOST : undefined;
  const endpoint = normalizeEndpoint(opts.endpoint ?? emulator ?? "https://storage.googleapis.com");
  const prefix = opts.prefix ?? "";
  const timeoutMs = opts.timeoutMs ?? 10_000;
  const doFetch = opts.fetch ?? globalThis.fetch;
  const creds = opts.getToken || emulator ? null : loadCredentials(opts.credentials);

  let cachedToken: { value: string; expiresAt: number } | undefined;
  const fetchToken = async (): Promise<string> => {
    if (cachedToken && cachedToken.expiresAt > Date.now() + 60_000) return cachedToken.value;
    let res: Response;
    let label: string;
    if (creds?.type === "authorized_user") {
      label = "ADC refresh token";
      res = await doFetch(OAUTH_TOKEN_URL, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "refresh_token",
          client_id: creds.client_id,
          client_secret: creds.client_secret,
          refresh_token: creds.refresh_token,
        }),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } else if (creds?.type === "service_account") {
      label = "service account token";
      const tokenUri = creds.token_uri || OAUTH_TOKEN_URL;
      res = await doFetch(tokenUri, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
          assertion: signServiceAccountJwt(creds, tokenUri),
        }),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } else if (creds) {
      throw new Error(`unsupported GCS credentials type: ${String((creds as { type?: unknown }).type)}`);
    } else {
      label = "metadata token";
      res = await doFetch(
        "http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token",
        { headers: { "Metadata-Flavor": "Google" }, signal: AbortSignal.timeout(timeoutMs) },
      );
    }
    if (!res.ok) throw new Error(`${label} request failed (${res.status}): ${await res.text()}`);
    const json = (await res.json()) as { access_token: string; expires_in?: number };
    cachedToken = { value: json.access_token, expiresAt: Date.now() + (json.expires_in ?? 300) * 1000 };
    return json.access_token;
  };
  const getToken = opts.getToken ?? fetchToken;

  const objectUrl = (key: string) =>
    `${endpoint}/storage/v1/b/${encodeURIComponent(opts.bucket)}/o/${encodeURIComponent(prefix + key)}`;
  const uploadUrl = (ifGenerationMatch: string) =>
    `${endpoint}/upload/storage/v1/b/${encodeURIComponent(opts.bucket)}/o?uploadType=multipart&ifGenerationMatch=${encodeURIComponent(ifGenerationMatch)}`;
  const mediaUploadUrl = (key: string) =>
    `${endpoint}/upload/storage/v1/b/${encodeURIComponent(opts.bucket)}/o?uploadType=media&name=${encodeURIComponent(prefix + key)}`;

  const authHeaders = async (): Promise<Record<string, string>> =>
    emulator && !opts.getToken ? {} : { Authorization: `Bearer ${await getToken()}` };
  const failStatus = async (label: string, res: Response) => {
    const detail = await res.text().catch(() => "");
    return new Error(`${label} failed (${res.status})${detail ? `: ${detail}` : ""}`);
  };

  return { prefix, timeoutMs, doFetch, objectUrl, uploadUrl, mediaUploadUrl, authHeaders, failStatus };
}

/** Google Cloud Storage JSON API implementation of `ObjectStore` using `uploadType=multipart` and `ifGenerationMatch`. */
export function gcsObjectStore(opts: GcsOptions): ObjectStore {
  const { prefix, timeoutMs, doFetch, objectUrl, uploadUrl, authHeaders, failStatus } = gcsClient(opts);
  const metaOf = (json: { generation: string; metadata?: Record<string, string> }): ObjectMeta => ({
    generation: json.generation,
    ...(json.metadata?.opId ? { opId: json.metadata.opId } : {}),
  });

  return {
    async head(key) {
      const res = await doFetch(objectUrl(key), {
        headers: await authHeaders(),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (res.status === 404) return null;
      if (!res.ok) throw await failStatus("GCS head", res);
      return metaOf((await res.json()) as { generation: string; metadata?: Record<string, string> });
    },
    async get(key) {
      const headers = await authHeaders();
      const metaRes = await doFetch(objectUrl(key), { headers, signal: AbortSignal.timeout(timeoutMs) });
      if (metaRes.status === 404) return null;
      if (!metaRes.ok) throw await failStatus("GCS metadata get", metaRes);
      const meta = metaOf((await metaRes.json()) as { generation: string; metadata?: Record<string, string> });
      const dataRes = await doFetch(`${objectUrl(key)}?alt=media&generation=${encodeURIComponent(meta.generation)}`, {
        headers,
        signal: AbortSignal.timeout(timeoutMs),
      });
      // A 404 on a pinned generation we just read means the object moved on; never masquerade as an empty store.
      if (!dataRes.ok) throw await failStatus("GCS media get", dataRes);
      return { ...meta, bytes: new Uint8Array(await dataRes.arrayBuffer()) };
    },
    async put(key, bytes, { ifGenerationMatch, contentType = "application/octet-stream", opId }) {
      const boundary = `catboat-${crypto.randomUUID()}`;
      const metaPart = JSON.stringify({
        name: prefix + key,
        contentType,
        ...(opId ? { metadata: { opId } } : {}),
      });
      const head = encoder.encode(
        `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metaPart}\r\n` +
          `--${boundary}\r\nContent-Type: ${contentType}\r\n\r\n`,
      );
      const tail = encoder.encode(`\r\n--${boundary}--`);
      const body = new Uint8Array(head.length + bytes.length + tail.length);
      body.set(head, 0);
      body.set(bytes, head.length);
      body.set(tail, head.length + bytes.length);
      const res = await doFetch(uploadUrl(ifGenerationMatch), {
        method: "POST",
        headers: {
          ...(await authHeaders()),
          "Content-Type": `multipart/related; boundary=${boundary}`,
        },
        body,
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (res.status === 412) throw new ConflictError();
      if (res.status === 400 || res.status === 401 || res.status === 403) {
        throw new RejectedError((await failStatus("GCS put", res)).message, res.status);
      }
      if (!res.ok) throw await failStatus("GCS put", res);
      return metaOf((await res.json()) as { generation: string; metadata?: Record<string, string> });
    },
    async delete(key, ifGenerationMatch) {
      const res = await doFetch(`${objectUrl(key)}?ifGenerationMatch=${encodeURIComponent(ifGenerationMatch)}`, {
        method: "DELETE",
        headers: await authHeaders(),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (res.status === 404) return;
      if (res.status === 412) throw new ConflictError();
      if (!res.ok) throw await failStatus("GCS delete", res);
    },
  };
}

/** Google Cloud Storage JSON API `Store` adapter for `catboat/files` (shares keyless auth with `gcsObjectStore`). */
export function gcsFileStore(opts: GcsOptions): Store {
  const { timeoutMs, doFetch, objectUrl, mediaUploadUrl, authHeaders, failStatus } = gcsClient(opts);
  return {
    file(name: string) {
      return {
        async exists() {
          const res = await doFetch(objectUrl(name), {
            headers: await authHeaders(),
            signal: AbortSignal.timeout(timeoutMs),
          });
          if (res.status === 404) return false;
          if (!res.ok) throw await failStatus("GCS file exists", res);
          return true;
        },
        async write(data: Uint8Array, options?: { type?: string }) {
          const res = await doFetch(mediaUploadUrl(name), {
            method: "POST",
            headers: { ...(await authHeaders()), "Content-Type": options?.type || "application/octet-stream" },
            body: new Uint8Array(data),
            signal: AbortSignal.timeout(timeoutMs),
          });
          if (!res.ok) throw await failStatus("GCS file write", res);
          return data.byteLength;
        },
        stream() {
          const ac = new AbortController();
          let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
          return new ReadableStream<Uint8Array>({
            async pull(controller) {
              if (!reader) {
                const res = await doFetch(`${objectUrl(name)}?alt=media`, {
                  headers: await authHeaders(),
                  signal: ac.signal,
                });
                if (!res.ok || !res.body) throw await failStatus("GCS file get", res);
                reader = res.body.getReader();
              }
              const { done, value } = await reader.read();
              if (done) controller.close();
              else controller.enqueue(value);
            },
            cancel() {
              ac.abort();
              return reader?.cancel();
            },
          });
        },
        async delete() {
          const res = await doFetch(objectUrl(name), {
            method: "DELETE",
            headers: await authHeaders(),
            signal: AbortSignal.timeout(timeoutMs),
          });
          if (res.status === 404) return;
          if (!res.ok) throw await failStatus("GCS file delete", res);
        },
      };
    },
  };
}
