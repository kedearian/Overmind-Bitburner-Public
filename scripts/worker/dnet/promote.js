// worker/dnet/promote.js: stock propaganda for one symbol.
// Each promoteStock adds threads x (500 + C)/500 charges, which multiply the stock's
// volatility (to 4x), so every edge the stock lobe trades moves faster. Off by default;
// the lobe names the target in view.promote {stockSymbol, threads, gen} on a market node.
// Exec args: <sym> <gen>. Exits when view.promote is null or names another sym/gen, after
// three failed calls in a row, or on an agent code change. No view (lobe away) = keep on.
// Gotchas: promoteStock works only from a dark net server; nothing ever needs to kill this.

import { PORT, peekAtVersion, post } from "/core/ports.js";
import { AGENT_FILES, WIRE_VERSION, findBody, shouldRetire, stampOf } from "/plan/dnet/book.js";

const MAX_FAILURES = 3;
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

/** Why a promote drone stops for this view, or "" to go on. Pure. */
export function promoteStopReason(view, sym, gen) {
  if (!view) {
    return "";
  }
  const promoteOrder = view.promote;
  if (!promoteOrder || typeof promoteOrder !== "object") {
    return "promoteOff";
  }
  if (promoteOrder.stockSymbol !== sym) {
    return `sym=${promoteOrder.stockSymbol}`;
  }
  const orderGen = numberOrIfFalsy(promoteOrder.gen, 0);
  if (orderGen !== gen) {
    return `gen=${orderGen}`;
  }
  return "";
}

/** @param {NS} ns */
export async function main(ns) {
  ns.disableLog("ALL");
  let symArg = ns.args[0];
  if (!symArg) {
    symArg = "";
  }
  const sym = String(symArg);
  const gen = numberOrIfFalsy(ns.args[1], 0);
  const thisScript = ns.self();
  const host = thisScript.server;
  const key = `${host}#promote${thisScript.pid}`;
  const ownStamp = stampOf(AGENT_FILES.map((fileName) => ns.read(fileName)));
  const row = {
    key,
    role: "promote",
    threads: thisScript.threads,
    stockSymbol: sym,
    gen,
    calls: 0,
    failed: 0,
  };

  // gone: the lobe drops the row at once, so these threads stop counting against promoteRamShare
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

  let failures = 0;
  let notedAt = 0;
  for (;;) {
    const view = peekAtVersion(ns, PORT["DNET_MAZE"], WIRE_VERSION);
    let exitReason = "";
    if (shouldRetire(ownStamp, viewStamp(view))) {
      exitReason = "stamp";
    } else {
      exitReason = promoteStopReason(view, sym, gen);
      if (!exitReason && failures >= MAX_FAILURES) {
        exitReason = `failed=${failures}`;
      }
    }
    if (exitReason) {
      ns.print(`[dnet-promote] chose exit because why=${exitReason} sym=${sym} gen=${gen}`);
      postRow(true);
      return;
    }
    let answer = null;
    try {
      answer = await ns.dnet.promoteStock(sym);
    } catch {
      answer = null;
    }
    if (answer && answer.success) {
      failures = 0;
      row.calls += 1;
    } else {
      failures += 1;
      row.failed += 1;
      // 2 s, 4 s: a 503 is usually the net moving under us, and it settles fast
      if (failures < MAX_FAILURES) {
        await ns.sleep(1000 * 2 ** failures);
      }
    }
    if (Date.now() - notedAt >= NOTE_MS) {
      notedAt = Date.now();
      postRow(false);
    }
  }
}
