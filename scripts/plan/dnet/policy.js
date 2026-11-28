// plan/dnet/policy.js: the dark net lobe's tactics its scouts carry. Owner: the dnet lobe (its workers
// are the lobe's hands). Pure, 0 GB, copied to every agent host with AGENT_FILES: which neighbor to crack first,
// what to hold and why, how many promote and walker threads a host gives. The scout reads the lobe's
// view (DNET_MAZE) and nothing of the brain's; the numbers here come from that view's configuration.
// Gotchas: no ns call and no import past plan/dnet/solve.js here, or every scout pays it.

import { MODEL, attackEstimate, crackTimeMs, shouldSkipHeld, needsFeedback } from "/plan/dnet/solve.js";
import { isPadRow } from "/plan/dnet/data.js";

/**
 * lobe/dnet-cfg.js defaults the agents fall back on with no view. The live numbers are the view's configuration
 * (scout and loot spread it over these); that file is not shipped. Looter 2 to 4 threads: phishing pays
 * 50 exp a thread a pass, noise beside the farm, and the room it leaves on a 128 GB host carries a push
 * drone and the free drones. labyrinth false: only a view that says true starts a walker or a link.
 */
export const AGENT_DEFAULTS = {
  agentPassMs: 5000,
  crackBudget: 520,
  batch: 24,
  heldRetryMs: 600000,
  crackTimeCapMs: 900000,
  claimMs: 45000,
  freeThreadsMax: 128,
  pushAfterS: 90,
  pushThreads: 32,
  pushMaxCalls: 60,
  scoutThreads: 4,
  scoutThreadsMax: 32,
  lootThreads: 2,
  lootThreadsMax: 4,
  threadGb: 8,
  labyrinth: false,
  labThreads: 128,
  linkRetryMs: 600000,
  promoteRamShare: 0.5,
};
export const LAUNCH_COUNT_MS = 30000; // a promote launch counts locally until the view carries its row

/** The value as a number, or the fallback when that number is 0 or NaN. */
function nonZeroNumberOr(value, fallback) {
  const converted = Number(value);
  if (converted) {
    return converted;
  }
  return fallback;
}

/** A password this life cracked first, then the view's (unless we saw that one fail). */
export function knownPassword(scout, view, host) {
  if (host in scout.mine) {
    return scout.mine[host];
  }
  let password;
  if (view && view.passwordByHost) {
    password = view.passwordByHost[host];
  }
  if (typeof password === "string" && scout.dropped[host] !== password) {
    return password;
  }
  return undefined;
}

/** True when someone else holds an unexpired claim on host. */
export function claimedByOther(view, host, by, now) {
  let claim = null;
  if (view && view.claims) {
    claim = view.claims[host];
  }
  if (!claim) {
    return false;
  }
  return claim.by !== by && Number(claim.until) > now;
}

/** A held mark as the book keeps it: {at, cha, model, why, retry?, kind?}. */
export function heldMark(details, need, why, retry = 0, kind = "", at = Date.now()) {
  let model = "";
  if (details && details.modelId) {
    model = details.modelId;
  }
  const mark = {
    at,
    charismaNeeded: need,
    model: String(model),
    why: String(why).slice(0, 90),
  };
  if (retry > 0) {
    mark.retry = retry;
  }
  if (kind) {
    mark.kind = kind;
  }
  return mark;
}

/**
 * Servers worth a crack this pass, quickest first by crackTimeMs (deepest first while the lobe digs
 * for the maze row: `dig` = deepest opened row), and the holds to mark. Skipped: held marks (a digger
 * ignores time marks below), over the attempt budget, over the time cap (not while digging deeper),
 * or logs unreadable at our charisma when the solver needs answers. -> {picks, holds: [{name,
 * details, need, why, retry, kind}]}.
 */
