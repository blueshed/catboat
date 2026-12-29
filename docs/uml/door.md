# The agent's door, in UML

How an agent reads and writes an app over MCP. A test runs the code and compares what it does with these diagrams
(`tests/core/uml/door.test.ts`), so a diagram is changed with the code.

## The parts, and which asks which

- [`mcp`](../../src/features/door/mcp.ts) is the route. It checks the link and the message, and answers over HTTP.
- [`AgentTools`](../../src/features/door/tools/tools.ts) is the resource: the tools an agent has. It knows of no request.
- [`AppInstructions`](../../src/features/door/instructions.ts) is what an agent is told of the app.
- [`Store`](../../src/store/store.ts) is where the app's files are, so that an agent can be shown a picture.
- [`Catboat`](../../src/runtime/loop.ts) is the runtime loop. It reads and writes the docs, and knows whose a link is.

An arrow says what one part asks another for. `…` is where a part has more than is drawn.

```mermaid
classDiagram
  class mcp {
    <<route>>
    /mcp/:token
  }
  class AgentTools {
    <<resource>>
    list
    use()
  }
  class AppInstructions {
    <<what an agent is told>>
    read()
  }
  class Store {
    <<folder or bucket>>
    file()
  }
  class Catboat {
    <<runtime loop>>
    read()
    write()
    whoHas()
    finish()
    …
  }
  mcp --> AgentTools : use
  mcp --> Catboat : whoHas, unavailable, finish
  AgentTools --> AppInstructions : read
  AgentTools --> Store : file
  AgentTools --> Catboat : list, hasView, read, open, write, close, whoHas, hasAssembliesFor
  AppInstructions --> Catboat : read, hasAssembliesFor
```

## An agent changes a thing

The route asks whose the link is before it reads the message, and again after, as the link may have been replaced meanwhile. If it is
replaced later still, during the write, the agent is told that its link opens nothing.

```mermaid
sequenceDiagram
  participant Agent
  participant mcp
  participant AgentTools
  participant Catboat
  Agent->>mcp: edit_thing
  mcp->>Catboat: unavailable
  mcp->>Catboat: whoHas
  mcp->>Catboat: whoHas
  mcp->>Catboat: finish
  mcp->>AgentTools: use
  AgentTools->>Catboat: hasView
  AgentTools->>Catboat: open
  AgentTools->>Catboat: write
  alt the link still stands
    AgentTools->>Catboat: read
    AgentTools->>Catboat: close
    mcp-->>Agent: 200
  else it was replaced during the write
    AgentTools->>Catboat: close
    mcp-->>Agent: 404
  end
```
