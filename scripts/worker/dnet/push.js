// worker/dnet/push.js: pushes a neighbor across an air gap. 5.6 GB a thread.
// Rows 8, 16 and 24 are never filled and a server links only to the adjacent rows, so a dig crosses a gap only
// when one of OUR servers moves. induceServerMigration(neighbor) charges (charisma + 500) / (difficulty x 200 +
// 1000) x 0.01 per thread a call (effects.ts chargeServerMigration), and at 100% the neighbor lands on rows
// [difficulty - 2, difficulty + 4] with its scripts and sessions intact (only delete and restart kill them). The
// scout at the frontier starts this on the neighbor whose difficulty lands deepest (plan/dnet/policy.js pushPick).
// Exec args: <target> <maxCalls>. Exits when a call answers 351 (the target moved: one 0.1 s call, no probe), after
// maxCalls, when a call fails, or on a code change. Posts agent rows {role: "push", target, threads, calls, moved, row}; the last has gone.

import { PORT, peekAtVersion, post } from "/core/ports.js";
import { AGENT_FILES, WIRE_VERSION, findBody, shouldRetire, stampOf } from "/plan/dnet/book.js";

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
    targetArg = "";
  }
  const target = String(targetArg);
  const maxCalls = Math.max(1, numberOrIfFalsy(ns.args[1], 40));
  const key = `${host}#push:${target}`;
  const ownStamp = stampOf(AGENT_FILES.map((fileName) => ns.read(fileName)));
  const firstView = peekAtVersion(ns, PORT["DNET_MAZE"], WIRE_VERSION);
  // row: the stalled frontier this push serves, so the lobe's stats.pushes prices each gap crossing
  let frontierRow = null;
  if (firstView && firstView.push) {
    frontierRow = firstView.push.row;
  }
  const threads = Math.max(1, numberOrIfFalsy(thisScript.threads, 1));
  const row = {
    key,
    role: "push",
    target,
    threads,
    calls: 0,
    moved: false,
    row: frontierRow,
  };

  // gone: the lobe drops the row at once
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

  if (!target) {
    return;
  }
  let notedAt = 0;
  for (;;) {
    const view = peekAtVersion(ns, PORT["DNET_MAZE"], WIRE_VERSION);
    let exitReason = "";
    if (shouldRetire(ownStamp, viewStamp(view))) {
      exitReason = "stamp";
    } else if (row.calls >= maxCalls) {
      exitReason = "maxCalls";
    }
    if (exitReason) {
      ns.print(`[dnet-push] chose exit because why=${exitReason} target=${target} calls=${row.calls}`);
      postRow(true);
      return;
    }
    let answer = null;
    try {
      answer = await ns.dnet.induceServerMigration(target);
    } catch {
      answer = null;
    }
    if (!answer || !answer.success) {
      // 351 is only "not in serversOnNetwork" (offline is 503), checked before the 6 s delay: after calls, the move itself
      let moved = false;
      if (row.calls > 0 && answer != null && answer.code === 351) {
        moved = true;
      }
      row.moved = moved;
      let codeText = "throw";
      if (answer) {
        codeText = answer.code;
      }
      ns.print(`[dnet-push] chose exit because code=${codeText} target=${target} moved=${row.moved}`);
      postRow(true);
      return;
    }
    row.calls += 1;
    if (Date.now() - notedAt >= NOTE_MS) {
      notedAt = Date.now();
      postRow(false);
    }
  }
}
