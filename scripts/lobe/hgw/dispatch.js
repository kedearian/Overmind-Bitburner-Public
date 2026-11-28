// lobe/hgw/dispatch.js: one target's service (prep, drain, top-up, batch) and placement.
// The actuator core (serviceTarget, dispatchPrep/Batches, placeJobs,
// replaceSlowPreps, harvest), split into helpers of <= 60 lines. Workers get landing
// times, never delays: each reads its own duration in the call that fixes it.
// Rules: a 3-leg batch counts 3 execs, not 4; harvest runs on the brain's
// harvestByAt and nothing lands after it; exp weakens on a prepping prey are committed.
// Gotcha: a hack split over hosts compounds (NetscriptHelpers.tsx:566-584): keep it whole.

import { coreBonus, weakenPerThread, growFortify, hackFortify, growthLog, growMoney, HACK_TIME_RATIO } from "/plan/hgw/formulas.js";
import { planPrep, planTopUp, moneyPhase, desyncReason, nextAnchor, batchLandings, prepLandings, worstWeakenTime, slowPrepsToReplace } from "/plan/hgw/prep.js";
import { batchSpacing } from "/plan/hgw/batch.js";
import { heldGb } from "/plan/hgw/batch.js";
import { WORKER_FILE_BY_USE, WORKER_GB_BY_USE, STARVED_HOLD_MS, LANDING_GRACE_MS, prepLimitGb, aheadAllowed, choiceLookahead } from "/lobe/hgw/state.js";
import { valueOrIfFalsy, valueOrIfMissing } from "/core/helpers.js";

const FULL_SHORT_TICKS = 2;
const PREP_PID_PARTS = ["w2", "g", "w1"]; // a prep wave's ledger pid: its last leg that started
const BATCH_PID_PARTS = ["w2"];

/** GB a thread of this worker file costs. */
function jobCost(file) {
  if (file === WORKER_FILE_BY_USE.hk) {
    return WORKER_GB_BY_USE.hk;
  }
  if (file === WORKER_FILE_BY_USE.gr) {
    return WORKER_GB_BY_USE.gr;
  }
  return WORKER_GB_BY_USE.wk;
}

/** Free GB over every host of the pool. */
function poolFreeGb(pool) {
  let total = 0;
  for (const host of pool.hosts) {
    total += host.free;
  }
  return total;
}

/** Granted GB on the pool's hosts that are neither ours nor free. */
function otherScriptsGb(pool) {
  let total = 0;
  for (const host of pool.hosts) {
    total += valueOrIfFalsy(host.otherGb, 0);
  }
  return total;
}

/** Largest hack, grow, fraction and margin among batches in flight (plus `extra`). */
export function inflightEnvelope(targetState, extra) {
  const base = valueOrIfFalsy(extra, targetState.lastPlan);
  const envelope = {
    h: 0,
    g: 0,
    hackFraction: 0,
    margin: 0,
  };
  if (base) {
    envelope.h = base.h;
    envelope.g = base.g;
    envelope.hackFraction = base.hackFraction;
    envelope.margin = valueOrIfFalsy(base.margin, 0);
  }
  const others = [];
  if (extra && targetState.lastPlan) {
    others.push(targetState.lastPlan);
  }
  for (const wave of targetState.inflight) {
    if (wave.kind === "batch") {
      others.push(wave);
    }
  }
  for (const entry of others) {
    envelope.h = Math.max(envelope.h, valueOrIfFalsy(entry.h, 0));
    envelope.g = Math.max(envelope.g, valueOrIfFalsy(entry.g, 0));
    envelope.hackFraction = Math.max(envelope.hackFraction, valueOrIfFalsy(entry.hackFraction, 0));
    envelope.margin = Math.max(envelope.margin, valueOrIfFalsy(entry.margin, 0));
  }
  return envelope;
}

/** What prep waves in flight (and exp weakens looping on this prey) will do when they land. */
export function committedEffects(targetState, expDrop = 0) {
  let securityDrop = Math.max(0, valueOrIfFalsy(Number(expDrop), 0));
  let moneyTo = 0;
  for (const wave of targetState.inflight) {
    if (wave.kind === "batch") {
      continue;
    }
    securityDrop += valueOrIfFalsy(wave.securityDrop, 0);
    moneyTo = Math.max(moneyTo, valueOrIfFalsy(wave.moneyTo, 0));
  }
  return { securityDrop, moneyTo };
}

/**
 * GB the batch side can place before a lent GB is back (a kill frees a loop or a share worker for the next tick): the batch
 * RAM past it is idle now, whatever the plans want in the end. A planned prey: what its plan wants over what its batches
 * hold, at most the batches it can launch in the landing grace and two ticks, and one more. A planned prey that preps
 * reaches its first launches too. Plus the GB a prep or top-up wave asked for this tick and did not find (ctx.shortGb,
 * dispatchPrep), and the granted GB that are neither ours nor free (poolFrom otherGb: a charge burst, a drone on home).
 */
export function batchReachGb(ctx, pool, served, opts) {
  let gb = valueOrIfFalsy(ctx.shortGb, 0) + otherScriptsGb(pool);
  for (const cand of served) {
    if (!cand.plan) {
      continue;
    }
    let held = 0;
    for (const wave of cand.targetState.inflight) {
      if (wave.kind === "batch") {
        held += valueOrIfFalsy(Number(wave.ramGb), 0);
      }
    }
    const launches = Math.ceil((LANDING_GRACE_MS + 2 * opts.interval) / batchSpacing(cand.plan.legs, opts.gap)) + 1;
    gb += Math.max(0, Math.min(heldGb(cand.plan, cand.plan.rate) - held, launches * cand.plan.ramGb));
  }
  return gb;
}

