// drone/buy-4s-api.js: buy the 4S TIX API ($25b x FourSigmaMarketDataApiCost; needs TIX).
// 4.10 GB. Args: jobId json{cost, maxCost}. Unlocks getForecast/getVolatility for the
// stock-4s lobe. The brain decides (brain/market.js accessBuy); this drone only presses.
// No cash read: the game refuses on short cash. done.data {bought, cost}.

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
      "drone:buy-4s-api",
      id,
      false,
      `cost=${cost}>maxCost=${maxCost}`,
      { bought: false, cost: 0 },
    );
    return;
  }
  let ok = false;
  try {
    ok = ns.stock.purchase4SMarketDataTixApi() === true;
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
    "drone:buy-4s-api",
    id,
    ok,
    why,
    { bought: ok, cost: spent },
  );
}
