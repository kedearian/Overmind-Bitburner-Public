// drone/sing/shop.js: buy the TOR router and darkweb programs in the given order (`shop`).
// The router comes first: without it no program sells.
// Gotchas: the order is the brain's (router and openers first); this
// never sorts by price. purchaseTor and purchaseProgram answer true for something already
// owned, so fileExists tells a real spend from a no-op (`owned`). The first false stops the
// rest: short cash or no router, and the brain re-plans either way.
// RAM: 1.7 + 4 x m (purchaseTor 2, purchaseProgram 2, fileExists 0.1). Table 1.7 + 4.
// Args: jobId json {items: ["tor", "BruteSSH.exe", ...]}.
// done.data {result: {bought, refused: [{item, why}], owned}}.

import { sendDone, oneWord } from "/core/ports.js";
import { messageOrError as errorMessage } from "/core/helpers.js";

const WHO = "drone:sing-shop";

/** @param {NS} ns */
export async function main(ns) {
  ns.disableLog("ALL");
  const id = ns.args[0];
  let job = null;
  try {
    job = JSON.parse(String(ns.args[1]));
  } catch {
    job = null;
  }
  if (!job || !Array.isArray(job.items)) {
    await sendDone(
      ns,
      WHO,
      id,
      false,
      "badArgs",
      null,
    );
    return;
  }
  const items = job.items.map(String);
  const result = { bought: [], refused: [], owned: [] };
  try {
    for (const item of items) {
      const isRouter = item.toLowerCase() === "tor";
      if (!isRouter && ns.fileExists(item, "home")) {
        result.owned.push(item);
        continue;
      }
      let bought;
      if (isRouter) {
        bought = ns.singularity.purchaseTor() === true;
      } else {
        bought = ns.singularity.purchaseProgram(item) === true;
      }
      if (!bought) {
        result.refused.push({ item, why: "refused" });
        break;
      }
      result.bought.push(item);
    }
    // ok:false only when nothing at all landed: a partial haul is still a haul.
    const ok = result.refused.length === 0 || result.bought.length > 0;
    let stop = "";
    if (result.refused.length > 0) {
      stop = ` stop=${oneWord(result.refused[0].item)}`;
    }
    await sendDone(
      ns,
      WHO,
      id,
      ok,
      `bought=${result.bought.length}/${items.length}${stop}`,
      { result },
    );
  } catch (err) {
    await sendDone(
      ns,
      WHO,
      id,
      false,
      `threw=${oneWord(errorMessage(err))}`,
      { result },
    );
  }
}