export const FILL_PART = 0.8; // the fill lend's step: it follows a rise of the fill GB once under FILL_PART of it, and falls to FILL_PART of it

/**
 * The idle lend {idleGb, fillGb, fell}. Two parts. The plans' own leftover (`idleNow`): all of it but the GB the batch side
 * reaches outside the plans' want (`outGb`), each tick as it reads; the workers on it keep their resize band. And the fill lend
 * (ctx.spare.fillGb): the batch GB past the leftover that can be lent now (`lendGb`, what is left past the reach). It follows
 * a rise one step late (once it is under FILL_PART of what a new lend would be), holds while the figure sinks toward it,
 * and falls to FILL_PART of it once that is under it.
 * `fell`: this tick the workers over their lend go with no band. The fill lend fell, or the brain's lends did
 * (ctx.spare.brainGb). A fall of the leftover is not one, unless the idle workers hold a whole batch more than can be
 * lent now. A tick the batch side asked for GB and did not find it (ctx.shortGb: a prep wave, a first batch) while the
 * idle workers hold GB past the brain's lends is one too: the lend gives it back by the next tick.
 * The leftover's part: all of it once the reach is kept past it (`lendGb` over it: batchReachGb holds the short and other GB),
 * else all but `outGb`, never under what the reach leaves.
 */
/** GB the idle lend holds: our workers past the brain's lends, the charge aside; on the hosts `onHosts` when given. */
function idleHeldGb(ctx, pool, onHosts = null) {
  let held = 0;
  for (const worker of ctx.spare.pids) {
    if (worker.use === "ch") {
      continue;
    }
    if (onHosts && !onHosts.has(worker.host)) {
      continue;
    }
    held += worker.ramGigabytes;
  }
  let brainLends = 0;
  if (pool.split) {
    brainLends = pool.split.expGb + pool.split.shareGb;
  }
  return held - brainLends;
}

export function idleLend(ctx, pool, served, idleNow, lendGb) {
  const spare = ctx.spare;
  const brainGb = pool.split.expGb + pool.split.shareGb;
  const fillNow = Math.max(0, lendGb - idleNow);
  const idleHeld = idleHeldGb(ctx, pool);
  const readySizes = served.filter((cand) => cand.plan && cand.ready).map((cand) => cand.plan.ramGb);
  const batchGb = Math.min(Infinity, ...readySizes);
  let fell = false;
  if (fillNow < spare.fillGb) {
    fell = true;
  }
  if (brainGb < spare.brainGb) {
    fell = true;
  }
  if (idleHeld - lendGb > batchGb) {
    fell = true;
  }
  if (valueOrIfFalsy(ctx.shortGb, 0) >= WORKER_GB_BY_USE.wk && idleHeld > 0) {
    fell = true;
  }
  if (fillNow < spare.fillGb || spare.fillGb < FILL_PART * FILL_PART * fillNow) {
    spare.fillGb = FILL_PART * fillNow;
  }
  spare.brainGb = brainGb;
  // outside the plans' want: a prepping prey's first batch (it must fit on its first ready tick), a short wave, other scripts' GB
  let firstBatchesGb = 0;
  for (const cand of served) {
    if (cand.plan && !cand.ready) {
      firstBatchesGb += cand.plan.ramGb;
    }
  }
  const outGb = valueOrIfFalsy(ctx.shortGb, 0) + otherScriptsGb(pool) + firstBatchesGb;
  const idleGb = Math.max(Math.min(idleNow, lendGb), idleNow - outGb) + spare.fillGb;
  return { idleGb, fillGb: spare.fillGb, fell };
}

/** Flight of a strike sent now: worst weaken, a lead gap, the lookahead. */
export function driftFlightMs(cand, opts) {
  let envelope = inflightEnvelope(cand.targetState);
  if (!(envelope.h > 0) && cand.choice) {
    envelope = { h: valueOrIfFalsy(Number(cand.choice.h), 0), g: valueOrIfFalsy(Number(cand.choice.g), 0) };
  }
  return worstWeakenTime(cand.model.weakenTime, cand.model, envelope) + opts.gap + choiceLookahead(opts);
}

/** The weaken a prep wave may meet: on a batching prey, the strikes' worst. */
export function prepFlightMs(cand) {
  if (!cand.targetState.lastPlan) {
    return cand.weakenNow;
  }
  return Math.max(cand.weakenNow, worstWeakenTime(cand.model.weakenTime, cand.model, inflightEnvelope(cand.targetState)));
}

/** The last weaken's need, covering a grow planned at home's cores that spills to 1-core hosts. */
export function lastWeakenThreads(plan, coreFactor, weakenRate) {
  const planned = plan.w2 * coreFactor;
  if (!(coreFactor > 1)) {
    return planned;
  }
  let fortifyHack = 0;
  if (plan.legs === 3) {
    fortifyHack = hackFortify(plan.h, plan.hackPercentPerThread);
  }
  const fortify = fortifyHack + growFortify(Math.ceil(plan.g * coreFactor));
  return Math.max(planned, Math.ceil(fortify / weakenPerThread(1, weakenRate)));
}

/**
 * Put jobs [{file, need, at, part}] on the pool. `need` is in one-core thread units; grow
 * and weaken prefer cored hosts, hack the rest and stays whole when one host holds it.
 * allOrNothing: dry run first, nothing starts unless all fits. limitGb caps a partial wave.
 */
