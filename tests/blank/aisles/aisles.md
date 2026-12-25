Aisles group items inside a list (`list/<id>`). Each item (`an-item`) may say its aisle, by the aisle's name.

- `edit_thing` an `an-item` with `{"aisle": "Produce"}` to put it there, which makes the aisle where the list has none of that name; with `{"aisle": null}` to take it out.
- An aisle (`an-aisle`) is said in `list/<id>`, holding its items, while it has one.
