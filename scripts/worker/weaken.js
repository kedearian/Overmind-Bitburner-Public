// worker/weaken.js: one weaken, then exit. 1.80 GB (base 1.6, weaken 0.15, getWeakenTime 0.05).
// Args (target, landing, id, index): id and index only make the process unique and let
// adoptRunning rebuild the flight. Landing > 1e12 = epoch ms: the weaken time is read here,
// at the call, and the delay is the landing less now less that time.

/** @param {NS} ns */
export async function main(ns) {
  const target = String(ns.args[0]);
  let landing = Number(ns.args[1]);
  if (!landing) {
    landing = 0;
  }
  let delay = landing;
  if (landing > 1e12) {
    delay = landing - Date.now() - ns.getWeakenTime(target);
  }
  await ns.weaken(target, { additionalMsec: Math.max(0, Math.floor(delay)) });
}
