// worker/corp/grow.js: grows offices and levels corp upgrades. 41.60 GB
// (upgradeOfficeSize, levelUpgrade at 20 GB each). After setup a round's budget splits
// between exactly these two buys, so they share a child.
// Args: id, JSON [{operationName, args}]: officeSize (division, city, seats) | level (upgrade name).
// Answers once on CORP_REPLY: done {results: [{operationName, ok, value|error}], failed}; a failed op
// never stops the rest, the lobe judges each answer alone.

import { runOps } from "/core/ops.js";
import { numberOrIfFalsy } from "/core/helpers.js";

const FROM = "worker:corp-grow";

function perform(ns, op, args) {
  if (op === "officeSize") {
    return ns.corporation.upgradeOfficeSize(String(args[0]), String(args[1]), numberOrIfFalsy(args[2], 3));
  }
  if (op === "level") {
    return ns.corporation.levelUpgrade(String(args[0]));
  }
  throw new Error(`unknown op ${op}`);
}

/** @param {NS} ns */
export async function main(ns) {
  await runOps(ns, FROM, perform);
}
