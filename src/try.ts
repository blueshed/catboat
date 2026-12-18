// Trial subprocess (`catboat/assemblies`, todos 242, 273): runs an assembly trial in a separate OS process so a
// query that never ends can be killed immediately (SIGKILL) without leaving native SQLite running.
import { runTrialStdin } from "./assembly-sql.ts";

await runTrialStdin();
