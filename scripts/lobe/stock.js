// lobe/stock.js: stock lobe entry, 12.6 GB. Started when: TIX owned, no 4S API, no shorts (brain/orders.js): the trader on prices, long only.
// The game bills every ns name a file reaches, so each variant is a file
// that binds exactly its names into `api` and hands it to the one core.
// Names: getPosition, getSaleGain, buyStock, sellStock, getMaxShares (the buy cap, read once an install); nextUpdate and getBonusTime are free.
// getPrice is not bound: bid/ask come from two 1-share getSaleGain reads (2 GB saved).

import { runStock } from "/lobe/stock/core.js";

/** @param {NS} ns */
export async function main(ns) {
  const market = ns["stock"];
  await runStock(ns, {
    getPosition: (sym) => {
      return market.getPosition(sym);
    },
    getSaleGain: (sym, shares, positionType) => {
      return market.getSaleGain(sym, shares, positionType);
    },
    buyStock: (sym, shares) => {
      return market.buyStock(sym, shares);
    },
    sellStock: (sym, shares) => {
      return market.sellStock(sym, shares);
    },
    getMaxShares: (sym) => {
      return market.getMaxShares(sym);
    },
    getBonusTime: () => {
      return market.getBonusTime();
    },
    nextUpdate: () => {
      return market.nextUpdate();
    },
  });
}
