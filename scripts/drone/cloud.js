// drone/cloud.js: buy and upgrade cloud servers in the brain's order. 4.10 GB.
// Args: jobId json{buys: [{operationName: "buy", ramGigabytes, name, cost} | {operationName: "upgrade", host, ramGigabytes, cost}], maxCost}.
// brain/market.js cloudBuy prices, sizes and names every row; the drone presses, in order, and stops at
// the first refusal or the first row that would pass maxCost. Powers of two only.
// Gotcha: no cash or price read (0.35 GB the budget has not got): the game refuses on short
// cash, so a refusal reads "refused", not the shortfall.
// done.data {done: [{operationName, host, ramGigabytes, cost}], refused: [{operationName, host, ramGigabytes, why}], spent}.

import { sendDone } from "/core/ports.js";
import { messageOrError as errorMessage } from "/core/helpers.js";

/** True for a whole number of GB that is 2 or more and a power of two. */
function isPowerOfTwo(gb) {
  if (!Number.isInteger(gb) || gb < 2) {
    return false;
  }
  // a power of two has one bit set, so clearing its lowest set bit leaves zero
  return (gb & (gb - 1)) === 0;
}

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
  let rows = [];
  if (Array.isArray(order.buys)) {
    rows = order.buys;
  }
  let maxCost = Infinity;
  if (Number.isFinite(Number(order.maxCost))) {
    maxCost = Number(order.maxCost);
  }
  const done = [];
  const refused = [];
  let spent = 0;
  for (const row of rows) {
    const gb = Number(row.ramGigabytes);
    let cost = Number(row.cost);
    if (!cost) {
      cost = 0;
    }
    let host = "";
    if (row.operationName === "buy") {
      if (row.name) {
        host = String(row.name);
      }
    } else if (row.host) {
      host = String(row.host);
    }
    let why = "";
    if (!isPowerOfTwo(gb)) {
      why = `gb=${row.ramGigabytes} not a power of two`;
    } else if (!host) {
      why = "no name";
    } else if (spent + cost > maxCost) {
      why = `spent=${spent + cost}>maxCost=${maxCost}`;
    }
    if (!why) {
      let got = "";
      try {
        if (row.operationName === "buy") {
          const newName = ns.cloud.purchaseServer(host, gb);
          if (newName) {
            got = newName;
          }
        } else if (row.operationName === "upgrade") {
          if (ns.cloud.upgradeServer(host, gb) === true) {
            got = host;
          }
        } else {
          why = `op=${row.operationName}`;
        }
      } catch (err) {
        why = String(errorMessage(err)).slice(0, 80);
      }
      if (got) {
        done.push({
          operationName: row.operationName,
          host: got,
          ramGigabytes: gb,
          cost,
        });
        spent += cost;
        continue;
      }
      if (!why) {
        why = "refused";
      }
    }
    refused.push({
      operationName: row.operationName,
      host,
      ramGigabytes: gb,
      why,
    });
    break; // the first refusal ends the run: each row is priced on the rows before it
  }
  let firstWhy = "";
  if (refused.length > 0) {
    firstWhy = refused[0].why;
  }
  await sendDone(
    ns,
    "drone:cloud",
    id,
    refused.length === 0,
    firstWhy,
    { done, refused, spent },
  );
}