export function placeJobs(ns, ctx, pool, jobs, target, opts, allOrNothing, limitGb) {
  const freeByHost = new Map(pool.hosts.map((host) => [host.name, host.free]));
  // Batch-side work never eats the lends: it gets what the batch share has left.
  if (Number.isFinite(pool.batchLeftGb)) {
    limitGb = Math.min(limitGb, pool.batchLeftGb);
  }
  const pieces = [];
  let short = false;
  let plannedGb = 0;
  const pushSide = pushSideOf(ctx, target);
  function roomOf(host) {
    return Math.min(valueOrIfFalsy(freeByHost.get(host.name), 0), Math.max(0, limitGb - plannedGb));
  }
  for (const job of jobs) {
    const isHack = job.file === WORKER_FILE_BY_USE.hk;
    const cost = jobCost(job.file);
    let hostList = pool.forGrow;
    if (isHack) {
      hostList = pool.forHack;
    }
    let wholeHost = null;
    if (isHack) {
      wholeHost = hostList.find((host) => Math.floor(roomOf(host) / cost) >= Math.ceil(job.need - 1e-9));
    }
    let marked = false;
    if (pushSide === "S") {
      marked = isHack;
    }
    else if (pushSide === "L") {
      marked = job.file === WORKER_FILE_BY_USE.gr;
    }
    let left = job.need;
    let placeOn = hostList;
    if (wholeHost) {
      placeOn = [wholeHost];
    }
    for (const host of placeOn) {
      if (left <= 1e-9) {
        break;
      }
      const fit = Math.floor(roomOf(host) / cost);
      if (fit <= 0) {
        continue;
      }
      let perThread = 1;
      if (!isHack) {
        perThread = coreBonus(host.cores);
      }
      const take = Math.min(fit, Math.max(1, Math.ceil(left / perThread - 1e-9)));
      pieces.push({
        host: host.name,
        entry: host,
        file: job.file,
        threads: take,
        at: job.at,
        part: job.part,
        per: perThread,
        cost,
        stockMark: marked,
      });
      freeByHost.set(host.name, freeByHost.get(host.name) - take * cost);
      plannedGb += take * cost;
      left -= take * perThread;
    }
    if (left > 1e-9) {
      short = true;
      if (allOrNothing) {
        return null;
      }
    }
  }
  // all or nothing: each piece is one exec and one process, so the budgets bind on the pieces, not the legs. A batch wider
  // than the whole process budget may start alone (opts.lone: its prey has none in flight)
  let procsOver = false;
  if (ctx.procsInFlight + pieces.length > ctx.procBudget && !(opts.lone && pieces.length > ctx.procBudget)) {
    procsOver = true;
  }
  let over = "";
  if (allOrNothing) {
    if (ctx.execsThisTick + pieces.length > opts.maxExecs) {
      over = "execs";
    }
    else if (procsOver) {
      over = "procs";
    }
  }
  if (over) {
    return { over };
  }
  if (!pieces.length) {
    return emptyPlacement(0, true);
  }
  return startPieces(
    ns,
    ctx,
    pool,
    pieces,
    target,
    opts,
    allOrNothing,
    short,
  );
}

/** A placement record with nothing started yet. */
function emptyPlacement(id, short) {
  return {
    id,
    procs: 0,
    ramGb: 0,
    lastPid: 0,
    short,
    units: {},
    threads: {},
    pids: {},
    hkPieces: [],
    started: [],
  };
}

/** Exec the planned pieces; unique args (target, landing, id, index, mkt) per process. */
function startPieces(ns, ctx, pool, pieces, target, opts, allOrNothing, short) {
  const id = ctx.nextId;
  ctx.nextId += 1;
  const result = emptyPlacement(id, short);
  let markedThreads = 0;
  for (let i = 0; i < pieces.length; i += 1) {
    const piece = pieces[i];
    if (ctx.execsThisTick >= opts.maxExecs && !allOrNothing) {
      result.short = true;
      break;
    }
    let marketFlag = 0;
    if (piece.stockMark) {
      marketFlag = 1;
    }
    let pid = 0;
    try {
      pid = ns.exec(
        piece.file,
        piece.host,
        { threads: piece.threads, temporary: true },
        target,
        piece.at,
        id,
        i,
        marketFlag,
      );
    } catch {
      pid = 0;
    }
    ctx.execsThisTick += 1;
    const entry = piece.entry; // the pool's own host object (forHack/forGrow sort the same objects)
    if (!pid) {
      if (entry) {
        entry.free = 0;
      }
      result.short = true;
      if (allOrNothing) {
        break;
      }
      continue;
    }
    const pieceGb = piece.threads * piece.cost;
    if (entry) {
      entry.free = Math.max(0, entry.free - pieceGb);
    }
    result.procs += 1;
    result.ramGb += pieceGb;
    result.lastPid = pid;
    result.pids[piece.part] = pid;
    result.started.push([pid, piece.host, pieceGb]);
    if (piece.file === WORKER_FILE_BY_USE.hk) {
      result.hkPieces.push({ pid, threads: piece.threads });
    }
    result.units[piece.part] = valueOrIfFalsy(result.units[piece.part], 0) + piece.threads * piece.per;
    result.threads[piece.part] = valueOrIfFalsy(result.threads[piece.part], 0) + piece.threads;
    if (piece.stockMark) {
      markedThreads += piece.threads;
    }
  }
  const pushSide = pushSideOf(ctx, target);
  if (pushSide && markedThreads > 0) {
    const targetState = ctx.targets.get(target);
    if (targetState) {
      targetState.stockMark = { side: pushSide, at: ctx.now, threads: markedThreads };
    }
  }
  ctx.procsInFlight += result.procs;
  if (Number.isFinite(pool.batchLeftGb)) {
    pool.batchLeftGb = Math.max(0, pool.batchLeftGb - result.ramGb);
  }
  pool.freeGb = poolFreeGb(pool);
  return result;
}

/** The stock push side ("L" or "S") of a target, or null. */
function pushSideOf(ctx, target) {
  return valueOrIfFalsy(ctx.push.get(target), null);
}

/** True when no new work may go out: hold mode, harvest, or the early-death pause. */
function dispatchHeld(ctx) {
  if (ctx.paused) {
    return ctx.paused;
  }
  return ctx.harvestByAt > 0;
}

