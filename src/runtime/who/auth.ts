// Auth, as the loop uses it: every read and write is someone's, their `who`, and these are all the questions the loop asks
// about them (docs/spec.md, Beside the loops). It always has an `Auth` and never asks which. The one it has unless it is
// given another, `everyone`, asks nobody who they are. `catboat()` gives it sign-in links, or a provider's sessions
// (`src/features/people/`).
import type { BunRequest, ServerWebSocket } from "bun";

import type { Invalidation } from "../../store/invalidation.ts";
import type { Soon, Who } from "../../store/store.ts";
import type { OnStore } from "../store-kind.ts";

/** A page's socket: the link or session it came with, as it is kept; who that is; and the docs it has open. `no` is why it
 * isn't let in. `next` is the link its own write gave it, for when the one it came with opens nothing. */
export type Socket = ServerWebSocket<{
  link: string;
  who: Who;
  docs: string[];
  no?: string;
  guest?: boolean;
  next?: string;
}>;

/** Who a request comes in as: the link or session it came with, and that as it is kept. */
export type Visitor = { me: Who | null; token: string; kept: string; isGuest: boolean };

/** The pages that came by one link or session, for its way out to close. */
export type CameBy = { some: (kept: string) => boolean; shut: (kept: string) => void };

export type Auth = {
  /** Who a request comes in as; `guest`, to a page that takes a link in its address. */
  visitor: (req: BunRequest, guest: boolean) => Promise<Visitor>;
  /** Who a page is now, asked at each message and before each change is told; or null, where it is to be shut out. On
   * SQLite it and `whoHas` answer at once: they are asked in the same moment as a write is made. */
  current: (ws: Socket, tx?: unknown) => Soon<Who | null>;
  /** Whose a link is: a person's opens a page, an agent's the door. */
  whoHas: (link: string | null | undefined, agent?: boolean, tx?: unknown) => Soon<Who | null>;
  /** Whether a write may have changed who anyone is. */
  mayChange: (what: Invalidation) => Soon<boolean>;
  /** What a page goes on with where its own write replaced what it came with. */
  renewed: (who: Who, tx?: unknown) => Soon<string | null>;
  /** What someone came with was used: a page was loaded by it, or a write kept. */
  loaded: (token: string) => void | Promise<void>;
  wrote: (ws: Socket) => void;
  /** What a page shut out is closed with; and what one that came with nothing is told. */
  shut: readonly [code: number, why: string];
  uninvited: string;
  /** Whether a guest page takes a link in its address; and whether there is a page to sign in at, `/sign-in`. */
  guests: boolean;
  signsIn: boolean;
  /** The ways in and out, among the app's routes. */
  routes: (cameBy: CameBy) => {
    "/in/:link": (req: BunRequest<"/in/:link">) => Response | Promise<Response>;
    "/out": (req: BunRequest<"/out">) => Response | Promise<Response>;
  };
};

/** Which auth, given the store it may ask. */
export type AuthOn = (on: OnStore) => Auth;

/** Nobody is asked who they are: every page and every agent is let in, as one `who`. */
export const everyone =
  (who: Who = 1): AuthOn =>
  () => {
    const home = () => Response.redirect("/", 303);
    return {
      visitor: async () => ({ me: who, token: "", kept: "", isGuest: false }),
      current: () => who,
      whoHas: () => who,
      mayChange: () => false,
      renewed: () => null,
      loaded() {},
      wrote() {},
      shut: [4401, "This page is closed."],
      uninvited: "",
      guests: false,
      signsIn: false,
      routes: () => ({ "/in/:link": home, "/out": home }),
    };
  };
