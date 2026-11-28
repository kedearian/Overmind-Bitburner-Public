// lobe/hgw/spare.js: the lends: exp (xp loops or hack/grow waves), share, Stanek charge.
// The brain says how many GB go to each (brain/orders.js lend); this places them, sizes them
// and takes them back. A lend placed is a lend reported, so the brain sees the real split.
// Release: kill by pid frees RAM now; HGW_SPARE holds {formatVersion, xp, share, charge} generations, a
// new one reaches workers whose pids died with an older lobe. A restart keeps the gens it
// finds, so a deploy restart leaves the loops working.
// Gotchas: no minimum lend (a 64 GB gate idles the opener); fills honour maxExecs as they
// place, not counted after; one charge.js per block carrying every cell, biggest first (StaneksGift.ts:33-39).

import { PORT, publish, peekOne } from "/core/ports.js";
import { WORKER_FILE_BY_USE, WORKER_GB_BY_USE, ourGbByHost } from "/lobe/hgw/state.js";
import { expPlan } from "/plan/hgw/exp.js";
import { zeroIfFalsy } from "/core/helpers.js";

// xg: the grow loop, one exp generation with xp
const GEN_KEY = {
  xp: "xp",
  xg: "xp",
  xh: "xp",
  xr: "xp",
  xw: "xp",
  sh: "share",
  ch: "charge",
};
const GROW = 2; // a charge cell re-places when a block holds this many times its threads (fillCharge, chargeGrowingHosts)
const FILE_OF = {
  xp: WORKER_FILE_BY_USE.xp,
  xg: WORKER_FILE_BY_USE.xg,
  sh: WORKER_FILE_BY_USE.sh,
  ch: WORKER_FILE_BY_USE.ch,
};
// Shared empty stand-ins for a missing table or list: only read, never changed.
const EMPTY_TABLE = {};
const EMPTY_LIST = [];

/** The list, or an empty list when it is missing. */
function emptyListIfFalsy(list) {
  if (list) {
    return list;
  }
  return EMPTY_LIST;
}

/** The generations on HGW_SPARE, or fresh ones when the port is empty or junk. */
export function readGenerations(ns, now) {
  try {
    const raw = peekOne(ns, PORT["HGW_SPARE"]);
    let gens = null;
    if (raw) {
      gens = JSON.parse(raw);
    }
    if (gens && gens.formatVersion === 1 && gens.xp && gens["share"] && gens.charge) {
      return { xp: String(gens.xp), share: String(gens["share"]), charge: String(gens.charge) };
    }
  } catch {
    // fresh below
  }
  return { xp: `x${now}`, share: `s${now}`, charge: `c${now}` };
}

export function announceSpare(ns, gen) {
  const message = {
    formatVersion: 1,
    xp: gen.xp,
    share: gen["share"],
    charge: gen.charge,
  };
  return publish(ns, PORT["HGW_SPARE"], JSON.stringify(message));
}

/** GB held by spare workers of one use ("xp", "sh", "ch"), or all of them. */
export function spareHeldGb(ctx, use) {
  let held = 0;
  for (const worker of ctx.spare.pids) {
    if (!use || worker.use === use) {
      held = held + worker.ramGigabytes;
    }
  }
  return held;
}

/** Kill one pid; true only when the game says it was killed. */
function killPid(ns, pid) {
  try {
    return ns.kill(pid) === true;
  } catch {
    return false;
  }
}

/** Recomputes the pool's free GB from its hosts. */
function sumFree(pool) {
  let freeGb = 0;
  for (const host of pool.hosts) {
    freeGb = freeGb + host.free;
  }
  return freeGb;
}

/**
 * Kill one spare worker and give its RAM back to its host in the pool, so this tick can place on it: only the GB within
 * the host's grant, since a grant under what we hold there leaves the host no free GB.
 * `ours`: ourGbByHost(ctx) taken before the drop; the dropped GB come off it, so a run of drops shares one map.
 */
export function dropSpare(ns, ctx, pool, worker, ours = ourGbByHost(ctx)) {
  killPid(ns, worker.pid);
  if (worker.use === "xh") {
    ctx.spare.hackLoopKills = zeroIfFalsy(ctx.spare.hackLoopKills) + 1; // hack loop kills are counted for the report
  }
  ctx.spare.pids = ctx.spare.pids.filter((other) => other.pid !== worker.pid);
  ours.set(worker.host, zeroIfFalsy(ours.get(worker.host)) - worker.ramGigabytes);
  const host = pool.hosts.find((candidate) => candidate.name === worker.host);
  if (host) {
    host.free = Math.max(host.free, Math.min(host.free + worker.ramGigabytes, host.cap - zeroIfFalsy(ours.get(host.name))));
  }
}

