// lobe/stock-short.js: stock lobe entry, 18.6 GB. Started when: TIX owned, no 4S API, and the game allows shorts (BN8 or SF8.2;
// brain/orders.js): the trader on prices with its short mirror. It binds two names more than lobe/stock.js and holds no logic.
// The game bills every ns name a file reaches, so each variant is a file
// that binds exactly its names into `api` and hands it to the one core.
// Names: getPosition, getSaleGain, buyStock, sellStock, buyShort, sellShort, getMaxShares (the buy cap, read once an install); nextUpdate and getBonusTime are free.
// run (1 GB): the stop book's drone (drone/stock-orders.js), sent only where the game takes orders (BN8 or SF8.3).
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
    buyShort: (sym, shares) => {
      return market.buyShort(sym, shares);
    },
    sellShort: (sym, shares) => {
      return market.sellShort(sym, shares);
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
    run: (file, stopList) => {
      return ns.run(file, { threads: 1, temporary: true }, stopList);
    },
  });
}