export function pickCrackTargets(targets, held, cha, threads, cfg, dig, now) {
  const budget = Math.max(1, nonZeroNumberOr(cfg.crackBudget, 520));
  const retry = Math.max(0, nonZeroNumberOr(cfg.heldRetryMs, 0));
  const cap = Math.max(0, nonZeroNumberOr(cfg.crackTimeCapMs, 0));
  const batch = Math.max(1, nonZeroNumberOr(cfg.batch, 12));
  const digging = dig !== null && dig !== undefined && Number.isFinite(Number(dig));
  const picks = [];
  const holds = [];
  function addHold(name, details, need, why, holdRetry = 0, kind = "") {
    holds.push({
      name,
      details,
      need,
      why,
      retry: holdRetry,
      kind,
    });
  }
  for (const target of targets) {
    if (target.done || target.known !== undefined) {
      continue;
    }
    if (target.rooted && target.details.hasSession) {
      continue;
    }
    if (target.details.modelId === MODEL.LABYRINTH) {
      continue;
    }
    const details = target.details;
    const deeper = digging && nonZeroNumberOr(details.depth, 0) > Number(dig);
    const mark = held[target.name];
    // a digger ignores a time mark on a deeper server
    let ignoreTimeMark = false;
    if (deeper && mark && mark.kind === "time") {
      ignoreTimeMark = true;
    }
    if (!ignoreTimeMark && shouldSkipHeld(mark, cha, now, retry)) {
      continue;
    }
    const need = nonZeroNumberOr(details.requiredCharismaSkill, 0);
    const blind = cha > 0 && cha < need;
    if (blind && needsFeedback(details)) {
      addHold(target.name, details, need, `blindLogs cha=${Math.round(cha)} need=${need}`);
      continue;
    }
    const estimate = attackEstimate(details);
    if (estimate > budget) {
      addHold(target.name, details, 0, `attempts=${estimate} budget=${budget}`);
      continue;
    }
    let ms = estimate;
    if (cha > 0) {
      ms = crackTimeMs(details, cha, threads, batch);
    }
    if (cha > 0 && cap > 0 && ms > cap && !deeper) {
      addHold(target.name, details, 0, `crackMin=${Math.round(ms / 60000)} cap=${Math.round(cap / 60000)}`, 0, "time");
      continue;
    }
    picks.push({ ...target, crackMs: ms, blind });
  }
  function depthOf(target) {
    return nonZeroNumberOr(target.details.depth, 0);
  }
  picks.sort((first, second) => {
    let byDepth = 0;
    if (digging) {
      byDepth = depthOf(second) - depthOf(first);
    }
    if (byDepth) {
      return byDepth;
    }
    const byTime = first.crackMs - second.crackMs;
    if (byTime) {
      return byTime;
    }
    return second.details.difficulty - first.details.difficulty;
  });
  return { picks, holds };
}

/**
 * The agent rows the view knows plus our own fresh launches (a launch counts until the view carries
 * its row or LAUNCH_COUNT_MS pass). -> {rows, stale: [launch keys to forget]}.
 */
export function promoteRows(viewAgents, launched, now) {
  // spreading a missing map gives an empty object
  const rows = { ...viewAgents };
  const stale = [];
  let launches = launched;
  if (!launches) {
    launches = {};
  }
  for (const [key, launch] of Object.entries(launches)) {
    if (now - launch.at > LAUNCH_COUNT_MS || key in rows) {
      stale.push(key);
    }
    else {
      rows[key] = launch;
    }
  }
  return { rows, stale };
}

/**
 * Promote threads to start on `host` for view.promote {stockSymbol, threads, gen}: the wanted threads less
 * those running for this sym and gen anywhere, at most promoteRamShare of this host in all.
 */