/** Stop every worker of `uses`; their generation moves on so orphans follow. */
export function stopSpare(ns, ctx, uses, now = Date.now()) {
  for (const use of uses) {
    ctx.spare.generations[GEN_KEY[use]] = `${use}${now}`;
  }
  announceSpare(ns, ctx.spare.generations);
  let stopped = 0;
  for (const worker of ctx.spare.pids) {
    if (uses.includes(worker.use) && killPid(ns, worker.pid)) {
      stopped += 1;
    }
  }
  ctx.spare.pids = ctx.spare.pids.filter((worker) => !uses.includes(worker.use));
  return stopped;
}

/**
 * Workers on hosts gone from the pool always go. Then kill workers of `use` until it
 * holds at most `wantGb`, only once it holds more than want x high (a want of 0 is the
 * batches asking for the whole pool): home first, then the smallest, so the fewest weakens are thrown away.
 * `target`: only the workers of `use` on that prey (a hack loop farm is trimmed as it is filled, a prey at a time).
 * `ours`: ourGbByHost(ctx), shared by back-to-back trims; each drop takes its GB off it.
 */
export function trimSpare(ns, ctx, pool, use, wantGb, high, target = null, ours = ourGbByHost(ctx)) {
  const inPool = new Set(pool.hosts.map((host) => host.name));
  function isOwn(worker) {
    return worker.use === use && (target === null || worker.target === target);
  }
  let dropped = 0;
  for (const worker of ctx.spare.pids.filter((one) => isOwn(one) && !inPool.has(one.host))) {
    dropSpare(
      ns,
      ctx,
      pool,
      worker,
      ours,
    );
    dropped += 1;
  }
  // a host whose grant fell under what we hold there (a pad the brain reserved): these loops never end on their own,
  // so they give back the GB over the grant, smallest first, no more (batch pieces land and free theirs)
  for (const host of pool.hosts) {
    let over = zeroIfFalsy(ours.get(host.name)) - host.cap;
    const onHost = ctx.spare.pids.filter((one) => isOwn(one) && one.host === host.name);
    onHost.sort((one, other) => one.ramGigabytes - other.ramGigabytes);
    for (const worker of onHost) {
      if (!(over > 1e-9)) {
        break;
      }
      dropSpare(
        ns,
        ctx,
        pool,
        worker,
        ours,
      );
      over -= worker.ramGigabytes;
      dropped += 1;
    }
  }
  let held = 0;
  for (const worker of ctx.spare.pids) {
    if (isOwn(worker)) {
      held = held + worker.ramGigabytes;
    }
  }
  if (!(held > wantGb * high + 1e-9)) {
    pool.freeGb = sumFree(pool);
    return dropped;
  }
  // smallest first, so the cut stops near the want and the fewest weakens are thrown away; but a hack loop's 1-thread xr
  // are its reseeds, which the fill never puts back while a fat holds the GB: they go last
  function isSeed(worker) {
    return use === "xr" && worker.threads === 1;
  }
  function trimOrder(first, second) {
    const homeFirst = (second.host === "home") - (first.host === "home");
    if (homeFirst) {
      return homeFirst;
    }
    const seedsLast = isSeed(first) - isSeed(second);
    if (seedsLast) {
      return seedsLast;
    }
    return first.ramGigabytes - second.ramGigabytes;
  }
  const order = ctx.spare.pids.filter(isOwn);
  order.sort(trimOrder);
  for (const worker of order) {
    if (held <= wantGb + 1e-9) {
      break;
    }
    dropSpare(
      ns,
      ctx,
      pool,
      worker,
      ours,
    );
    held -= worker.ramGigabytes;
    dropped += 1;
  }
  pool.freeGb = sumFree(pool);
  return dropped;
}

/** Fill order compare: home last, then largest free first. */
function homeLastBiggestFirst(first, second) {
  const homeLast = (first.name === "home") - (second.name === "home");
  if (homeLast) {
    return homeLast;
  }
  return second.free - first.free;
}

