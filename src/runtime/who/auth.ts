// Who is asking. Everything read or written is read or written as somebody, their `who`, and an `Auth` answers every question
// the runtime loop has about them. The loop is always given one and never asks which kind it is: `everyone`, below, lets
// everybody in as one person, and `src/features/people/` has sign-in links, and sessions from a provider.
import type { BunRequest, ServerWebSocket } from "bun";

import type { Invalidation } from "../../store/invalidation.ts";
import type { MaybePromise, Who } from "../../store/store.ts";
import type { OnStore } from "../store-kind.ts";

/** A page's websocket, and what is known about the page. */
export type Socket = ServerWebSocket<{
  /** The link or session it came with, as the database has it: sealed, if links are. */
  link: string;
  who: Who;
  /** The docs it has open. */
  docs: string[];
  /** Why it isn't let in, if it isn't. */
  no?: string;
  /** Whether it is a guest's, whose link is in its address. */
  guest?: boolean;
  /** The new link its own write gave it, for when the one it came with stops working. */
  next?: string;
}>;

/** Who sent a request, and the link or session they sent (`token`), also as the database has it (`kept`). */
export type Visitor = { me: Who | null; token: string; kept: string; isGuest: boolean };

/** The pages that came by one link or session, so that signing out can close them. */
export type CameBy = { some: (kept: string) => boolean; shut: (kept: string) => void };

export type Auth = {
  /** Who sent a request. With `guest`, a link in its address counts too. */
  visitor: (req: BunRequest, guest: boolean) => Promise<Visitor>;
  /** Whose page this is now, or null if it is to be closed. It is asked at each message, and before each change is sent. On
   * SQLite this and `whoHas` answer at once, as they are asked inside a write. */
  current: (ws: Socket, tx?: unknown) => MaybePromise<Who | null>;
  /** Whose a link is. A person's opens pages, and an agent's opens the MCP endpoint. */
  whoHas: (link: string | null | undefined, agent?: boolean, tx?: unknown) => MaybePromise<Who | null>;
  /** Whether a write may have changed who anybody is. */
  mayChange: (what: Invalidation) => MaybePromise<boolean>;
  /** The new link of somebody whose own write replaced the one they came with. The page isn't to be closed for that, so: as the write
   * is made, the store asks for the new link and it is kept on the page (`data.next`, by `renew` in `socket/write.ts`). When the
   * pages are next checked, the old link opens nothing, and the page goes on with that one (`check` in `pages.ts`). */
  renewed: (who: Who, tx?: unknown) => MaybePromise<string | null>;
  /** A page was loaded with this link or session. */
  loaded: (token: string) => void | Promise<void>;
  /** A page wrote something. */
  wrote: (ws: Socket) => void;
  /** What a page is closed with when its link or session stops working. */
  shut: readonly [code: number, why: string];
  /** What a page that came with no link or session is told. */
  uninvited: string;
  /** Whether a guest page takes a link in its address. */
  guests: boolean;
  /** Whether there is a page to sign in at, `/sign-in`. */
  signsIn: boolean;
  /** The routes to sign in and out. */
  routes: (cameBy: CameBy) => {
    "/in/:link": (req: BunRequest<"/in/:link">) => Response | Promise<Response>;
    "/out": (req: BunRequest<"/out">) => Response | Promise<Response>;
  };
};

/** Makes an `Auth`, given the store it may ask. */
export type AuthOn = (on: OnStore) => Auth;

/** Lets every page and every agent in, as one person. */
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
