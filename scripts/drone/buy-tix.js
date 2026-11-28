// drone/buy-tix.js: buy the TIX API ($5b, no WSE needed; StockMarket.ts:317-335). 4.10 GB.
// Args: jobId json{cost, maxCost}. One purchase name per file so no file pays for the others.
// The brain decides (brain/market.js accessBuy); the drone only presses. No cash read:
// the game refuses on short cash. done.data {bought, cost}.

import { sendDone } from "/core/ports.js";

/** @param {NS} ns */
export async function main(ns) {
  ns.disableLog("ALL");
  const id = ns.args[0];
  let order = {};
  try {
    let orderText = ns.args[1];
    if (!orderText) {
      orderText = "{}";
    }
    order = JSON.parse(String(orderText));
    if (!order) {
      order = {};
    }
  } catch {
    order = {};
  }
  let cost = Number(order.cost);
  if (!cost) {
    cost = 0;
  }
  let maxCost = Infinity;
  if (Number.isFinite(Number(order.maxCost))) {
    maxCost = Number(order.maxCost);
  }
  if (cost > maxCost) {
    await sendDone(
      ns,
      "drone:buy-tix",
      id,
      false,
      `cost=${cost}>maxCost=${maxCost}`,
      { bought: false, cost: 0 },
    );
    return;
  }
  let ok = false;
  try {
    ok = ns.stock.purchaseTixApi() === true;
  } catch {
    ok = false;
  }
  let why = "refused";
  let spent = 0;
  if (ok) {
    why = "";
    spent = cost;
  }
  await sendDone(
    ns,
    "drone:buy-tix",
    id,
    ok,
    why,
    { bought: ok, cost: spent },
  );
}