/** Hosts in fill order: largest free first, home last (its cores are the batches'). */
function fillOrder(pool) {
  const hosts = [...pool.hosts];
  hosts.sort(homeLastBiggestFirst);
  return hosts;
}

/**
 * Grow `use` toward `wantGb` with new processes (never a kill and restart: that throws
 * away a weaken), so a top-up is free and trimSpare alone holds the band. Honours maxExecs.
 */
export function fillSpare(ns, ctx, pool, use, wantGb, target, opts) {
  let left = wantGb - spareHeldGb(ctx, use);
  if (!(left >= WORKER_GB_BY_USE[use])) {
    return 0;
  }
  let preyArg = "n00dles";
  if (target) {
    preyArg = target;
  }
  let preyName = "";
  if (target) {
    preyName = target;
  }
  let started = 0;
  for (const host of fillOrder(pool)) {
    if (left < WORKER_GB_BY_USE[use] || ctx.execsThisTick >= opts.maxExecs) {
      break;
    }
    const threads = Math.floor(Math.min(host.free, left) / WORKER_GB_BY_USE[use]);
    if (threads < 1) {
      continue;
    }
    let pid = 0;
    try {
      pid = ns.exec(
        FILE_OF[use],
        host.name,
        { threads, temporary: true },
        preyArg,
        ctx.spare.generations[GEN_KEY[use]],
        PORT["HGW_SPARE"],
        ctx.nextId++,
      );
    } catch {
      pid = 0;
    }
    ctx.execsThisTick += 1;
    if (!pid) {
      host.free = 0;
      continue;
    }
    const gb = threads * WORKER_GB_BY_USE[use];
    ctx.spare.pids.push({
      pid,
      host: host.name,
      threads,
      use,
      ramGigabytes: gb,
      cell: "",
      target: preyName,
    });
    host.free -= gb;
    left -= gb;
    started += 1;
  }
  pool.freeGb = sumFree(pool);
  return started;
}

/** A Stanek cell as the charge worker reads it. */
function cellPoint(cell) {
  return { x: Number(cell.x), y: Number(cell.y) };
}

/**
 * Charge: one charge.js per block (or on the order's host), biggest block first, each carrying every
 * cell and charging them in turn with all its threads. The biggest run sets every cell's record, the
 * others add count: the effect takes ln(record + 1) and (count + 1)^0.07 (CotMG/formulas/effect.ts:3-12)
 * and each charge adds its threads to record x count (StaneksGift.ts:33-39), so a run per cell split
 * the record F ways for F times the count. New cells or a new host: stop all and place again. A run is
 * re-placed when its block now holds twice its threads. The largest block may take the whole lend, and the
 * smallest runs give that GB back: the record's ln beats the count's 0.07 power up to 1.6m threads.
 */
