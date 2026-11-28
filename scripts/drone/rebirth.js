// drone/rebirth.js: the breach callback. 3.60 GB (spawn 2.0).
// The game runs it on home in the new node, no args. spawn, not exec: home is back to
// 8 GB and the brain (5.75) will not fit beside us. Flagless: the brain reads its sticky
// mode block from the index, which lives on home through a node change.

const BRAIN = "os-brain.js";

/** @param {NS} ns */
export async function main(ns) {
  ns.disableLog("ALL");
  ns.tprint("[os:drone:rebirth] a new node; the brain wakes");
  ns.spawn(BRAIN, { threads: 1, spawnDelay: 500 });
}
