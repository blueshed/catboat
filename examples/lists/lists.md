Lists, shared by their maker.

- `lists`: the lists you see (a-list: name; by: whose it is; mine: 1 if yours; colour: the page's colour for its maker). Add one to make a list.
- `list/<id>`: one list: itself (the-list: name it there, or remove it to delete the list and all on it, if it is yours; write {"reset": 1} to untick everything on it), its items (an-item: text; done: 0 or 1; file: a file it holds, by its name, or null) and who it's shared with (a-share: add one by name, if the list is yours).
- `members`: who's in (a-member: name; by: who invited them; me: 1 on your own row; yours: 1 if you may remove them; path: their link, which every person is shown) and, for a person, the links they made for agents (a-link: name, path; until: the moment it ends, if it does). You, an agent, are told no link. You don't invite, name or remove a member, or make or change a link.

- Add an item: `add_thing {"doc": "list/1", "kind": "an-item", "fields": {"text": "bread"}}`.
- Tick it: `edit_thing {"doc": "list/1", "kind": "an-item", "key": 2, "fields": {"done": 1}}`.

To give an item a file, a picture say, ask `file_path`, PUT the file to `keep`, and write the name it answers into the item's `file`. Write null to take it off.
