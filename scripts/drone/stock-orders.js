// drone/stock-orders.js: the stock lobe's stop book, in BN8 or with Source-File 8 level 3 (GAME
// NetscriptFunctions/StockMarket.ts:178, 192, 203). 9.1 GB: getOrders, cancelOrder and placeOrder at 2.5 GB each.
// The three names cost 7.5 GB, so they live here and the stock lobe pays ns.run only.
// Args: json [[sym, shares, price, pos], ...]: the stop sell orders the game's book must hold, nothing else.
// It cancels every other order (stale ones after a restart, and orders placed by hand) and places the missing ones.
// Fire and forget: the lobe counts from its own lists (lobe/stock/core.js syncStops).

const STOP_SELL = "Stop Sell Order"; // GAME StockMarket/Enums.ts OrderType.StopSell (v3 matches values)

/** One order as text, so two orders compare equal when every field matches. */
function orderKey(sym, shares, price, pos) {
  return `${sym}|${shares}|${price}|${pos}`;
}

/** @param {NS} ns */
export async function main(ns) {
  ns.disableLog("ALL");
  const stockApi = ns.stock;
  try {
    let wantedText = ns.args[0];
    if (!wantedText) {
      wantedText = "[]";
    }
    const wanted = JSON.parse(String(wantedText));
    const keep = new Set(wanted.map((order) => orderKey(...order)));
    const have = new Set();
    for (const [sym, orders] of Object.entries(stockApi.getOrders())) {
      for (const order of orders) {
        const orderText = orderKey(
          sym,
          order.shares,
          order.price,
          order.position,
        );
        if (order.type === STOP_SELL && keep.has(orderText)) {
          have.add(orderText);
        } else {
          stockApi.cancelOrder(
            sym,
            order.shares,
            order.price,
            order.type,
            order.position,
          );
        }
      }
    }
    for (const order of wanted) {
      if (!have.has(orderKey(...order))) {
        stockApi.placeOrder(
          order[0],
          order[1],
          order[2],
          STOP_SELL,
          order[3],
        );
      }
    }
  } catch (err) {
    // a bad list or a throw from the game: logged, the drone exits clean (no error dialog)
    let errorText = err;
    if (err && err.message) {
      errorText = err.message;
    }
    ns.print(`stock-orders: ${errorText}`);
  }
}
