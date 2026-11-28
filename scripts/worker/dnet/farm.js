// worker/dnet/farm.js: the charisma farm. Bleeds darkweb in a loop; each call pays charisma exp.
// Static RAM: 2.2 GB (heartbleed 0.6). Charisma gates the mazes (300-4000); this loop gives about
// 1.58m exp/s at 156 threads (28 ms a call).
// Runs on home only (darkweb links to home and nothing else ordinary). The lobe execs it: args <gen> <slot>;
// it exits when DNET_GEN's gen differs (missing port = keep on).
// Gotchas: a bleed pays 50 (500 + C) / 500 exp per call whatever the threads; threads only shorten the call,
// down to the 28 ms floor (lobe/dnet-cfg.js farmPerAtFloor). peek leaves darkweb's log for the scouts.
// Slot x STAGGER_MS on start spreads the rows, one every 75 ms at any process count, so DNET_FIND (50 slots) gets no burst.

import { PORT, peekOne, post } from "/core/ports.js";
import { WIRE_VERSION, findBody } from "/plan/dnet/book.js";
import { dnetFarmExpPerCall } from "/plan/dnet/data.js";

const DARKWEB = "darkweb";
const GEN_MS = 5000; // generation check: a new shape waits at most this long for the old RAM
const NOTE_MS = 30000; // agent row cadence: 128 farm rows a 30 s window, under DNET_FIND's 50 a second; agentStaleMs 90 s keeps them
const STAGGER_MS = 75; // 128 slots start over 9.6 s: 13 rows a second, as 64 slots gave
const ERROR_WAIT_MS = 1000; // a throwing call must not spin the loop

/** Number(value), or the fallback when that is 0 or NaN. */
function numberOrIfFalsy(value, fallback) {
  const result = Number(value);
  if (result) {
    return result;
  }
  return fallback;
}

/** The generation on DNET_GEN, or null (lobe away or a foreign body: keep farming). */
export function readLiveGeneration(body) {
  if (!body) {
    return null;
  }
  if (typeof body !== "object") {
    return null;
  }
  if (body.formatVersion !== WIRE_VERSION) {
    return null;
  }
  if (!Number.isFinite(Number(body.gen))) {
    return null;
  }
  return Number(body.gen);
}

/** @param {NS} ns */
export async function main(ns) {
  ns.disableLog("ALL");
  const gen = numberOrIfFalsy(ns.args[0], 0);
  const slot = numberOrIfFalsy(ns.args[1], 0);
  const thisScript = ns.self();
  if (thisScript.server !== "home") {
    ns.print(`[dnet-farm] chose exit because host=${thisScript.server} need=home`);
    return;
  }
  const threads = Math.max(1, numberOrIfFalsy(thisScript.threads, 1));
  const key = `home#farm${thisScript.pid}`;

  function postRow(extra) {
    const rowData = {
      key,
      role: "farm",
      threads,
      gen,
      slot,
      ...extra,
    };
    const find = findBody(
      "agent",
      "home",
      key,
      rowData,
    );
    return post(ns, PORT["DNET_FIND"], find);
  }

  await ns.sleep(slot * STAGGER_MS);
  let tally = {
    calls: 0,
    good: 0,
    callMsTotal: 0,
    from: Date.now(),
  };
  let totalCalls = 0;
  let genCheckedAt = Date.now();
  for (;;) {
    const callStartedAt = Date.now();
    let ok = false;
    try {
      const bleedResult = await ns.dnet.heartbleed(DARKWEB, { peek: true });
      if (bleedResult && bleedResult.success) {
        ok = true;
      }
    } catch {
      await ns.sleep(ERROR_WAIT_MS);
    }
    tally.calls += 1;
    tally.callMsTotal += Date.now() - callStartedAt;
    if (ok) {
      tally.good += 1;
    }
    const now = Date.now();
    if (now - genCheckedAt >= GEN_MS) {
      genCheckedAt = now;
      const liveGeneration = readLiveGeneration(peekOne(ns, PORT["DNET_GEN"]));
      if (liveGeneration !== null && liveGeneration !== gen) {
        ns.print(`[dnet-farm] chose exit because gen=${gen} live=${liveGeneration}`);
        postRow({ gone: true }); // the lobe drops the row at once
        return;
      }
    }
    // the first row goes early: the lobe counts the procs off it
    let rowEveryMs = GEN_MS;
    if (totalCalls) {
      rowEveryMs = NOTE_MS;
    }
    if (now - tally.from < rowEveryMs) {
      continue;
    }
    totalCalls += tally.calls;
    const mazeView = peekOne(ns, PORT["DNET_MAZE"]);
    let charisma = 0;
    if (mazeView && mazeView.formatVersion === WIRE_VERSION) {
      charisma = numberOrIfFalsy(mazeView.charisma, 0);
    }
    const seconds = Math.max(0.001, (now - tally.from) / 1000);
    let msPerCall = 0;
    if (tally.calls) {
      msPerCall = tally.callMsTotal / tally.calls;
    }
    // the model's figure: calls that landed x the formula's exp per call, not a charisma exp delta
    const expPerS = (tally.good * dnetFarmExpPerCall(charisma)) / seconds;
    postRow({ calls: totalCalls, msPerCall, expPerS });
    tally = {
      calls: 0,
      good: 0,
      callMsTotal: 0,
      from: now,
    };
  }
}
