// plan/dnet/promote.js: the dark net lobe's promote maths, pure, 0 GB: how long one
// promoteStock call takes, and the threads that hold a charge floor.
// Owner: the dnet lobe (lobe/dnet.js sizes its promote drones here); a brain planner may import it read-only.
// Formulas: Darknet.ts promoteStock.

/** Charisma, at least 0; a missing charisma counts as 0. */
function charismaOf(charisma) {
  let value = charisma;
  if (!value) {
    value = 0;
  }
  return Math.max(0, value);
}

/** One promoteStock call in ms (Darknet.ts promoteStock): threads do not shorten it. */
export function promoteCallMs(charisma) {
  return Math.max((8000 * 600) / (600 + charismaOf(charisma)), 200);
}

/** Threads that hold `charges` at each market cycle's low point (keeps 0.4 per 450 s cycle). */
export function promoteThreads(charisma, charges) {
  if (!(charges > 0)) {
    return 0;
  }
  const perCycle = ((500 + charismaOf(charisma)) / 500 / (promoteCallMs(charisma) / 1000)) * 450;
  const floorPer = (0.4 / 0.6) * perCycle;
  return Math.max(1, Math.ceil(charges / floorPer - 1e-9));
}
