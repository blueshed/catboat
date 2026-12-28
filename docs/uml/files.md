# Files, in UML

How a file is kept and given. A test runs the code and compares what it does with these diagrams (`tests/core/uml/files.test.ts`), so
a diagram is changed with the code.

## The parts, and which asks which

- [`fileRoutes`](../../src/features/files/files.ts) is the route. It finds who asks, and answers over HTTP.
- [`Files`](../../src/features/files/kept-files.ts) is the resource. It keeps a file, gives one, and sweeps away those that nothing
  holds. It knows of no request.
- [`FileRecord`](../../src/features/files/record.ts) is the record of who kept what, and of the files being swept.
- [`FileStore`](../../src/features/files/record.ts) is what the parts above need of a database: SQLite has one, and PostgreSQL another.
- [`Store`](../../src/store/store.ts) is where the bytes are: a folder, or a bucket.
- [`Catboat`](../../src/runtime/loop.ts) is the runtime loop. It knows who asks, and which docs hold a file.

An arrow says what one part asks another for. `…` is where a part has more than is drawn.

```mermaid
classDiagram
  class fileRoutes {
    <<route>>
    /file/:name
  }
  class Files {
    <<resource>>
    keep()
    give()
  }
  class FileRecord {
    <<who kept what>>
    claim()
    unclaim()
    needed()
    forget()
    due()
    isCopied()
    copied()
    swept()
  }
  class FileStore {
    <<database>>
    write()
    read()
    held
    alone()
    bearer()
  }
  class Store {
    <<folder or bucket>>
    file()
  }
  class Catboat {
    <<runtime loop>>
    whoOf()
    holds()
    called()
    …
  }
  fileRoutes --> Files : keep, give
  fileRoutes --> FileStore : bearer
  fileRoutes --> Catboat : whoOf, guest, unavailable
  Files --> FileRecord : claim, unclaim, needed, forget, due, isCopied, copied, swept
  Files --> FileStore : alone
  Files --> Store : file
  Files --> Catboat : holds, called, publicFiles, onStop, unavailable
  FileRecord --> FileStore : read, write
```

## An agent keeps a file

An agent asks for an address, puts the file there, and names it in a thing. The record of a file is written before its bytes are,
so no file is kept that the record doesn't know of.

```mermaid
sequenceDiagram
  Agent->>mcp: file_path
  mcp->>paths: paths
  Agent->>fileRoutes: PUT
  fileRoutes->>FileStore: bearer
  fileRoutes->>Files: keep
  Files->>FileRecord: claim
  FileRecord->>FileStore: write
  Files->>Store: file.exists
  alt the folder or bucket answers
    Files->>Store: file.write
    fileRoutes-->>Agent: 201
    Agent->>mcp: add_thing
  else it can't be reached
    Files->>FileRecord: unclaim
    FileRecord->>FileStore: write
    fileRoutes-->>Agent: 503
  end
```