export function promoteThreadsHere(rows, wanted, host, gb, free, maxGb, cfg) {
  const gen = nonZeroNumberOr(wanted.gen, 0);
  let have = 0;
  let here = 0;
  for (const agent of Object.values(rows)) {
    if (!agent || agent.role !== "promote") {
      continue;
    }
    if (agent.stockSymbol === wanted.stockSymbol && nonZeroNumberOr(agent.gen, 0) === gen) {
      have += nonZeroNumberOr(agent.threads, 0);
    }
    if (agent.host === host) {
      here += nonZeroNumberOr(agent.threads, 0);
    }
  }
  const gap = Math.max(0, Math.floor(nonZeroNumberOr(wanted.threads, 0)) - have);
  const part = Math.min(1, Math.max(0, Number(cfg.promoteRamShare)));
  const room = Math.min(free, part * maxGb - here * gb);
  let threads = 0;
  if (gb > 0) {
    threads = Math.min(gap, Math.floor(room / gb + 1e-9));
  }
  return { threads, gap, here };
}

/** The targets that already have a free or push drone on them, from the view's agent rows. */
export function dronesOn(viewAgents, role) {
  const targets = new Set();
  let agents = viewAgents;
  if (!agents) {
    agents = {};
  }
  for (const agent of Object.values(agents)) {
    if (agent && agent.role === role && agent.target) {
      targets.add(String(agent.target));
    }
  }
  return targets;
}

/** The looter stands down for a block this big or bigger: a 16 or 32 GB host's block is 0 to 2 GB (getRamBlock) and
 *  clears in seconds on a thread, so its caches need not wait; the 64 GB and bigger hosts' 16 to 358 GB blocks are the ones
 *  where the looter's room (2.2x the free thread's) buys minutes. */
export const FREE_STAND_GB = 16;

/**
 * The free drone to start here this pass, or null when nothing in reach is blocked: this host while its block
 * stands, then the rooted neighbors with blocked RAM by worth: the row next to the lab (its RAM is the walker's:
 * a move's time divides by 1 + 0.2 (t - 1)), then the pad row (the push's room), then the biggest block (a 256 GB
 * host born fully blocked carries no scout until a neighbor frees it). Every host linked to a block frees it with
 * every thread that fits in `room` up to freeThreadsMax; `busy` = the targets this host already has a drone on.
 * threads 0 when the room is full: the caller stands its looter down for the room and launches next pass.
 */
export function freePlan(host, blockedHere, targets, busy, room, gb, cfg, labRow = null) {
  const cap = Math.max(1, Math.floor(nonZeroNumberOr(cfg.freeThreadsMax, 128)));
  let threads = 0;
  if (gb > 0) {
    threads = Math.max(0, Math.min(cap, Math.floor(room / gb)));
  }
  // labRow: the row the lab links to (NetworkGenerator.ts:225-229: depth maxDepth - 1), the view's labRow
  function rank(target) {
    const depth = Number(target.details.depth);
    let score = 0;
    if (labRow !== null && depth === Number(labRow)) {
      score += 2;
    }
    if (isPadRow(depth)) {
      score += 1;
    }
    return score;
  }
  function blockedNeighbor(target) {
    if (!target.rooted || !target.details) {
      return false;
    }
    if (!(Number(target.details.blockedRam) > 0)) {
      return false;
    }
    return !busy.has(target.name);
  }
  const near = targets.filter(blockedNeighbor);
  near.sort((first, second) => {
    const byRank = rank(second) - rank(first);
    if (byRank) {
      return byRank;
    }
    return Number(second.details.blockedRam) - Number(first.details.blockedRam);
  });
  let freeTarget = null;
  if (blockedHere > 0 && !busy.has(host)) {
    freeTarget = host;
  }
  else if (near.length) {
    freeTarget = near[0].name;
  }
  if (!freeTarget) {
    return null;
  }
  return { target: freeTarget, threads };
}

/** The stalled row of view.push, or null. */
function pushRow(push) {
  if (push && Number.isFinite(Number(push.row))) {
    return Number(push.row);
  }
  return null;
}

