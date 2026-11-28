// worker/corp/expand.js: opens divisions and cities. 41.60 GB (expandIndustry,
// expandCity at 20 GB each). The ops come as a pair: a new division, then its five
// other cities.
// Args: id, JSON [{operationName, args}]: industry (type, division) | city (division, city).
// Answers once on CORP_REPLY: done {results: [{operationName, ok, value|error}], failed}; a failed op
// never stops the rest, the lobe judges each answer alone.

import { runOps } from "/core/ops.js";

const FROM = "worker:corp-expand";

function perform(ns, op, args) {
  if (op === "industry") {
    return ns.corporation.expandIndustry(String(args[0]), String(args[1]));
  }
  if (op === "city") {
    return ns.corporation.expandCity(String(args[0]), String(args[1]));
  }
  throw new Error(`unknown op ${op}`);
}

/** @param {NS} ns */
export async function main(ns) {
  await runOps(ns, FROM, perform);
}
