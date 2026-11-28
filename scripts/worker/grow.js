// worker/grow.js: one grow, then exit. 1.80 GB (base 1.6, grow 0.15, getGrowTime 0.05).
// Args (target, landing, id, index, mkt), the same contract as worker/hack.js: adoptRunning
// reads them back. Landing > 1e12 = epoch ms, duration read in the same call; else a delay.
// mkt = 1 pushes the prey's stock up (BN8); only the leg pushing the wanted way carries it.

/** @param {NS} ns */
export async function main(ns) {
  const target = String(ns.args[0]);
  let landing = Number(ns.args[1]);
  if (!landing) {
    landing = 0;
  }
  let delay = landing;
  if (landing > 1e12) {
    delay = landing - Date.now() - ns.getGrowTime(target);
  }
  const pushStock = Number(ns.args[4]) === 1;
  await ns.grow(target, { additionalMsec: Math.max(0, Math.floor(delay)), stock: pushStock });
}