export function fillCharge(ns, ctx, pool, charge, gbWant, opts, now) {
  let cells = [];
  if (charge && Array.isArray(charge.cells)) {
    cells = charge.cells;
  }
  let pinnedHost = null;
  if (charge && charge.host) {
    pinnedHost = charge.host;
  }
  const key = JSON.stringify([cells, pinnedHost]);
  if (ctx.spare.chargeKey !== key) {
    if (spareHeldGb(ctx, "ch") > 0) {
      stopSpare(
        ns,
        ctx,
        ["ch"],
        now,
      );
    }
    ctx.spare.chargeKey = key;
  }
  if (!(gbWant > 0) || !cells.length) {
    trimSpare(
      ns,
      ctx,
      pool,
      "ch",
      0,
      1,
    );
    return 0;
  }
  const spec = { formatVersion: 1, cells: cells.map(cellPoint) };
  const arg = JSON.stringify(spec);
  let left = gbWant - spareHeldGb(ctx, "ch");
  function chargeRunOn(host) {
    const found = ctx.spare.pids.find((worker) => worker.use === "ch" && worker.host === host.name);
    if (found) {
      return found;
    }
    return null;
  }
  // a run's own block counts as free for a re-place
  function roomOn(host) {
    const chargeRun = chargeRunOn(host);
    let runGb = 0;
    if (chargeRun && chargeRun.ramGigabytes) {
      runGb = chargeRun.ramGigabytes;
    }
    return host.free + runGb;
  }
  let hosts;
  if (charge.host) {
    hosts = pool.hosts.filter((host) => host.name === charge.host);
  }
  else {
    hosts = [...pool.hosts];
  }
  hosts.sort((one, other) => roomOn(other) - roomOn(one));
  // a new lobe (an install restarts it): one pass on the whole largest free block sets every cell's record for the cycle
  // in F seconds (StaneksGift.ts:33-39); it is not the lend, so it is not held, and the runs below build the count
  const big = hosts[0];
  if (!ctx.spare.burst && big && big.free >= WORKER_GB_BY_USE.ch && ctx.execsThisTick < opts.maxExecs) {
    const threads = Math.floor(big.free / WORKER_GB_BY_USE.ch);
    try {
      ctx.spare.burst = ns.exec(
        WORKER_FILE_BY_USE.ch,
        big.name,
        { threads, temporary: true },
        ctx.spare.generations.charge,
        PORT["HGW_SPARE"],
        JSON.stringify({ ...spec, once: true }),
      );
    } catch {
      ctx.spare.burst = 0;
    }
    ctx.execsThisTick += 1;
    if (ctx.spare.burst) {
      big.free -= threads * WORKER_GB_BY_USE.ch;
      ctx.decide("charge-burst", `burst-${threads}`, { host: big.name });
    }
  }
  let started = 0;
  for (const host of hosts) {
    if (ctx.execsThisTick >= opts.maxExecs) {
      break;
    }
    const running = chargeRunOn(host);
    const roomGb = roomOn(host);
    let wantGb;
    if (host === hosts[0]) {
      wantGb = gbWant;
    } else {
      let runningGb = 0;
      if (running) {
        runningGb = running.ramGigabytes;
      }
      wantGb = left + runningGb;
    }
    const threads = Math.floor(Math.min(roomGb, wantGb) / WORKER_GB_BY_USE.ch);
    if (running) {
      if (threads < GROW * running.threads) {
        continue;
      }
      killPid(ns, running.pid);
      ctx.spare.pids = ctx.spare.pids.filter((worker) => worker.pid !== running.pid);
      host.free += running.ramGigabytes;
      left += running.ramGigabytes;
    } else if (threads < 1) {
      continue;
    }
    let pid = 0;
    try {
      pid = ns.exec(
        WORKER_FILE_BY_USE.ch,
        host.name,
        { threads, temporary: true },
        ctx.spare.generations.charge,
        PORT["HGW_SPARE"],
        arg,
      );
    } catch {
      pid = 0;
    }
    ctx.execsThisTick += 1;
    if (!pid) {
      host.free = 0;
      continue;
    }
    ctx.spare.pids.push({
      pid,
      host: host.name,
      threads,
      use: "ch",
      ramGigabytes: threads * WORKER_GB_BY_USE.ch,
      cell: arg,
      target: "",
    });
    if (!ctx.spare.commutatorSeen) {
      ctx.spare.commutatorSeen = true;
      try {
        ns.toast("Commutator turning. We feed every cell the whole block, in turn; the gift grows on rotation.", "info", 12000);
      } catch {
        // no toast
      }
    }
    host.free -= threads * WORKER_GB_BY_USE.ch;
    left -= threads * WORKER_GB_BY_USE.ch;
    started += 1;
  }
  // over the lend (the largest run took more, or the lend fell): the smallest runs go first
  const chargeRuns = ctx.spare.pids.filter((worker) => worker.use === "ch");
  chargeRuns.sort((one, other) => one.ramGigabytes - other.ramGigabytes);
  for (const worker of chargeRuns) {
    if (!(left < -1e-9)) {
      break;
    }
    killPid(ns, worker.pid);
    ctx.spare.pids = ctx.spare.pids.filter((other) => other.pid !== worker.pid);
    for (const host of pool.hosts) {
      if (host.name === worker.host) {
        host.free += worker.ramGigabytes;
      }
    }
    left += worker.ramGigabytes;
  }
  pool.freeGb = sumFree(pool);
  return started;
}

/**
 * Hosts whose charge run can still grow GROW-fold on them (the grant left and the host's cap allow it, as
 * fillCharge sizes it): the other lends keep off these hosts until the run has grown, so the RAM a wave frees
 * there is the charge's and not the next wave's. The largest run may grow into the whole lend (fillCharge).
 * -> Set of host names.
 */
