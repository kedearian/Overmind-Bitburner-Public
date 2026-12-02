// worker/hack.js: one hack, then exit. 1.75 GB (base 1.6, hack 0.10, getHackTime 0.05).
// Args (target, landing, id, index, mkt): the HGW lobe's adoptRunning rebuilds its flight
// from these, so the order is a contract. `landing` > 1e12 is an epoch ms: the duration is
// read here, in the same call that fixes it (NetscriptHelpers.tsx:610), so it lands exact.
// A smaller number is a plain additionalMsec. mkt = 1 nudges the prey's stock (BN8 push).
// No money check: the fraction cap bounds the strike.

/** @param {NS} ns */
export async function main(ns) {
  const target = String(ns.args[0]);
  let landing = Number(ns.args[1]);
  if (!landing) {
    landing = 0;
  }
  let delay = landing;
  if (landing > 1e12) {
    delay = landing - Date.now() - ns.getHackTime(target);
  }
  const pushStock = Number(ns.args[4]) === 1;
  await ns.hack(target, { additionalMsec: Math.max(0, Math.floor(delay)), stock: pushStock });
}
