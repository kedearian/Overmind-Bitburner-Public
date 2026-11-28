// worker/corp/product.js: starts and discontinues products. 41.60 GB (makeProduct,
// discontinueProduct at 20 GB each). The two ends of the product loop: the worst of a full
// shelf goes, then a new one starts, in that order.
// Args: id, JSON [{operationName, args}]: make (division, city, name, design, marketing) | drop (division, product).
// Answers once on CORP_REPLY: done {results: [{operationName, ok, value|error}], failed}; a failed op
// never stops the rest, the lobe judges each answer alone.

import { runOps } from "/core/ops.js";
import { numberOrIfFalsy } from "/core/helpers.js";

const FROM = "worker:corp-product";

function perform(ns, op, args) {
  if (op === "make") {
    const division = String(args[0]);
    const city = String(args[1]);
    const productName = String(args[2]);
    const design = numberOrIfFalsy(args[3], 0);
    const marketing = numberOrIfFalsy(args[4], 0);
    return ns.corporation.makeProduct(
      division,
      city,
      productName,
      design,
      marketing,
    );
  }
  if (op === "drop") {
    return ns.corporation.discontinueProduct(String(args[0]), String(args[1]));
  }
  throw new Error(`unknown op ${op}`);
}

/** @param {NS} ns */
export async function main(ns) {
  await runOps(ns, FROM, perform);
}
