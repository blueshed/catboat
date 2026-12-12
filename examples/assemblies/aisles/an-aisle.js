const { Thing, define, template } = lightsail;
const display = template(`<input part="name" aria-label="Aisle" /><slot></slot>`);
/** An aisle: its name, written where it stands, and the items it holds. */
define(
  "an-aisle",
  class extends Thing {
    static observedAttributes = ["name"];
    constructor() {
      super(display);
      this.names(this.$("name"));
    }
    render() {
      this.named(this.$("name"), true);
    }
  },
);
