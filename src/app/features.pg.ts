// Every feature that an app on PostgreSQL can ask for, in the order that they are made in, which is SQLite's (`features.ts`, which says
// why).
import { assembliesFeaturePg } from "../assemblies/assemblies.pg.ts";
import { computeFeaturePg } from "../compute/compute.pg.ts";
import { filesFeaturePg } from "../files/files.pg.ts";
import { mcpFeature } from "../mcp/feature.ts";
import { trailFeaturePg } from "../trail/trail.pg.ts";
import { undoFeaturePg } from "../undo/undo.pg.ts";

export const FEATURES_PG = [
  assembliesFeaturePg,
  computeFeaturePg,
  trailFeaturePg,
  undoFeaturePg,
  filesFeaturePg,
  mcpFeature,
] as const;
