// worker/corp/found.js: founds the corp and buys one-time unlocks. 41.60 GB
// (createCorporation, purchaseUnlock at 20 GB each). One-shots: the founding, the two APIs
// a self-funded corp needs, Smart Supply in round 1, Export in round 2.
// Args: id, JSON [{operationName, args}]: create (name, selfFund) | unlock (name).
// Answers once on CORP_REPLY: done {results: [{operationName, ok, value|error}], failed}; a failed op
// never stops the rest, the lobe judges each answer alone.

import { runOps } from "/core/ops.js";

const FROM = "worker:corp-found";

function perform(ns, op, args) {
  if (op === "create") {
    return ns.corporation.createCorporation(String(args[0]), args[1] === true);
  }
  if (op === "unlock") {
    return ns.corporation.purchaseUnlock(String(args[0]));
  }
  throw new Error(`unknown op ${op}`);
}

/** @param {NS} ns */
export async function main(ns) {
  await runOps(ns, FROM, perform);
}