export function chargeGrowingHosts(ctx, pool, cells, gbWant) {
  let cellCount = 0;
  if (Array.isArray(cells)) {
    cellCount = cells.length;
  }
  const growing = new Set();
  if (!(gbWant > 0) || !cellCount) {
    return growing;
  }
  const left = gbWant - spareHeldGb(ctx, "ch");
  const top = largestChargeRun(ctx);
  for (const worker of ctx.spare.pids) {
    if (worker.use !== "ch") {
      continue;
    }
    const host = pool.hosts.find((candidate) => candidate.name === worker.host);
    if (!host) {
      continue;
    }
    let roomGb = left + worker.ramGigabytes;
    if (worker === top) {
      roomGb = gbWant;
    }
    if (Math.min(roomGb, host.cap) >= GROW * worker.ramGigabytes) {
      growing.add(worker.host);
    }
  }
  return growing;
}

/** The largest charge run, or null: its threads are every cell's record. */
export function largestChargeRun(ctx) {
  const chargeRuns = ctx.spare.pids.filter((worker) => worker.use === "ch");
  chargeRuns.sort((one, other) => other.ramGigabytes - one.ramGigabytes);
  if (chargeRuns[0]) {
    return chargeRuns[0];
  }
  return null;
}

/** The host of the largest charge run while that run can still double into the lend: no batch room either (lobe/hgw.js).
 * A batch piece there lands and frees it; a new one would hold the run at the block it first found. */
export function chargeTopHost(ctx, pool, gbWant) {
  const top = largestChargeRun(ctx);
  if (!top) {
    return null;
  }
  const host = pool.hosts.find((candidate) => candidate.name === top.host);
  if (host && Math.min(gbWant, host.cap) >= GROW * top.ramGigabytes) {
    return host;
  }
  return null;
}

/** The pool the other lends place on: the hosts a charge cell can still grow on are held for it (chargeGrowingHosts). */
export function poolForLends(ctx, pool, charge, gbWant) {
  let cells = null;
  if (charge) {
    cells = charge.cells;
  }
  const reserved = chargeGrowingHosts(
    ctx,
    pool,
    cells,
    gbWant,
  );
  if (!reserved.size) {
    return pool;
  }
  return { ...pool, hosts: pool.hosts.filter((host) => !reserved.has(host.name)) };
}

/**
 * The exp, share and push wants: the split's figure plus the idle RAM where the order sends it (exp or share), plus the charge
 * grant the hosts could not place. A charge run takes only the free block it finds on its host: the rest of a charge grant is not the
 * charge's and not batch RAM, it is idle now and goes to the idle use, exp when the order names none.
 * fillWant: the fill lend's exp GB (`fillGb`), which no wave takes (it holds its GB until it lands): weaken loops only,
 * money untouched. The rest (brain lend, plans' leftover) keeps the best pick on pickGb; none: a forced weaken (pickVerb).
 */
export function lendWants(split, idleTo, idleGb, chargeHeld, fillGb = 0) {
  const unplaced = Math.max(0, zeroIfFalsy(split.chargeGb) - zeroIfFalsy(chargeHeld));
  let unplacedTo = "exp";
  if (idleTo === "share") {
    unplacedTo = "share";
  }
  function idleFor(use) {
    let fromIdle = 0;
    if (idleTo === use) {
      fromIdle = idleGb;
    }
    let fromCharge = 0;
    if (unplacedTo === use) {
      fromCharge = unplaced;
    }
    return fromIdle + fromCharge;
  }
  const expWant = zeroIfFalsy(split.expGb) + idleFor("exp");
  let fillWant = 0;
  if (idleTo === "exp") {
    fillWant = Math.min(fillGb, expWant);
  }
  const hasRest = expWant - fillWant >= 1;
  let pickGb = expWant;
  let pickVerb = "weaken";
  if (hasRest) {
    pickGb = expWant - fillWant;
    pickVerb = null;
  }
  const shareWant = zeroIfFalsy(split.shareGb) + idleFor("share");
  return {
    expWant,
    shareWant,
    pushGb: zeroIfFalsy(split.pushGb),
    unplaced,
    fillWant,
    pickGb,
    pickVerb,
  };
}

/**
 * One exp wave of hack or grow: `threads` verb threads plus `repair` weakens, one process per host, no landing time
 * (plain delay 0: adoptRunning leaves them alone). Lands at weakenNow/4 (hack) or 0.8 weakenNow (grow); the repair weakens at weakenNow. `slot`: "wave" (exp) or "pw:<host>" (a push host: its own slot, so a push wave never holds up the exp farm).
 */
