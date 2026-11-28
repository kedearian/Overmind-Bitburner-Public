// worker/dnet/free.js: frees one dark net server's host-owned RAM with every thread it has. 2.7 GB a thread.
// memoryReallocation frees 0.04 x 0.92^(difficulty+1) x threads x (1 + charisma/100) GB a
// call (ramblock.ts getRamBlockRemoved), so threads are the pace, and this file names little else: 2.7 GB a
// thread against the looter's 5.9. A freed block drops a cache.
// Exec args: [target] (default: this host). The target needs a direct link and root (the scout's neighbors).
// Every scout linked to the block starts one and restarts it fatter: it exits when this host's room would double its
// threads (every call, ~1-8 s), when the block is gone, when the target moves away, on the push stand
// (STAND_FILE "push" on this host: the push pad) or the walk stand ("walk:<lab>": the walker's room), or on a code change.
// Posts agent rows {role: "free", target, threads, calls, gb} on DNET_FIND. We take the RAM; the owner keeps the bill.

import { PORT, peekAtVersion, post } from "/core/ports.js";
import { AGENT_FILES, STAND_FILE, WIRE_VERSION, findBody, shouldRetire, stampOf } from "/plan/dnet/book.js";

const NOTE_MS = 30000; // agent row cadence: the 50-slot DNET_FIND (Settings.ts:41); agentStaleMs 90 s outlives two

/** Number(value), or the fallback when that is 0 or NaN. */
function numberOrIfFalsy(value, fallback) {
  const result = Number(value);
  if (result) {
    return result;
  }
  return fallback;
}

/** The view's stamp, or the empty view itself. */
function viewStamp(view) {
  if (view) {
    return view.stamp;
  }
  return view;
}

/** @param {NS} ns */
export async function main(ns) {
  ns.disableLog("ALL");
  const thisScript = ns.self();
  const host = thisScript.server;
  let targetArg = ns.args[0];
  if (!targetArg) {
    targetArg = host;
  }
  const target = String(targetArg);
  const threads = Math.max(1, numberOrIfFalsy(thisScript.threads, 1));
  const key = `${host}#free:${target}`;
  const ownStamp = stampOf(AGENT_FILES.map((fileName) => ns.read(fileName)));
  const row = {
    key,
    role: "free",
    target,
    threads,
    calls: 0,
    ramGigabytes: 0,
  };

  // gone: the lobe drops the row at once, so the target is free to staff again
  function postRow(gone) {
    const rowData = { ...row };
    if (gone) {
      rowData.gone = true;
    }
    const find = findBody(
      "agent",
      host,
      key,
      rowData,
    );
    return post(ns, PORT["DNET_FIND"], find);
  }

  function blockedRamLeft() {
    try {
      return numberOrIfFalsy(ns.dnet.getBlockedRam(target), 0);
    } catch {
      return 0;
    }
  }

  let notedAt = 0;
  for (;;) {
    const view = peekAtVersion(ns, PORT["DNET_MAZE"], WIRE_VERSION);
    const blockedBefore = blockedRamLeft();
    // the push pad's room goes to the push (policy.js pushPad); a drone freeing the pad's OWN block stays: that room is the push's
    // next. The walker's host is the walker's whole (2.1 GB a thread, up to 128): every free drone there goes, its own block's too
    let standText = ns.read(STAND_FILE);
    if (!standText) {
      standText = "";
    }
    const standWord = String(standText);
    let stand = "";
    if ((standWord === "push" && target !== host) || standWord.startsWith("walk:")) {
      stand = "stand";
    }
    let exitReason = "";
    if (shouldRetire(ownStamp, viewStamp(view))) {
      exitReason = "stamp";
    } else if (stand) {
      exitReason = stand;
    } else if (blockedBefore <= 0) {
      exitReason = "clear";
    } else if (roomToGrow(ns, host, threads)) {
      exitReason = "grow";
    }
    if (exitReason) {
      ns.print(`[dnet-free] chose exit because why=${exitReason} target=${target} calls=${row.calls} gb=${row.ramGigabytes.toFixed(1)}`);
      postRow(true);
      return;
    }
    let reallocation = null;
    try {
      reallocation = await ns.dnet.memoryReallocation(target);
    } catch {
      reallocation = null;
    }
    if (!reallocation || !reallocation.success) {
      // 351 (moved away), 503 (offline), 454 (nothing left): nothing more to do here
      let codeText = "throw";
      if (reallocation) {
        codeText = reallocation.code;
      }
      ns.print(`[dnet-free] chose exit because code=${codeText} target=${target}`);
      postRow(true);
      return;
    }
    row.calls += 1;
    row.ramGigabytes += Math.max(0, blockedBefore - blockedRamLeft());
    if (Date.now() - notedAt >= NOTE_MS) {
      notedAt = Date.now();
      postRow(false);
    }
  }
}

/** The room on `host` would double this drone: exit, the scout starts it again with every thread that fits. */
function roomToGrow(ns, host, threads) {
  let ramPerThread = 0;
  try {
    ramPerThread = numberOrIfFalsy(ns.self().ramUsage, 0);
  } catch {
    ramPerThread = 0;
  }
  if (ramPerThread <= 0) {
    return false;
  }
  let freeRam = 0;
  try {
    freeRam = Math.max(0, ns.getServerMaxRam(host) - ns.getServerUsedRam(host));
  } catch {
    freeRam = 0;
  }
  return Math.floor(freeRam / ramPerThread) >= threads;
}
