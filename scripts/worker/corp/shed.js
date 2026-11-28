// worker/corp/shed.js: sells one division to pull a stalled corp back up. 21.60 GB
// (sellDivision at 20 GB), the smallest child: a corp under zero funds has usually lost the
// fight for RAM too, and 21.60 lands where 61.60 does not. No undo: the game deletes the
// division with its offices, warehouses, research and products, refunds half the build.
// Op is `shed`: a bare `sellDivision` identifier in a caller bills 20 GB.
// Args: id, JSON [{operationName, args}]: shed (division) -> null.
// Answers once on CORP_REPLY: done {results: [{operationName, ok, value|error}], failed}; a failed op
// never stops the rest.

import { runOps } from "/core/ops.js";

const FROM = "worker:corp-shed";

function perform(ns, op, args) {
  if (op === "shed") {
    return ns.corporation.sellDivision(String(args[0]));
  }
  throw new Error(`unknown op ${op}`);
}

/** @param {NS} ns */
export async function main(ns) {
  await runOps(ns, FROM, perform);
}