export function sendWave(ns, ctx, pool, plan, gbWant, weakenNow, opts, now, slot = "wave") {
  const isGrow = plan.verb === "grow";
  let verbFile = WORKER_FILE_BY_USE.hk;
  let verbCost = WORKER_GB_BY_USE.hk;
  if (isGrow) {
    verbFile = WORKER_FILE_BY_USE.gr;
    verbCost = WORKER_GB_BY_USE.gr;
  }
  const jobs = [[verbFile, verbCost, plan.threads], [WORKER_FILE_BY_USE.wk, WORKER_GB_BY_USE.wk, plan.repair]];
  // mkt: an exp wave on a push host flags the push side's verb (free points)
  let pushSide = "S";
  if (isGrow) {
    pushSide = "L";
  }
  let mkt = 0;
  if (plan.stockMark === 1) {
    mkt = 1;
  }
  else if (plan.stockMark === undefined && ctx.push instanceof Map && ctx.push.get(plan.target) === pushSide) {
    mkt = 1;
  }
  let landShare = 0.25;
  if (isGrow) {
    landShare = 0.8;
  }
  const wave = {
    verb: plan.verb,
    target: plan.target,
    sentAt: now,
    landsAt: now + weakenNow * landShare,
    endAt: now + weakenNow,
    landed: false,
    threads: 0,
    ramGigabytes: 0,
    pieces: [],
  };
  let budget = gbWant;
  for (const [jobFile, jobCost, jobThreads] of jobs) {
    const isVerb = jobFile === verbFile;
    let left = jobThreads;
    for (const host of fillOrder(pool)) {
      if (left < 1 || ctx.execsThisTick >= opts.maxExecs) {
        break;
      }
      const threads = Math.min(left, Math.floor(Math.min(host.free, budget) / jobCost));
      if (threads < 1) {
        continue;
      }
      let flag = 0; // mkt: the flagged verb
      if (isVerb) {
        flag = mkt;
      }
      let pid = 0;
      try {
        pid = ns.exec(
          jobFile,
          host.name,
          { threads, temporary: true },
          plan.target,
          0,
          ctx.nextId++,
          0,
          flag,
        );
      } catch {
        pid = 0;
      }
      ctx.execsThisTick += 1;
      if (!pid) {
        host.free = 0;
        continue;
      }
      host.free -= threads * jobCost;
      budget -= threads * jobCost;
      left -= threads;
      let isRepair = 1;
      if (isVerb) {
        isRepair = 0;
      }
      wave.pieces.push([pid, host.name, threads * jobCost, isRepair]);
      wave.ramGigabytes += threads * jobCost;
      if (isVerb) {
        wave.threads += threads;
      }
    }
  }
  pool.freeGb = sumFree(pool);
  if (wave.pieces.length) {
    ctx.spare[slot] = wave;
  }
  else {
    ctx.spare[slot] = null;
  }
  return ctx.spare[slot];
}

/** The exp farm's landing cycle in s (report lend.exp.cycleS): the slower of the wave out (send to landing) and the plan's
 *  verb (a loop lands every one); a hack.exp window holds two of them. null with neither. */
export function landingCycleSeconds(spare) {
  let waveS = 0;
  if (spare.wave) {
    waveS = (spare.wave.landsAt - spare.wave.sentAt) / 1000;
  }
  let threadS = 0;
  if (spare.plan && spare.plan.rate && spare.plan.rate.threadS) {
    threadS = spare.plan.rate.threadS;
  }
  const cycleS = Math.max(waveS, threadS);
  if (cycleS) {
    return cycleS;
  }
  return null;
}

/**
 * A wave is done once its verb landed; its repair weakens still in flight move to the
 * tail (still counted as ours until they land), so the next wave goes out at once.
 */
export function waveDone(ctx, now, graceMs, slot = "wave") {
  const wave = ctx.spare[slot];
  ctx.spare.tail = emptyListIfFalsy(ctx.spare.tail).filter((piece) => now < piece[3] + graceMs);
  if (!wave) {
    return true;
  }
  if (now < wave.landsAt + graceMs) {
    return false;
  }
  for (const piece of wave.pieces) {
    if (piece[3] === 1 && now < wave.endAt + graceMs) {
      ctx.spare.tail.push([piece[0], piece[1], piece[2], wave.endAt]);
    }
  }
  ctx.spare[slot] = null;
  return true;
}