/** The first pid set among a placement's legs, in the order given, else its last pid. */
function firstPid(placed, parts) {
  for (const part of parts) {
    if (placed.pids[part]) {
      return placed.pids[part];
    }
  }
  return placed.lastPid;
}

/** The security a prep wave's weakens take off, less what its grows add. */
function waveSecurityDrop(placed, weakenRate) {
  const weakenUnits = valueOrIfFalsy(placed.units.w1, 0) + valueOrIfFalsy(placed.units.w2, 0);
  return weakenUnits * weakenPerThread(1, valueOrIfFalsy(weakenRate, 1)) - growFortify(valueOrIfFalsy(placed.threads.g, 0));
}

/** One prep or top-up wave of at most `limitGb`. Returns the GB it placed. */
export function dispatchPrep(ns, ctx, cand, prep, pool, opts, now, limitGb) {
  const targetState = cand.targetState;
  if (dispatchHeld(ctx)) {
    targetState.note = "held";
    return 0;
  }
  const coreFactor = coreBonus(opts.cores);
  const landings = prepLandings(now + prepFlightMs(cand) + opts.gap, opts.gap);
  const jobs = [];
  if (prep.w1 > 0) {
    jobs.push({
      file: WORKER_FILE_BY_USE.wk,
      need: prep.w1 * coreFactor,
      at: landings.w1,
      part: "w1",
    });
  }
  if (prep.g > 0) {
    jobs.push({
      file: WORKER_FILE_BY_USE.gr,
      need: prep.g * coreFactor,
      at: landings.gr,
      part: "g",
    });
    jobs.push({
      file: WORKER_FILE_BY_USE.wk,
      need: prep.w2 * coreFactor,
      at: landings.w2,
      part: "w2",
    });
  }
  if (!jobs.length) {
    return 0;
  }
  if (ctx.procsInFlight + jobs.length > ctx.procBudget) {
    targetState.note = "process budget is full";
    return 0;
  }
  // a wave that fits whole places its grow first, so the grow takes the cored hosts (a grow spilled to fewer cores runs more
  // threads and fortifies more, a spilled weaken only runs more threads); a wave cut short places in landing order, w1 first,
  // so a grow never goes out at a security the wave has not weakened
  const growFirst = [...jobs];
  growFirst.sort((first, second) => (second.part === "g") - (first.part === "g"));
  const shareGb = valueOrIfMissing(pool.batchLeftGb, Infinity);
  let wholeWave = null;
  if (prep.g > 0) {
    wholeWave = placeJobs(
      ns,
      ctx,
      pool,
      growFirst,
      targetState.host,
      opts,
      true,
      limitGb,
    );
  }
  let placed;
  if (wholeWave && !wholeWave.over) {
    placed = wholeWave;
  }
  else {
    placed = placeJobs(
      ns,
      ctx,
      pool,
      jobs,
      targetState.host,
      opts,
      false,
      limitGb,
    );
  }
  // the GB this wave asked for and did not find: the lends give it back for the next tick (batchReachGb). Short of RAM only: a
  // wave the limit, the batch share or the exec cap cut is short by its rounding, under a thread
  let askedGb = 0;
  for (const job of jobs) {
    askedGb += job.need * jobCost(job.file);
  }
  let placedGb = 0;
  if (placed) {
    placedGb = placed.ramGb;
  }
  const restGb = Math.min(limitGb, shareGb, askedGb) - placedGb;
  if ((!placed || placed.short) && restGb >= WORKER_GB_BY_USE.wk && ctx.execsThisTick < opts.maxExecs) {
    ctx.shortGb = valueOrIfFalsy(ctx.shortGb, 0) + restGb;
  }
  if (!placed || placed.procs === 0) {
    targetState.note = "no room for a prep wave";
    return 0;
  }
  const { model } = cand;
  const growLog = growthLog(
    model.minSecurity,
    model.growth,
    model.mults.growth,
    model.node.growthRate,
    1,
  );
  const growUnits = valueOrIfFalsy(placed.units.g, 0);
  let moneyTo = 0;
  if (growUnits > 0) {
    moneyTo = growMoney(
      growLog,
      growUnits,
      prep.moneyAfter,
      model.moneyMax,
    );
  }
  targetState.inflight.push({
    id: placed.id,
    kind: "prep",
    anchor: landings.w1,
    end: landings.end,
    pid: firstPid(placed, PREP_PID_PARTS),
    procs: placed.procs,
    ramGb: placed.ramGb,
    pieces: placed.started,
    securityDrop: waveSecurityDrop(placed, model.node.weakenRate),
    moneyTo,
  });
  if (placed.short) {
    targetState.note = "partial wave, pool exhausted";
  }
  else {
    targetState.note = "";
  }
  return placed.ramGb;
}

/** The note a placement over a budget leaves. */
function overNote(over) {
  if (over === "execs") {
    return "exec budget for this tick is spent";
  }
  return "process budget is full";
}

/** The batch's jobs in placing order: grow first, it takes the cores (dispatchPrep). */
function batchJobs(cand, plan, landings, legs, coreFactor) {
  const jobs = [{
    file: WORKER_FILE_BY_USE.gr,
    need: plan.g * coreFactor,
    at: landings.gr,
    part: "g",
  }];
  if (legs === 4) {
    jobs.push({
      file: WORKER_FILE_BY_USE.wk,
      need: plan.w1 * coreFactor,
      at: landings.w1,
      part: "w1",
    });
  }
  jobs.push({
    file: WORKER_FILE_BY_USE.wk,
    need: lastWeakenThreads(plan, coreFactor, cand.model.node.weakenRate),
    at: landings.w2,
    part: "w2",
  });
  jobs.push({
    file: WORKER_FILE_BY_USE.hk,
    need: plan.h,
    at: landings.hk,
    part: "h",
  });
  return jobs;
}

