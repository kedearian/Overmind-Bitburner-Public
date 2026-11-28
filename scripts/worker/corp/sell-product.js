// worker/corp/sell-product.js: product sell orders and Market-TA.II, the product twin of
// sell.js. 41.60 GB (sellProduct, setProductMarketTA2 at 20 GB each).
// Args: id, JSON [{operationName, args}]: sellProd (division, city, product, amount, price, all cities) |
// taProd (division, product, on).
// Answers once on CORP_REPLY: done {results: [{operationName, ok, value|error}], failed}; a failed op
// never stops the rest, the lobe judges each answer alone.

import { runOps } from "/core/ops.js";

const FROM = "worker:corp-sell-product";

function perform(ns, op, args) {
  if (op === "sellProd") {
    const division = String(args[0]);
    const city = String(args[1]);
    const productName = String(args[2]);
    const amount = String(args[3]);
    const price = String(args[4]);
    const allCities = args[5] !== false;
    return ns.corporation.sellProduct(
      division,
      city,
      productName,
      amount,
      price,
      allCities,
    );
  }
  if (op === "taProd") {
    return ns.corporation.setProductMarketTA2(String(args[0]), String(args[1]), args[2] !== false);
  }
  throw new Error(`unknown op ${op}`);
}

/** @param {NS} ns */
export async function main(ns) {
  await runOps(ns, FROM, perform);
}
