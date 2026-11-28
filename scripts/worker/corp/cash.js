// worker/corp/cash.js: bribes factions. 21.60 GB (bribe at 20 GB).
// The op is `sway`: a bare `bribe` identifier in a caller bills it 20 GB.
// Args: id, JSON [{operationName, args}]: sway (faction, cash) -> boolean.
// Answers once on CORP_REPLY: done {results: [{operationName, ok, value|error}], failed}; a refused or
// thrown op never stops the rest.

import { runOps } from "/core/ops.js";
import { numberOrIfFalsy } from "/core/helpers.js";

const FROM = "worker:corp-cash";

function perform(ns, op, args) {
  if (op === "sway") {
    // a refused bribe answers false, no throw: a failed op, never counted paid
    if (!ns.corporation.bribe(String(args[0]), numberOrIfFalsy(args[1], 0))) {
      throw new Error("bribe refused");
    }
    return true;
  }
  throw new Error(`unknown op ${op}`);
}

/** @param {NS} ns */
export async function main(ns) {
  await runOps(ns, FROM, perform);
}
