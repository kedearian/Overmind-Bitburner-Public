// worker/corp/ship.js: makes and cancels export routes. 41.60 GB
// (exportMaterial, cancelExportMaterial at 20 GB each). Together because routes serve in
// the order made: putting the product division first can mean cancel and remake behind it.
// Args: id, JSON [{operationName, args}]: route (src div, city, dst div, city, material, amount) |
// unroute (src div, city, dst div, city, material).
// Answers once on CORP_REPLY: done {results: [{operationName, ok, value|error}], failed}; a failed op
// never stops the rest, the lobe judges each answer alone.

import { runOps } from "/core/ops.js";

const FROM = "worker:corp-ship";

function perform(ns, op, args) {
  if (op === "route") {
    const fromDivision = String(args[0]);
    const fromCity = String(args[1]);
    const toDivision = String(args[2]);
    const toCity = String(args[3]);
    const material = String(args[4]);
    const amount = String(args[5]);
    return ns.corporation.exportMaterial(
      fromDivision,
      fromCity,
      toDivision,
      toCity,
      material,
      amount,
    );
  }
  if (op === "unroute") {
    const fromDivision = String(args[0]);
    const fromCity = String(args[1]);
    const toDivision = String(args[2]);
    const toCity = String(args[3]);
    const material = String(args[4]);
    return ns.corporation.cancelExportMaterial(
      fromDivision,
      fromCity,
      toDivision,
      toCity,
      material,
    );
  }
  throw new Error(`unknown op ${op}`);
}

/** @param {NS} ns */
export async function main(ns) {
  await runOps(ns, FROM, perform);
}