/** A batch that found no room: short when the idle lend holds its GB (it comes back by the next tick), else starved. */
function noteBatchNoFit(ctx, targetState, pool, batchGb, now) {
  // a first batch the idle lend holds the GB for: the lend gives it back by the next tick (idleLend: shortGb is a fall),
  // so it is short, not starved
  const batchHosts = new Set(); // the hosts a batch places on
  for (const host of pool.forGrow) {
    batchHosts.add(host.name);
  }
  for (const host of pool.forHack) {
    batchHosts.add(host.name);
  }
  let freeOnBatchHosts = 0;
  for (const host of pool.hosts) {
    if (batchHosts.has(host.name)) {
      freeOnBatchHosts += host.free;
    }
  }
  if (idleHeldGb(ctx, pool, batchHosts) + freeOnBatchHosts >= batchGb) {
    ctx.shortGb = valueOrIfFalsy(ctx.shortGb, 0) + batchGb;
  }
  else if (!targetState.inflight.some((wave) => wave.kind === "batch")) {
    ctx.starvedAt = now;
  }
}

/** Batches until the slot cap, the exec or process budget, or the lookahead stops them. */
export function dispatchBatches(ns, ctx, cand, pool, opts, now) {
  const targetState = cand.targetState;
  const plan = cand.plan;
  if (ctx.paused) {
    targetState.note = "held";
    return;
  }
  const coreFactor = coreBonus(opts.cores);
  const weakenTime = cand.model.weakenTime;
  const worst = worstWeakenTime(weakenTime, cand.model, inflightEnvelope(targetState, plan));
  const lead = opts.gap + Math.max(0, worst - weakenTime);
  const windowMs = batchSpacing(plan.legs, opts.gap);
  const spacing = Math.max(windowMs, valueOrIfFalsy(targetState.lastWindow, 0));
  const lookahead = 2 * opts.interval + windowMs;
  let legs = 4;
  if (plan.legs === 3) {
    legs = 3;
  }
  targetState.note = "";
  let flying = targetState.inflight.filter((wave) => wave.kind === "batch").length;
  // the stop reason and its numbers, for the decision line below
  let why = "";
  let batchGb = 0;
  let aheadS = 0;
  for (;;) {
    if (flying >= cand.cap) {
      why = "slots";
      break;
    }
    if (ctx.execsThisTick + legs > opts.maxExecs) {
      targetState.note = "exec budget for this tick is spent";
      why = "execs";
      break;
    }
    if (ctx.procsInFlight + legs > ctx.procBudget) {
      targetState.note = "process budget is full";
      why = "procs";
      break;
    }
    const anchor = nextAnchor(
      now,
      weakenTime,
      spacing,
      targetState.lastAnchor,
      lead,
    );
    aheadS = Math.round((anchor - now - weakenTime - lead) / 1000);
    if (anchor > now + weakenTime + lead + lookahead) {
      why = "lookahead";
      break;
    }
    const landings = batchLandings(anchor, opts.gap, plan.legs);
    if (ctx.harvestByAt > 0 && landings.end > ctx.harvestByAt) {
      targetState.note = "harvest: nothing lands after the install";
      why = "harvest";
      break;
    }
    const jobs = batchJobs(
      cand,
      plan,
      landings,
      legs,
      coreFactor,
    );
    batchGb = 0;
    for (const job of jobs) {
      batchGb += job.need * jobCost(job.file);
    }
    let placeOpts = opts;
    if (!flying) {
      placeOpts = { ...opts, lone: true };
    }
    const placed = placeJobs(
      ns,
      ctx,
      pool,
      jobs,
      targetState.host,
      placeOpts,
      true,
      Infinity,
    );
    if (placed && placed.over) {
      targetState.note = overNote(placed.over);
      why = placed.over;
      break;
    }
    if (!placed) {
      targetState.note = "batch does not fit right now";
      why = "nofit";
      noteBatchNoFit(
        ctx,
        targetState,
        pool,
        batchGb,
        now,
      );
      break;
    }
    if (placed.short) {
      targetState.inflight.push({
        id: placed.id,
        kind: "prep",
        anchor,
        end: landings.end,
        pid: placed.lastPid,
        procs: placed.procs,
        ramGb: placed.ramGb,
        pieces: placed.started,
        securityDrop: waveSecurityDrop(placed, cand.model.node.weakenRate),
        moneyTo: cand.model.moneyMax,
      });
      targetState.note = "a host refused part of a batch";
      why = "refused";
      break;
    }
    targetState.inflight.push({
      id: placed.id,
      kind: "batch",
      anchor,
      end: landings.end,
      growAt: landings.gr,
      pid: firstPid(placed, BATCH_PID_PARTS),
      procs: placed.procs,
      ramGb: placed.ramGb,
      pieces: placed.started,
      h: plan.h,
      g: valueOrIfFalsy(placed.threads.g, 0),
      hackFraction: plan.hackFraction,
      margin: valueOrIfFalsy(plan.margin, 0),
      hkPieces: placed.hkPieces,
    });
    flying += 1;
    targetState.lastAnchor = anchor;
    targetState.lastWindow = windowMs;
    targetState.lastPlan = {
      h: plan.h,
      g: plan.g,
      hackFraction: plan.hackFraction,
      margin: valueOrIfFalsy(plan.margin, 0),
    };
  }
  targetState.stopWhy = why;
  // measurement only: one line when the stop reason, or batches-in-flight vs none, changes (kit.decide drops repeats)
  let idleTag = "-idle";
  if (flying) {
    idleTag = "";
  }
  let leftGb = "all";
  if (Number.isFinite(pool.batchLeftGb)) {
    leftGb = Math.round(pool.batchLeftGb);
  }
  ctx.decide(`stop:${targetState.host}`, `stop-${why}${idleTag}-${targetState.host}`, {
    batchGb: Math.round(batchGb),
    freeGb: Math.round(pool.freeGb),
    leftGb,
    slots: `${flying}/${cand.cap}`,
    procs: `${ctx.procsInFlight}/${ctx.procBudget}`,
    spacingMs: Math.round(spacing),
    aheadS,
    lookS: Math.round(lookahead / 1000),
  });
}

