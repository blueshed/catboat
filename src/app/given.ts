// What a start answers of the features it made.

/** What a start answers of its features, on either database. `compute` is whether it is on: it may be off though the app asked for
 * it, where an assembly has a doc by one of its names. */
export const featuresGiven = <Trail, Undo>(made: { compute?: { on: () => boolean }; trail?: Trail; undo?: Undo }) => ({
  compute: !!made.compute?.on(),
  ...(made.trail && { trail: made.trail }),
  ...(made.undo && { undo: made.undo }),
});