/** A neighbor a push can carry past the gap under the stalled `row` (pickPush says why). */
function pushFits(target, row) {
  if (!target.rooted || !target.scouted || !target.details) {
    return false;
  }
  if (target.details.isStationary === true) {
    return false;
  }
  if (target.details.modelId === MODEL.LABYRINTH) {
    return false;
  }
  return nonZeroNumberOr(target.details.difficulty, 0) + 2 >= row;
}

/**
 * This host is a push pad: view.push stands and a neighbor fits, pushed from here or not yet. The pad's looter and
 * free drones stand down (STAND_FILE "push") so the push gets the room: on a 64 GB frontier host they
 * would leave 3 to 5 push threads, ~200 s a push at charisma 2500. Phishing exp and a freed
 * block on one host for a stall's minutes are noise beside it.
 */
export function isPushPad(targets, push) {
  const row = pushRow(push);
  if (row === null) {
    return false;
  }
  return targets.some((target) => pushFits(target, row));
}

/** Rows 8, 16, 24... are never filled (an air gap), so the host on the row above is the push pad: its scout is sized
 *  at scoutThreads, not the cap, so the push drone finds the room. One row's crack in eight runs slower for it. */
export { isPadRow };

/** Migration charge of one call per thread (effects.ts chargeServerMigration). */
export function pushCharge(cha, difficulty) {
  return ((Math.max(0, cha) + 500) / (Math.max(0, difficulty) * 200 + 1000)) * 0.01;
}

/**
 * The neighbor to push across the gap while the dig stalls (view.push {row}), or null: rooted, scouted (its scout
 * digs on from the new row), movable, any row next door, landing rows [difficulty - 2, difficulty + 4]
 * (NetworkMovement.ts moveDarknetServer from effects.ts chargeServerMigration): difficulty + 2 >= row lets the
 * band reach row + 2, past the empty row under the frontier; the highest difficulty lands deepest.
 * -> {name, threads, calls}: calls = what 100% takes at `threads`, plus two. `freeing`: the pad's own block still
 * to free; under PUSH_MIN_THREADS the push waits for room + freeing. A host that never holds 3 pushes on what it has.
 */
export const PUSH_MIN_THREADS = 3;
export function pickPush(targets, push, busy, cha, room, gb, cfg, freeing = 0) {
  const row = pushRow(push);
  if (row === null) {
    return null;
  }
  let threads = 0;
  if (gb > 0) {
    const wanted = Math.max(1, Math.floor(nonZeroNumberOr(cfg.pushThreads, 32)));
    threads = Math.min(wanted, Math.floor(room / gb + 1e-9));
  }
  const threadsWithFreeing = Math.floor((room + freeing) / gb + 1e-9);
  if (threads < 1 || threads < Math.min(PUSH_MIN_THREADS, threadsWithFreeing)) {
    return null;
  }
  const fit = targets.filter((target) => pushFits(target, row) && !busy.has(target.name));
  fit.sort((first, second) => nonZeroNumberOr(second.details.difficulty, 0) - nonZeroNumberOr(first.details.difficulty, 0));
  if (!fit.length) {
    return null;
  }
  const best = fit[0];
  const perCall = pushCharge(cha, nonZeroNumberOr(best.details.difficulty, 0)) * threads;
  const maxCalls = Math.max(1, Math.floor(nonZeroNumberOr(cfg.pushMaxCalls, 60)));
  const callsToFull = Math.ceil(1 / Math.max(perCall, 1e-6)) + 2;
  return { name: best.name, threads, calls: Math.min(maxCalls, callsToFull) };
}

/**
 * Walker threads: what fits now (want) and what would fit with the looter's RAM back (could), up to labThreads.
 * A move is one authenticate divided by 1 + 0.2 (t - 1) (effects.ts:74): 128 threads walk 3.7x faster than 32.
 */
export function walkThreads(free, lootHeld, gb, cfg) {
  const cap = Math.max(1, nonZeroNumberOr(cfg.labThreads, 128));
  const want = Math.min(cap, Math.floor(free / gb));
  const could = Math.min(cap, Math.floor((free + lootHeld) / gb));
  return { want, could };
}
