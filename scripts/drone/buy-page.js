// drone/buy-page.js: buy what the Stock Market page's forecast needs: the WSE account ($200m) and 4S Market Data
// ($1b x FourSigmaMarketDataCost; NetscriptFunctions/StockMarket.ts:249-316). 6.70 GB. Args: jobId.
// The brain decides (brain/market.js accessBuy); the drone only presses. Each call answers true when its part is held
// already (a dark net gift, a hand buy), so ok says both are held now: the brain has no RAM left for the two reads.
// done.data {bought, cost: what left the wallet}.

import { sendDone } from "/core/ports.js";

/** @param {NS} ns */
export async function main(ns) {
  ns.disableLog("ALL");
  const cashBefore = ns.getServerMoneyAvailable("home");
  let ok = false;
  try {
    const hasAccount = ns.stock.purchaseWseAccount() === true;
    if (hasAccount) {
      ok = ns.stock.purchase4SMarketData() === true;
    }
  } catch {
    ok = false;
  }
  let why = "refused";
  if (ok) {
    why = "";
  }
  await sendDone(
    ns,
    "drone:buy-page",
    ns.args[0],
    ok,
    why,
    { bought: ok, cost: cashBefore - ns.getServerMoneyAvailable("home") },
  );
}
