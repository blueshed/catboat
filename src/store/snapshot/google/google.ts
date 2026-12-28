// Sends requests to Google Cloud Storage's JSON API, with a token for whoever the app runs as. What is kept there is a snapshot
// store's (`google-objects.ts`) or an app's files (`google-files.ts`).
import { sign } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

import { ConflictError, RejectedError } from "../objects.ts";

export type GcsCredentials =
  | { type: "authorized_user"; client_id: string; client_secret: string; refresh_token: string }
  | { type: "service_account"; client_email: string; private_key: string; token_uri?: string };

export type GcsOptions = {
  bucket: string;
  /** What each object's name begins with (`"catboat/"`). */
  prefix?: string;
  /** Gives the token to send, in place of one that `credentials` would get. */
  getToken?: () => Promise<string>;
  /** Google's credentials, or the path of a file of them. By default that is `GOOGLE_APPLICATION_CREDENTIALS`, or else `gcloud`'s
   * own file. If there is none, or this is `null`, the machine the app runs on gives the token, as Cloud Run does. */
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

/** What a service account sends to ask for a token: who it is and what for, signed with its key. */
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

/** The request for a token, and what to call it if it fails. */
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
export function createBucket({
  bucket,
  prefix = "",
  timeoutMs = 10_000,
  fetch = globalThis.fetch,
  ...opts
}: GcsOptions) {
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
    /** An object's whole name in the bucket. */
    nameOf: (key: string) => prefix + key,
    objectUrl: (key: string) => `${endpoint}/${within}/${encodeURIComponent(prefix + key)}`,
    uploadUrl: `${endpoint}/upload/${within}`,
    ask: async (what: string, url: string, init?: Asked) => checked(what, await request(url, init)),
    /** As `ask`, but null if there is no such object. */
    find: async (what: string, url: string, init?: Asked) => {
      const res = await request(url, init);
      return res.status === 404 ? null : checked(what, res);
    },
  };
}
type Asked = Omit<RequestInit, "headers"> & { headers?: Record<string, string> };