/** A lone hack's ledger entry: it lands once, one hack time from now. */
function nibbleEntry(placed, now, hackTime) {
  return {
    id: placed.id,
    kind: "nibble",
    anchor: now + hackTime,
    end: now + hackTime,
    pid: placed.lastPid,
    procs: placed.procs,
    ramGb: placed.ramGb,
    pieces: placed.started,
    securityDrop: 0,
    moneyTo: 0,
  };
}

/** One hack alone, for a pool that cannot hold the smallest batch. */
export function dispatchNibble(ns, ctx, cand, pool, opts, now) {
  const targetState = cand.targetState;
  if (dispatchHeld(ctx)) {
    return;
  }
  const hackPart = cand.engine.hackPercent(cand.model.minSecurity);
  if (!(hackPart > 0)) {
    return;
  }
  let hostThreads = 0;
  for (const host of pool.hosts) {
    hostThreads += Math.floor(host.free / WORKER_GB_BY_USE.hk);
  }
  const fits = Math.min(hostThreads, Math.floor(valueOrIfMissing(pool.batchLeftGb, Infinity) / WORKER_GB_BY_USE.hk));
  if (fits < 1 || ctx.execsThisTick + 1 > opts.maxExecs || ctx.procsInFlight + 1 > ctx.procBudget) {
    return;
  }
  const hackThreads = Math.max(1, Math.min(Math.floor(opts.fractionMax / hackPart), fits));
  const jobs = [{
    file: WORKER_FILE_BY_USE.hk,
    need: hackThreads,
    at: 0,
    part: "h",
  }];
  const placed = placeJobs(
    ns,
    ctx,
    pool,
    jobs,
    targetState.host,
    opts,
    false,
    Infinity,
  );
  if (!placed || placed.procs === 0) {
    return;
  }
  const hackTime = cand.weakenNow * HACK_TIME_RATIO;
  targetState.inflight.push(nibbleEntry(placed, now, hackTime));
  const placedThreads = valueOrIfFalsy(placed.threads.h, hackThreads);
  targetState.lastPlan = { h: placedThreads, g: 0, hackFraction: Math.min(0.99, hackPart * placedThreads) };
  targetState.mode = "drain";
  targetState.desync = null;
  targetState.note = "pool too small for a batch, taking single bites";
}

/** Kill every worker of one wave and give its RAM back. */
export function stopWave(ns, ctx, wave, pool) {
  for (const piece of valueOrIfFalsy(wave.pieces, [])) {
    const [pid, hostName, gb] = piece;
    let killed = false;
    try {
      killed = ns.kill(pid) === true;
    } catch {
      killed = false;
    }
    ctx.procsInFlight = Math.max(0, ctx.procsInFlight - 1);
    if (!killed) {
      continue; // not running: it died or landed, its RAM is already free
    }
    const entry = pool.hosts.find((host) => host.name === hostName);
    if (entry) {
      entry.free = Math.min(entry.cap, entry.free + valueOrIfFalsy(Number(gb), 0));
    }
    if (Number.isFinite(pool.batchLeftGb)) {
      pool.batchLeftGb += valueOrIfFalsy(Number(gb), 0);
    }
  }
  pool.freeGb = poolFreeGb(pool);
}

/** Stop unlanded hacks on a prey gone to drain; its grows and weakens help the repair. */
export function stopPendingHacks(ns, ctx, targetState, now) {
  let stopped = 0;
  for (const wave of targetState.inflight) {
    if (wave.kind !== "batch" || !(wave.anchor > now) || !Array.isArray(wave.hkPieces) || !wave.hkPieces.length) {
      continue;
    }
    for (const piece of wave.hkPieces) {
      let killed = false;
      try {
        killed = ns.kill(piece.pid);
      } catch {
        killed = false;
      }
      if (!killed) {
        continue;
      }
      wave.procs = Math.max(0, valueOrIfFalsy(wave.procs, 0) - 1);
      wave.ramGb = Math.max(0, valueOrIfFalsy(wave.ramGb, 0) - piece.threads * WORKER_GB_BY_USE.hk);
      if (Array.isArray(wave.pieces)) {
        wave.pieces = wave.pieces.filter((other) => other[0] !== piece.pid);
      }
      ctx.procsInFlight = Math.max(0, ctx.procsInFlight - 1);
      stopped += 1;
    }
    wave.hkPieces = [];
  }
  return stopped;
}

/** Stop prep waves a fresh wave would beat (all or none per prey) so this pass re-sends. */
export function replaceSlowPreps(ns, ctx, prepList, pool, opts, now) {
  if (dispatchHeld(ctx) || now - valueOrIfFalsy(ctx.starvedAt, 0) < STARVED_HOLD_MS) {
    return 0;
  }
  let replaced = 0;
  for (const cand of prepList) {
    const role = cand.prepRole;
    if (role !== "lead" && role !== "priority" && role !== "priced") {
      continue;
    }
    if (role === "priced" && !aheadAllowed(
      ctx,
      pool,
      opts,
      now,
    )) {
      continue;
    }
    const targetState = cand.targetState;
    const freshMs = cand.weakenNow + 3 * opts.gap;
    if (!targetState.inflight.length || !slowPrepsToReplace(targetState.inflight, { now, freshMs }).length) {
      continue;
    }
    for (const wave of targetState.inflight) {
      stopWave(
        ns,
        ctx,
        wave,
        pool,
      );
      if (ctx.prep && role !== "lead") {
        ctx.prep.heldGb = Math.max(0, ctx.prep.heldGb - valueOrIfFalsy(Number(wave.ramGb), 0));
      }
      replaced += 1;
      const because = { leftS: Math.round((wave.end - now) / 1000), freshS: Math.round(freshMs / 1000) };
      ctx.decide(`replace:${targetState.host}`, `replace-prep-${targetState.host}`, because);
    }
    targetState.inflight = [];
  }
  return replaced;
}

