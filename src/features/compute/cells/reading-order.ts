// The order to work formulas out in: what one reads before it.

/** Groups the formulas in `keys` so that each comes after all that it reads. A group is one formula, or several that read
 * each other in a circle, which no order can put right. `readers` gives the formulas that read each one.
 *
 * This is Tarjan's algorithm for strongly connected components. It keeps its own stack of steps rather than calling itself,
 * so that a chain of thousands of formulas fits. */
export function inReadingOrder(keys: Iterable<string>, readers: Map<string, string[]>): string[][] {
  /** When each formula was first reached, by count. */
  const order = new Map<string, number>();
  /** The earliest formula still open that each one leads back to. */
  const earliest = new Map<string, number>();
  /** The formulas reached and in no group yet. */
  const open: string[] = [];
  const isOpen = new Set<string>();
  const groups: string[][] = [];

  const lower = (key: string, to: number) => earliest.set(key, Math.min(earliest.get(key)!, to));
  const reach = (key: string) => {
    order.set(key, order.size);
    earliest.set(key, order.get(key)!);
    open.push(key);
    isOpen.add(key);
    return { key, next: 0 };
  };
  const closeGroup = (first: string) => {
    const group = open.splice(open.lastIndexOf(first)).reverse();
    for (const key of group) isOpen.delete(key);
    groups.push(group);
  };

  for (const root of keys) {
    if (order.has(root)) continue;
    const steps = [reach(root)];
    while (steps.length) {
      const step = steps.at(-1)!;
      const { key } = step;
      const reader = readers.get(key)![step.next++];
      if (reader !== undefined) {
        if (!order.has(reader)) steps.push(reach(reader));
        else if (isOpen.has(reader)) lower(key, order.get(reader)!);
        continue;
      }
      steps.pop();
      const before = steps.at(-1);
      if (before) lower(before.key, earliest.get(key)!);
      if (earliest.get(key) === order.get(key)) closeGroup(key);
    }
  }
  // a group closes only after all that read it have, so the order wanted is the other way round
  return groups.reverse();
}
