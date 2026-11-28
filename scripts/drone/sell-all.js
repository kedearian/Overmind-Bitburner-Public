// drone/sell-all.js: sell every stock position, long and short, before an install.
// Static RAM: 10.6 GB
// An install wipes the book; the stock lobe's liquidate request sells it when the lobe reports, and this drone
// closes a book no lobe reported (a dark net gift): at once with no stock lobe placed, else at the liquidate stage's
// end (brain/sequence.js); os-brain.js runs it on home, else the drone host. Every call
// needs the TIX API (StockMarket.ts:40-44) and sellShort BN8 or SF8.2 (StockMarket.ts:163-165), so each sale
// is tried alone. Args: jobId -> done.data {sold, proceeds, left}. A position left unsold is wiped by the install.

import { sendDone } from "/core/ports.js";
import { messageOrError as errorMessage } from "/core/helpers.js";

const COMMISSION = 100e3; // the game's commission on each sale (StockMarketConstants.StockMarketCommission)

/** @param {NS} ns */
export async function main(ns) {
  ns.disableLog("ALL");
  const id = ns.args[0];
  const stockApi = ns.stock;
  let symbols = [];
  try {
    symbols = stockApi.getSymbols();
  } catch (err) {
    await sendDone(
      ns,
      "drone:sell-all",
      id,
      false,
      String(errorMessage(err)).slice(0, 80),
      { sold: 0, proceeds: 0, left: [] },
    );
    return;
  }
  let sold = 0;
  let proceeds = 0;
  const left = [];

  // the cash a sale pays (StockMarketHelpers.ts getSellTransactionGain): a long at the bid, a short at twice its average
  // less the ask, a commission off each
  function sellPosition(symbol, side, shares, averagePrice, sellCall) {
    if (!(shares > 0)) {
      return;
    }
    let salePrice = 0;
    try {
      salePrice = sellCall(symbol, shares);
    } catch {
      salePrice = 0;
    }
    if (!(salePrice > 0)) {
      left.push(`${symbol}:${side}`);
      return;
    }
    sold += 1;
    let gain;
    if (side === "long") {
      gain = salePrice * shares;
    } else {
      gain = shares * (2 * averagePrice - salePrice);
    }
    proceeds += gain - COMMISSION;
  }

  for (const symbol of symbols) {
    let position = null;
    try {
      position = stockApi.getPosition(symbol);
    } catch {
      position = null;
    }
    if (!position) {
      continue;
    }
    sellPosition(
      symbol,
      "long",
      position[0],
      position[1],
      (stockSymbol, count) => stockApi.sellStock(stockSymbol, count),
    );
    sellPosition(
      symbol,
      "short",
      position[2],
      position[3],
      (stockSymbol, count) => stockApi.sellShort(stockSymbol, count),
    );
  }
  let why = "";
  if (left.length > 0) {
    why = `left=${left.join(",")}`;
  }
  await sendDone(
    ns,
    "drone:sell-all",
    id,
    left.length === 0,
    why,
    { sold, proceeds: Math.round(proceeds), left },
  );
}
