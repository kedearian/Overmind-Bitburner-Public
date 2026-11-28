// worker/corp/warehouse.js: buys and levels warehouses. 41.60 GB (purchaseWarehouse,
// upgradeWarehouse at 20 GB each). The buy follows expandCity in the same setup pass and
// the levels eat the round-1 budget, so the two share a file.
// Args: id, JSON [{operationName, args}]: buyWarehouse (division, city) | levelWarehouse (division, city, levels).
// Answers once on CORP_REPLY: done {results: [{operationName, ok, value|error}], failed}; a failed op
// never stops the rest, the lobe judges each answer alone.

import { runOps } from "/core/ops.js";
import { numberOrIfFalsy } from "/core/helpers.js";

const FROM = "worker:corp-warehouse";

function perform(ns, op, args) {
  if (op === "buyWarehouse") {
    return ns.corporation.purchaseWarehouse(String(args[0]), String(args[1]));
  }
  if (op === "levelWarehouse") {
    return ns.corporation.upgradeWarehouse(String(args[0]), String(args[1]), numberOrIfFalsy(args[2], 1));
  }
  throw new Error(`unknown op ${op}`);
}

/** @param {NS} ns */
export async function main(ns) {
  await runOps(ns, FROM, perform);
}
