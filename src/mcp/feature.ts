// What the door adds to an app that asks for it (`mcp`): the route `/mcp/:token`, by which an agent uses the app, with the tools and
// the words it is given there. It is the same on either database. The door is given what the features made before it have for an
// agent: compute its reference, files their addresses, and assemblies a member's Preview and how one is written.
import type { AppFeature } from "../core/feature.ts";
import type { Catboat } from "../core/loop.ts";
import type { Store } from "../core/store.ts";
import { type Briefing, briefing, mcp, type Preview } from "./mcp.ts";

type Start = {
  asked: { mcp?: false | Briefing };
  made: {
    compute?: { on: () => boolean };
    files?: { store: Store; paths: (s: Catboat) => Parameters<typeof mcp>[2] };
    /** `told` is what an agent is told of assemblies, where the app has nothing of its own to say. */
    assemblies?: { preview: Preview; told: Exclude<Briefing, true> };
  };
};

export const mcpFeature = {
  name: "mcp",
  make({ asked: { mcp: instructions }, made: { compute, files, assemblies } }) {
    if (!instructions) return undefined;
    return {
      serve(s: Catboat) {
        const hasCompute = !!compute?.on();
        const told = briefing(instructions === true && assemblies ? assemblies.told : instructions, hasCompute);
        return { "/mcp/:token": mcp(s, told, files?.paths(s), files?.store, assemblies?.preview, hasCompute) };
      },
    };
  },
} satisfies AppFeature<"mcp", Start, unknown>;
