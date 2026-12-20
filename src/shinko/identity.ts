// Copied from blueshed/shinko src/identity.ts at 915f4fd (v0.13.0 and after), its imports given .ts for catboat's bundler; keep in step by hand
/**
 * Identity: how a transport knows who sent a message.
 *
 * A peer trusts the name a transport gives with each message (see
 * Peer.receive), so over a real network the transport has to earn it. This
 * is the piece that does:
 *
 *   identity(name)      a name with a key of its own; seal(message) signs a
 *                       message and returns text to send
 *   Keyring.open(text)  checks the text and gives back { from, message },
 *                       or throws
 *
 * open checks that the signature is good, that the sender is the same key as
 * before (or, in a "pinned" keyring, one it was told about), and that the
 * message is newer than any it has opened from that sender, so one can't be
 * replayed. The recipient's name is inside what is signed, so a message can't
 * be sent on to someone else either (a peer refuses a message that isn't for
 * it).
 *
 * A name is bound to a key the first time it is seen ("first use"), which
 * trusts that first message. To close that gap, pin the keys of the people you
 * expect (Keyring.pin, from somewhere you trust) and use a "pinned" keyring.
 * network({ secure: true }) does: it is where its peers' keys are first heard of.
 */
import { createPrivateKey, createPublicKey, generateKeyPairSync, sign, verify } from "node:crypto";
import type { KeyObject } from "node:crypto";

import { validName } from "./core.ts";
import type { Message } from "./core.ts";

export type Identity = {
  readonly name: string;
  /** The public key, as base64: what others pin. */
  readonly publicKey: string;
  /** Sign a message: text to send, that a Keyring can open. */
  seal(message: Message): string;
  /** The private key, as base64, to keep and to make this identity again with identity(name, saved). */
  export(): string;
};

/** A new identity, or (with a private key from export) an old one again. */
export function identity(name: string, saved?: string): Identity {
  if (!validName(name)) throw new Error(`not a valid name: ${JSON.stringify(name)}`);
  const privateKey = saved
    ? createPrivateKey({ key: Buffer.from(saved, "base64"), format: "der", type: "pkcs8" })
    : generateKeyPairSync("ed25519").privateKey;
  const publicKey = createPublicKey(privateKey).export({ type: "spki", format: "der" }).toString("base64");
  let last = 0;
  return {
    name,
    publicKey,
    seal(message) {
      // Each message is numbered after the last, and by the clock (in microseconds), so a restart doesn't start again at 1.
      last = Math.max(last + 1, Math.floor((performance.timeOrigin + performance.now()) * 1000));
      const body = JSON.stringify([name, last, message]);
      const sig = sign(null, Buffer.from(body), privateKey).toString("base64");
      return JSON.stringify({ from: name, key: publicKey, body, sig });
    },
    export: () => privateKey.export({ type: "pkcs8", format: "der" }).toString("base64"),
  };
}

/** "first-use" binds a name to the first key seen for it; "pinned" takes only keys it was given. */
export type Trust = "first-use" | "pinned";

const publicKeys = new Map<string, KeyObject>();

function publicKeyOf(key: string): KeyObject {
  let object = publicKeys.get(key);
  if (!object) {
    try {
      object = createPublicKey({ key: Buffer.from(key, "base64"), format: "der", type: "spki" });
    } catch {
      throw new Error("not a public key");
    }
    if (publicKeys.size >= 1000) publicKeys.clear();
    publicKeys.set(key, object);
  }
  return object;
}

export class Keyring {
  #keys = new Map<string, string>();
  #last = new Map<string, number>();

  constructor(readonly trust: Trust = "first-use") {}

  /** Say which key is `name`'s. Throws if it already has a different one. */
  pin(name: string, publicKey: string) {
    if (!validName(name)) throw new Error(`not a valid name: ${JSON.stringify(name)}`);
    const known = this.#keys.get(name);
    if (known !== undefined && known !== publicKey) throw new Error(`${name} already has a different key`);
    publicKeyOf(publicKey);
    this.#keys.set(name, publicKey);
  }

  /** Forget name: its key, and the newest message seen from it, so that another key can be bound to the name. */
  forget(name: string) {
    this.#keys.delete(name);
    this.#last.delete(name);
  }

  /** The key known for name, if any. */
  key(name: string): string | undefined {
    return this.#keys.get(name);
  }

  /** Check text made by seal, and give back who it is from and what they said; throws if it isn't good. */
  open(text: string): { from: string; message: Message } {
    let envelope: { from: unknown; key: unknown; body: unknown; sig: unknown };
    try {
      envelope = JSON.parse(text);
    } catch {
      throw new Error("not a sealed message");
    }
    const { from, key, body, sig } = envelope ?? {};
    if (!validName(from) || typeof key !== "string" || typeof body !== "string" || typeof sig !== "string") {
      throw new Error("not a sealed message");
    }
    const known = this.#keys.get(from);
    if (known === undefined && this.trust === "pinned") throw new Error(`no key for ${from}`);
    if (known !== undefined && known !== key) throw new Error(`${from}'s key is not the one I know`);
    if (!verify(null, Buffer.from(body), publicKeyOf(key), Buffer.from(sig, "base64"))) {
      throw new Error(`bad signature from ${from}`);
    }
    let said: unknown;
    try {
      said = JSON.parse(body);
    } catch {
      throw new Error("not a sealed message");
    }
    if (!Array.isArray(said) || said[0] !== from || !Number.isSafeInteger(said[1]))
      throw new Error("not a sealed message");
    if ((said[1] as number) <= (this.#last.get(from) ?? 0)) throw new Error(`replayed message from ${from}`);
    if (known === undefined) this.#keys.set(from, key);
    this.#last.set(from, said[1] as number);
    return { from, message: said[2] as Message };
  }

  /** What it knows, as JSON: the keys and the newest message seen from each sender. */
  toJSON() {
    return { trust: this.trust, keys: Object.fromEntries(this.#keys), last: Object.fromEntries(this.#last) };
  }

  static from(saved: ReturnType<Keyring["toJSON"]>): Keyring {
    const keyring = new Keyring(saved.trust);
    for (const [name, key] of Object.entries(saved.keys)) keyring.pin(name, key);
    for (const [name, n] of Object.entries(saved.last)) keyring.#last.set(name, n);
    return keyring;
  }
}
