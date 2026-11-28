// drone/sing/rebuy.js: delete and buy again a darkweb program, for Intelligence exp.
// Each real buy gives 0.0003 Int exp (GAME Singularity.ts:456); an owned program gives a free `true` and no exp
// (:435-437), so it is removed before each buy. The brain sends a program no rule needs (ServerProfiler.exe).
// Spend: maxCost over the burst's `ms`, at most its share of the time passed, and never cash under `keep`. The game is one
// thread: at most `stretch` buys, then a PAUSE_MS yield. Money moves only while we yield, so the cash is read once a stretch.
// The pause caps the drone's share of the thread: about 4% at about 1 us a buy.
// buyMs, the time inside the stretches, gives the real time a buy (buyMs / buys) before a shorter pause is chosen.
// RAM: 2.3 + 2 x m (purchaseProgram 2; rm 0.6, getServerMoneyAvailable 0.1; m = 16/4/1 by SF4, 1 in BN4).
// Args: jobId json {program, price, stretch, keep, ms, maxCost}. done.data {result: {buys, spent, buyMs}}.

import { sendDone, oneWord } from "/core/ports.js";
import { messageOrError as errorMessage, numberOrZero } from "/core/helpers.js";

const WHO = "drone:sing-rebuy";
const PAUSE_MS = 100; // after every stretch: at most 10 stretches a second (brain/market.js REBUY_PER_S)

/** @param {NS} ns */
export async function main(ns) {
  ns.disableLog("ALL");
  const id = ns.args[0];
  let request = {};
  try {
    let requestText = ns.args[1];
    if (!requestText) {
      requestText = "{}";
    }
    request = JSON.parse(String(requestText));
    if (!request) {
      request = {};
    }
  } catch {
    request = {};
  }
  const price = numberOrZero(request.price);
  const stretch = numberOrZero(request.stretch);
  const keep = numberOrZero(request.keep);
  const ms = numberOrZero(request.ms);
  const maxCost = numberOrZero(request.maxCost);
  const result = { buys: 0, spent: 0, buyMs: 0 };
  const startedAt = Date.now();
  let why = "badArgs";
  if (request.program && price > 0 && stretch > 0) {
    why = "time";
  }
  try {
    while (Date.now() - startedAt < ms && why === "time") {
      let cash = ns.getServerMoneyAvailable("home");
      const stretchStart = performance.now();
      const allowed = (maxCost * Math.min(ms, Date.now() - startedAt)) / ms;
      for (let count = 0; count < stretch && cash - price >= keep && result.spent + price <= allowed; count++) {
        ns.rm(request.program, "home");
        if (ns.singularity.purchaseProgram(request.program) !== true) {
          why = "refused";
          break;
        }
        cash -= price;
        result.spent += price;
        result.buys += 1;
      }
      result.buyMs += performance.now() - stretchStart;
      await ns.asleep(PAUSE_MS);
    }
    result.buyMs = Math.round(result.buyMs);
    await sendDone(
      ns,
      WHO,
      id,
      why === "time",
      `buys=${result.buys} buyMs=${result.buyMs} stop=${why}`,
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