/** Prep a prey short of prepped, unless denied, starved, capped or only tracked. */
function servePrep(ns, ctx, cand, pool, opts, now, mode, prep) {
  const targetState = cand.targetState;
  targetState.mode = "prep";
  if (cand.prepRole === "denied") {
    targetState.note = "prep denied";
    return targetReportRow(cand, "prep", targetState.note);
  }
  if (mode === "track") {
    return targetReportRow(cand, "prep", targetState.note);
  }
  if (now - valueOrIfFalsy(ctx.starvedAt, 0) < STARVED_HOLD_MS) {
    targetState.note = "holding: a ready target cannot fit its batch";
    return targetReportRow(cand, "prep", targetState.note);
  }
  const limit = prepLimitGb(ctx, cand, pool);
  if (!(limit > 0)) {
    targetState.note = "holding: prep share is full";
    return targetReportRow(cand, "prep", targetState.note);
  }
  const took = dispatchPrep(
    ns,
    ctx,
    cand,
    prep,
    pool,
    opts,
    now,
    limit,
  );
  if (ctx.prep && cand.prepRole !== "lead") {
    ctx.prep.heldGb += took;
  }
  if (mode === "ahead") {
    return targetReportRow(cand, "prep", "prepping ahead");
  }
  return targetReportRow(cand, "prep", targetState.note);
}

/** Batching prey: call a persistent floor breach a desync (drain), else top up drift. */
function checkBatching(ns, ctx, cand, pool, opts, now) {
  const targetState = cand.targetState;
  const { model, engine, state } = cand;
  const envelope = inflightEnvelope(targetState);
  if (!(envelope.hackFraction > 0)) {
    envelope.hackFraction = Math.min(0.99, envelope.h * engine.hackPercent(model.minSecurity));
  }
  const reason = desyncReason(
    model,
    state,
    envelope,
    opts.securitySlack,
    opts.margin,
  );
  if (reason) {
    targetState.floorBreaches = valueOrIfFalsy(targetState.floorBreaches, 0) + 1;
  }
  else {
    targetState.floorBreaches = 0;
  }
  if (reason && targetState.floorBreaches >= opts.desyncTicks) {
    targetState.mode = "drain";
    targetState.desync = { at: now, reason };
    targetState.desyncCount += 1;
    targetState.floorBreaches = 0;
    ctx.lastDesyncAt = now;
    ctx.desyncTimes.push(now);
    if (ctx.desyncTimes.length > 20) {
      ctx.desyncTimes.shift();
    }
    const stopped = stopPendingHacks(
      ns,
      ctx,
      targetState,
      now,
    );
    ctx.decide(`desync:${targetState.host}`, `drain-${targetState.host}`, { why: reason.replace(/\s+/g, "_"), hacksStopped: stopped });
    return targetReportRow(cand, "drain", reason);
  }
  const phase = moneyPhase(targetState.inflight, now, Math.max(opts.gap / 2, 2 * ctx.lagSteady));
  const topUpOpts = {
    ...opts,
    dipFraction: envelope.hackFraction,
    dipMargin: Math.max(valueOrIfFalsy(opts.margin, 0), valueOrIfFalsy(envelope.margin, 0)),
    phase,
  };
  let topUp = planTopUp(
    model,
    engine,
    state,
    committedEffects(targetState),
    topUpOpts,
  );
  if (topUp && topUp.by === "phase") {
    targetState.fullShort = valueOrIfFalsy(targetState.fullShort, 0) + 1;
    if (targetState.fullShort < FULL_SHORT_TICKS) {
      topUp = null;
    }
  } else if (phase === "full") {
    targetState.fullShort = 0;
  }
  if (topUp && pool.freeGb > 0) {
    dispatchPrep(
      ns,
      ctx,
      cand,
      topUp,
      pool,
      opts,
      now,
      pool.freeGb / 2,
    );
    targetState.note = "topping up";
    targetState.fullShort = 0;
  }
  return null;
}

/**
 * One target this tick. mode: serve (holds a share, or lead/priority: prep then batch),
 * track (fell out: observe, drain, never dispatch), ahead (prep on idle RAM, never batch).
 */
