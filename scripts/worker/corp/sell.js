// worker/corp/sell.js: material sell orders and Market-TA.II. 41.60 GB (sellMaterial,
// setMaterialMarketTA2 at 20 GB each). A produced material carries these two settings,
// set once each and then left alone.
// Args: id, JSON [{operationName, args}]: sellMat (division, city, material, amount, price) |
// taMat (division, city, material, on).
// Answers once on CORP_REPLY: done {results: [{operationName, ok, value|error}], failed}; a failed op
// never stops the rest, the lobe judges each answer alone.

import { runOps } from "/core/ops.js";

const FROM = "worker:corp-sell";

function perform(ns, op, args) {
  if (op === "sellMat") {
    const division = String(args[0]);
    const city = String(args[1]);
    const material = String(args[2]);
    const amount = String(args[3]);
    const price = String(args[4]);
    return ns.corporation.sellMaterial(
      division,
      city,
      material,
      amount,
      price,
    );
  }
  if (op === "taMat") {
    return ns.corporation.setMaterialMarketTA2(
      String(args[0]),
      String(args[1]),
      String(args[2]),
      args[3] !== false,
    );
  }
  throw new Error(`unknown op ${op}`);
}

/** @param {NS} ns */
export async function main(ns) {
  await runOps(ns, FROM, perform);
}