/**
 * The push slice (lend.push.ramGigabytes) runs hack/grow waves on each push leg's host: drain over half full, refill under it; only
 * the push side's verb carries the stock flag (PlayerInfluencing.ts: chance = money moved / max money). The brain names
 * the legs to push (brain/orders.js marketPush: held, ready or armed), so every leg sent gets its wave.
 */
export function pushWave(ns, ctx, want, pool, cands, idleGb, ask, opts, now, graceMs) {
  const legs = emptyListIfFalsy(want.push).filter((leg) => leg.side === "grow" || leg.side === "hack");
  if (!legs.length || !(idleGb > 0) || ctx.paused) {
    return;
  }
  const gb = idleGb / legs.length; // an even slice a host, its own slot "pw:<host>": one wave in flight on each
  for (const leg of legs) {
    const candidate = cands.find((one) => one.exp.host === leg.host);
    const slot = `pw:${leg.host}`;
    if (!waveDone(
      ctx,
      now,
      graceMs,
      slot,
    ) || !candidate || !(candidate.exp.weakenMs > 0) || !(candidate.exp.moneyMax > 0)) {
      continue;
    }
    let verb = "hack";
    if (candidate.exp.money < candidate.exp.moneyMax / 2) {
      verb = "grow";
    }
    const wavePlan = expPlan({
      ...ask,
      ramGigabytes: gb,
      target: leg.host,
      verb,
    });
    if (!wavePlan || !(wavePlan.threads > 0)) {
      continue;
    }
    let flagged = 0;
    if (verb === leg.side) {
      flagged = 1;
    }
    const sent = sendWave(
      ns,
      ctx,
      pool,
      { ...wavePlan, stockMark: flagged },
      gb,
      candidate.exp.weakenMs,
      opts,
      now,
      slot,
    );
    if (!sent) {
      continue;
    }
    let oldPushAt = null;
    if (ctx.spare.pushAt && typeof ctx.spare.pushAt === "object") {
      oldPushAt = ctx.spare.pushAt;
    }
    ctx.spare.pushAt = { ...oldPushAt, [leg.host]: now }; // the report's live, a host
    let oldWaves = EMPTY_TABLE;
    if (ctx.spare.pushWaves) {
      oldWaves = ctx.spare.pushWaves;
    }
    const wavesSent = zeroIfFalsy(oldWaves[leg.host]) + 1;
    ctx.spare.pushWaves = { ...ctx.spare.pushWaves, [leg.host]: wavesSent };
    // record only: the wave out and the money it met, as this pass read it
    const sentWave = ctx.spare[slot];
    ctx.note(`pushWave:${leg.host}`, `${verb}-${leg.host}`, {
      ramGigabytes: Math.round(gb),
      flagged,
      threads: sentWave.threads,
      pieces: sentWave.pieces.length,
      money: Math.round(candidate.exp.money),
      moneyMax: Math.round(candidate.exp.moneyMax),
    });
  }
}

/** Kill every worker script on home (the install press is due); returns how many. */
export function clearHome(ns) {
  let list = [];
  try {
    list = ns.ps("home");
  } catch {
    list = [];
  }
  let killed = 0;
  for (const proc of list) {
    const fileName = String(proc.filename).replace(/^\//, "");
    if (!fileName.startsWith("worker/")) {
      continue;
    }
    try {
      if (ns.kill(proc.pid)) {
        killed += 1;
      }
    } catch {
      // gone
    }
  }
  return killed;
}

const LOOP_HOLD_MS = 60000;

/** True for a plan that runs an exp loop (weaken, grow loop or hack loop). */
function isExpLoop(plan) {
  if (!plan) {
    return false;
  }
  return plan.verb === "weaken" || plan.verb === "growLoop" || plan.verb === "hackLoop";
}

/**
 * An exp loop switch (xp <-> xg, or a new target) stands only once the new pick has held LOOP_HOLD_MS; until then the
 * running loop keeps its RAM. A prey refused every other tick would swap the loops each pass, and the trim would kill both
 * before a thread landed. Returns {plan, since}.
 */
export function holdLoop(plan, last, since, now) {
  if (!isExpLoop(plan) || !isExpLoop(last) || (plan.verb === last.verb && plan.target === last.target)) {
    return { plan, since: 0 };
  }
  let start = now;
  if (since > 0) {
    start = since;
  }
  if (now - start < LOOP_HOLD_MS) {
    return { plan: { ...last, threads: plan.threads }, since: start };
  }
  return { plan, since: 0 };
}
