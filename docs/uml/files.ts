// Files, in UML: what each part is and which asks which (`classes`), and what is asked, in order, as an agent keeps one
// (`upload`). Both are drawn from what is said here (`bun run uml`), and `tests/core/uml/files.test.ts` fails where the code does
// otherwise. A part's name is its name in the code. Each part's calls are its type's, every one, or `bun check` fails.
import type { fileRoutes } from "../../src/features/files/files.ts";
import type { Files } from "../../src/features/files/kept-files.ts";
import type { FileRecord, FileStore } from "../../src/features/files/record.ts";
import type { Catboat } from "../../src/runtime/loop.ts";
import type { Store } from "../../src/store/store.ts";
import { type Classes, drawClasses, drawSequence, type Sequence } from "./draw.ts";

export const classes = {
  size: [1000, 525],
  parts: {
    Catboat: {
      in: "src/runtime/loop.ts",
      is: "the docs, and who asks",
      at: [20, 20, 260],
      has: {
        whoOf: "(request)",
        holds: "(who, doc, file)",
        called: "(who, doc, file)",
      } satisfies Partial<Record<keyof Catboat, string>>,
    },
    fileRoutes: {
      in: "src/features/files/files.ts",
      is: "the route",
      at: [540, 20, 250],
      has: { "/file/:name": "GET, HEAD, PUT" } satisfies Record<keyof ReturnType<typeof fileRoutes>, string>,
    },
    Files: {
      in: "src/features/files/kept-files.ts",
      is: "the resource",
      at: [540, 200, 250],
      has: { keep: "(who, name, bytes)", give: "(who, doc, name)" } satisfies Record<keyof Files, string>,
    },
    FileRecord: {
      in: "src/features/files/record.ts",
      is: "who kept what",
      at: [240, 325, 190],
      has: {
        claim: "(name, who, size)",
        unclaim: "(name)",
        needed: "(name)",
        forget: "(name)",
        due: "()",
        isCopied: "(name)",
        copied: "(name)",
        swept: "(name)",
      } satisfies Record<keyof FileRecord, string>,
    },
    FileStore: {
      in: "src/features/files/record.ts",
      is: "the database",
      at: [20, 325, 140],
      has: { write: "(work)", read: "(work)", held: ": SQL", alone: "(sweep)", bearer: "(pass)" } satisfies Record<
        keyof FileStore,
        string
      >,
    },
    Store: {
      in: "src/store/store.ts",
      is: "a folder, or a bucket",
      at: [780, 400, 200],
      has: { file: "(name)" } satisfies Record<keyof Store, string>,
    },
  },
  asks: [
    { from: "fileRoutes", to: "Catboat", calls: ["whoOf", "guest", "unavailable"], by: [540, 50, 280, 50] },
    { from: "fileRoutes", to: "Files", calls: ["keep", "give"], by: [665, 88, 665, 200] },
    { from: "fileRoutes", to: "FileStore", calls: ["bearer"], by: [540, 80, 420, 80, 420, 170, 45, 170, 45, 325] },
    {
      from: "Files",
      to: "Catboat",
      calls: ["holds", "called", "publicFiles", "onStop", "unavailable"],
      by: [540, 225, 110, 225, 110, 122],
    },
    {
      from: "Files",
      to: "FileRecord",
      calls: ["claim", "unclaim", "due", "needed", "forget", "isCopied", "copied", "swept"],
      by: [640, 285, 640, 400, 430, 400],
    },
    { from: "Files", to: "FileStore", calls: ["alone"], by: [540, 265, 130, 265, 130, 325] },
    { from: "Files", to: "Store", calls: ["file"], by: [740, 285, 740, 435, 780, 435] },
    { from: "FileRecord", to: "FileStore", calls: ["read", "write"], by: [240, 440, 160, 440] },
  ],
} satisfies Classes;

/** An agent keeps a file, and puts it on a thing. `when` parts what follows if the store of files answers from what does if
 * not. */
export const upload = {
  who: ["Agent", "mcp", "paths", "fileRoutes", "FileStore", "Files", "FileRecord", "Store"],
  first: [
    ["Agent", "mcp", "file_path"],
    ["mcp", "paths", "paths"],
    ["Agent", "fileRoutes", "PUT"],
    ["fileRoutes", "FileStore", "bearer"],
    ["fileRoutes", "Files", "keep"],
    ["Files", "FileRecord", "claim"],
    ["FileRecord", "FileStore", "write"],
  ],
  when: {
    "the store of files answers": [
      ["Files", "Store", "file.exists"],
      ["Files", "Store", "file.write"],
      ["fileRoutes", "Agent", "201"],
      ["Agent", "mcp", "add_thing"],
    ],
    "it doesn't": [
      ["Files", "Store", "file.exists"],
      ["Files", "FileRecord", "unclaim"],
      ["FileRecord", "FileStore", "write"],
      ["fileRoutes", "Agent", "503"],
    ],
  },
} satisfies Sequence;

/** Each picture, by its file here: `bun run uml` writes them. */
export const pictures = {
  "files-classes.svg": drawClasses("The parts of files, and which asks which", classes),
  "files-upload.svg": drawSequence("An agent keeps a file", upload),
};
