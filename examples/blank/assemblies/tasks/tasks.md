Tasks, kept to be done again, shared by whoever is in: each a wall of steps.

- `tasks`: every task (a-task: `name`, `steps` as they stand: `name`, `done`, `ready`; `by` and `at`, the last step done). `wall` says the same, for the wall. Make one: `add_thing {"doc": "tasks", "kind": "a-task", "fields": {"name": "Cup of tea"}}`.
- `task/<id>`: the task (the-task: `name`, `started`; `{"again": 1}` makes none of its steps done) and its steps (a-step: `name`, `how`, `done`, `ready`, `by`, `at`, `waits`: what it waits on, `then`: what waits on it, `can`: what it could wait on too).
- One thing is kept of order: a step waits on another. A step is added next of one (it waits on that one), while one (it waits on what that one waits on), or on its own (it waits on nothing): `add_thing {"doc": "task/1", "kind": "a-step", "fields": {"name": "Boil kettle", "next": 1}}`, or `"while": 2`.
- `edit_thing` of a step: `{"join": 3}`, it waits on that one too (refused if that would have it wait on itself); `{"unwait": 3}`, it doesn't; `{"done": 1}`, only once all it waits on is done. Removed, what waited on it waits on what it waited on.
