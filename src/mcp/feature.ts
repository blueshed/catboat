// What the door adds to an app that asks for it (`mcp`): the route `/mcp/:token`, by which an agent uses the app, with the tools and
// the words it is given there. It is the same on either database. Any feature may give an agent tools of its own (`tools`), and the
// door names none of them. It asks more of three: compute its reference, files where a doc's images are, and assemblies a member's
// Preview and how one is written.
import type { AppFeature, Feature } from "../core/feature.ts";
import type { Catboat } from "../core/loop.ts";
import type { Store } from "../core/store.ts";
import { endpoint } from "./endpoint.ts";
import { type Briefing, briefing, type Preview } from "./mcp.ts";

/** A feature made before the door, which may have tools for an agent. */
type Made = Feature<unknown, never>;
type Start = {
  asked: { mcp?: false | Briefing };
  made: {
    compute?: Made & { on: () => boolean };
    files?: Made & { store: Store };
    /** `told` is what an agent is told of assemblies, where the app has nothing of its own to say. */
    assemblies?: Made & { preview: Preview; told: Exclude<Briefing, true> };
  };
};

export const mcpFeature = {
  name: "mcp",
  make({ asked: { mcp: instructions }, made }) {
    const { compute, files, assemblies } = made;
    if (!instructions) return undefined;
    return {
      serve(s: Catboat) {
        const hasCompute = !!compute?.on();
        const told = briefing(instructions === true && assemblies ? assemblies.told : instructions, hasCompute);
        const tools = Object.values(made).flatMap((feature) => feature.tools?.(s) ?? []);
        const uses = { tools, store: files?.store, preview: assemblies?.preview, openWorld: hasCompute };
        return { "/mcp/:token": endpoint(s, told, uses) };
      },
    };
  },
} satisfies AppFeature<"mcp", Start, unknown>;
