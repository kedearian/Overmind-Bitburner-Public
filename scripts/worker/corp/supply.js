// worker/corp/supply.js: Smart Supply switch, bulk buys, standing buys. 61.60 GB (setSmartSupply, bulkPurchase,
// buyMaterial at 20 GB each). Inputs and boosts go by bulkPurchase, paid at once with a funds check (Actions.ts:357).
// buyMaterial sets a per-second order the game charges every cycle with no funds check (Division.ts:509-519): the lobe
// only ever sets it to 0 (plan/corp/supply.js zeroBuys: a stop, the brain away).
// Args: id, JSON [{operationName, args}]: smartOn (division, city, enabled) | bulk (division, city, material,
// units) | buy (division, city, material, units a second).
// Answers once on CORP_REPLY: done {results: [{operationName, ok, value|error}], failed}; a failed op
// never stops the rest, the lobe judges each answer alone.

import { runOps } from "/core/ops.js";
import { numberOrIfFalsy } from "/core/helpers.js";

const FROM = "worker:corp-supply";

function perform(ns, op, args) {
  if (op === "smartOn") {
    return ns.corporation.setSmartSupply(String(args[0]), String(args[1]), args[2] !== false);
  }
  if (op === "bulk") {
    return ns.corporation.bulkPurchase(
      String(args[0]),
      String(args[1]),
      String(args[2]),
      numberOrIfFalsy(args[3], 0),
    );
  }
  if (op === "buy") {
    return ns.corporation.buyMaterial(
      String(args[0]),
      String(args[1]),
      String(args[2]),
      Math.max(0, numberOrIfFalsy(args[3], 0)),
    );
  }
  throw new Error(`unknown op ${op}`);
}

/** @param {NS} ns */
export async function main(ns) {
  await runOps(ns, FROM, perform);
}