export function serviceTarget(ns, ctx, cand, pool, opts, now, mode) {
  const targetState = cand.targetState;
  targetState.seenAt = now;
  const batches = targetState.inflight.filter((wave) => wave.kind === "batch").length;
  const waves = targetState.inflight.length - batches;
  if (targetState.mode === "drain") {
    if (targetState.inflight.length > 0) {
      let reason = "";
      if (targetState.desync) {
        reason = targetState.desync.reason;
      }
      return targetReportRow(cand, "drain", reason);
    }
    targetState.mode = "prep";
  }
  if (batches === 0) {
    if (ctx.harvestByAt > 0) {
      return targetReportRow(cand, targetState.mode, "harvest: no prep before the install");
    }
    const prep = planPrep(
      cand.model,
      cand.engine,
      cand.state,
      committedEffects(targetState, cand.expDrop),
      opts,
    );
    if (prep.w1 > 0 || prep.g > 0) {
      return servePrep(
        ns,
        ctx,
        cand,
        pool,
        opts,
        now,
        mode,
        prep,
      );
    }
    if (waves > 0) {
      targetState.mode = "prep";
      return targetReportRow(cand, "prep", "waiting for the wave to land");
    }
  } else if (targetState.lastPlan) {
    const result = checkBatching(
      ns,
      ctx,
      cand,
      pool,
      opts,
      now,
    );
    if (result) {
      return result;
    }
  }
  if (mode === "ahead") {
    targetState.mode = "ready";
    return targetReportRow(cand, "ready", "prepared, waiting for a share");
  }
  // the launch-rate measure (state.js launchCap) starts over each time batching starts: a drain or a prep empties the
  // pipeline; targetState.rateKept, the last settled rate, caps the plan until the new measure settles
  if (targetState.mode !== "batch" || !(targetState.batchSince > 0)) {
    targetState.batchSince = now;
    targetState.rateSeen = null;
  }
  targetState.mode = "batch";
  if (!cand.plan) {
    if (batches === 0 && !cand.choice && mode !== "track") {
      dispatchNibble(
        ns,
        ctx,
        cand,
        pool,
        opts,
        now,
      );
    }
    return targetReportRow(cand, targetState.mode, targetState.note);
  }
  dispatchBatches(
    ns,
    ctx,
    cand,
    pool,
    opts,
    now,
  );
  return targetReportRow(cand, "batch", targetState.note);
}

/**
 * Hack-only bites on idle prey before an install wipes their money: nothing in flight on
 * it, no plan, at the prepped floor, and the hack lands harvestMarginMs before harvestByAt.
 */
export function harvestBeforeInstall(ns, ctx, candidates, pool, opts, now) {
  if (!(ctx.harvestByAt > 0) || ctx.paused || ctx.hackPays === false) {
    return 0;
  }
  const leftMs = ctx.harvestByAt - now - opts.harvestMarginMs;
  const cap = Math.min(opts.fractionMax, 1 - opts.moneyFloor);
  if (!(leftMs > 0) || !(cap > 0)) {
    return 0;
  }
  const full = candidates.filter((cand) => !cand.plan && cand.choice && cand.model.moneyMax > 0 && cand.state.money >= cand.model.moneyMax * opts.moneyFloor);
  const prey = full.filter((cand) => cand.weakenNow * HACK_TIME_RATIO <= leftMs && cand.targetState.inflight.length === 0);
  prey.sort((first, second) => second.state.money - first.state.money);
  let sent = 0;
  for (const cand of prey) {
    if (Math.min(opts.maxExecs - ctx.execsThisTick, ctx.procBudget - ctx.procsInFlight) < 1) {
      break;
    }
    const hackPart = cand.engine.hackPercent(cand.state.security);
    const want = Math.floor(Math.min(cap, valueOrIfFalsy(Number(cand.choice.hackFraction), 0)) / valueOrIfFalsy(hackPart, Infinity));
    if (want < 1) {
      continue;
    }
    const jobs = [{
      file: WORKER_FILE_BY_USE.hk,
      need: want,
      at: 0,
      part: "h",
    }];
    const placed = placeJobs(
      ns,
      ctx,
      pool,
      jobs,
      cand.targetState.host,
      opts,
      false,
      Infinity,
    );
    if (!placed || placed.procs === 0) {
      continue;
    }
    const hackTime = cand.weakenNow * HACK_TIME_RATIO;
    cand.targetState.inflight.push(nibbleEntry(placed, now, hackTime));
    sent += 1;
  }
  return sent;
}

/** One target's report row, one entry of the report's `targets`; planIncomePerS is the allocator's rate for it, not money landed. */
export function targetReportRow(cand, phase, note) {
  const plan = valueOrIfFalsy(cand.plan, null);
  let planIncomePerS = 0;
  let gb = 0;
  let hackIncome = 0;
  let stockIncome = 0;
  if (plan) {
    planIncomePerS = Math.round(valueOrIfFalsy(plan.income, 0));
    gb = valueOrIfFalsy(Math.round(heldGb(plan, valueOrIfFalsy(plan.rate, 0))), 0);
    hackIncome = Number(valueOrIfFalsy(plan.hackIncome, 0));
    stockIncome = Number(valueOrIfFalsy(plan.stockIncome, 0));
  }
  let readyAt = null;
  if (phase === "prep" && cand.targetState.inflight.length) {
    readyAt = Math.max(...cand.targetState.inflight.map((wave) => wave.end));
  }
  return {
    host: cand.targetState.host,
    phase,
    planIncomePerS,
    ramGigabytes: gb,
    readyAt,
    batches: cand.targetState.inflight.filter((wave) => wave.kind === "batch").length,
    waves: cand.targetState.inflight.filter((wave) => wave.kind !== "batch").length,
    hackIncome,
    stockIncome,
    desyncs: cand.targetState.desyncCount,
    note: valueOrIfFalsy(note, ""),
  };
}

const BRAIN_LOST_MS = 180e3; // WORLD silent this long (a deploy reboot restarts the brain in seconds)
/** The watchdog: the brain is lost (no WORLD for BRAIN_LOST_MS since this life began or the last try) and no os-brain.js
 * runs on home: start one there, flagless (its saved mode block holds). HGW runs on every node and already pays exec and ps. */
export function reviveBrain(ns, kit, ctx, now) {
  if (!kit.brainAbsent || now - Math.max(kit.worldAt, kit.startedAt, valueOrIfFalsy(ctx.reviveAt, 0)) < BRAIN_LOST_MS) {
    return;
  }
  ctx.reviveAt = now;
  try {
    const homeProcs = ns.ps("home");
    const brainRuns = homeProcs.some((proc) => String(proc.filename).replace(/^\//, "") === "os-brain.js");
    if (!brainRuns) {
      ns.exec("os-brain.js", "home");
    }
  } catch {
    /* the next try */
  }
}
