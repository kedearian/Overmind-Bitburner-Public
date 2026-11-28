// lobe/hgw/state.js: the HGW lobe's model of the world: pool, targets, plan caches, ledger.
// Pool = the brain's grant per host minus what our own workers hold (`ours`); no pool
// policies here. Targets = the order's rooted hosts with money at our level.
// Gotchas: the plan caches key on a 1% level bucket (a replan every level-up is waste);
// prune verifies pids against an `alive` set built from ns.ps (no isRunning: 0.1 GB).

import { estimateEngine, formulasEngine, chooseBatch, batchFrontier } from "/plan/hgw/batch.js";
import { weakenPerThread, growFortify } from "/plan/hgw/formulas.js";
import { EXP_GB } from "/plan/hgw/exp.js";
import { zeroIfFalsy } from "/core/helpers.js";

export const WORKER_FILE_BY_USE = {
  hk: "worker/hack.js",
  gr: "worker/grow.js",
  wk: "worker/weaken.js",
  xp: "worker/xp.js",
  xg: "worker/xpg.js",
  xh: "worker/xph.js",
  sh: "worker/share.js",
  ch: "worker/charge.js",
};
// Worker GB are constants: getScriptRam is 0.1 GB the lobe does not carry.
export const WORKER_GB_BY_USE = { ...EXP_GB, xr: EXP_GB.xg, xw: EXP_GB.xp }; // xr, xw: the hack loop's reseeds (xpg.js) and holds (xp.js)
const PART_OF = { [WORKER_FILE_BY_USE.hk]: "h", [WORKER_FILE_BY_USE.gr]: "g", [WORKER_FILE_BY_USE.wk]: "w" };
const USE_OF = {
  [WORKER_FILE_BY_USE.xp]: "xp",
  [WORKER_FILE_BY_USE.xg]: "xg",
  [WORKER_FILE_BY_USE.xh]: "xh",
  [WORKER_FILE_BY_USE.sh]: "sh",
  [WORKER_FILE_BY_USE.ch]: "ch",
};
export const LANDING_GRACE_MS = 1500;
const PLAN_TTL_MS = 2000;
const FRONTIER_MARGIN_STEP = 0.005;
const SHORT_GB_FREE_SHARE = 0.1;
const SHORT_PROC_SHARE = 0.85;
const AHEAD_FREE_SHARE = 0.3;
export const STARVED_HOLD_MS = 15000;
const RATE_CAP_MARGIN = 1.25; // the plan may ask this much over the launch rate seen: room to climb, no runaway
const RATE_SEEN_EMA = 0.2; // per tick: the in-flight count settles in about a second
const LAUNCH_SETTLE_MS = 2000; // past one weaken time: the pipeline is full, the count is the rate
// Shared empty stand-ins for a missing table or list: only read, never changed.
const EMPTY_TABLE = {};
const EMPTY_LIST = [];

/** The value, or 1 when it is falsy. */
function oneIfFalsy(value) {
  if (value) {
    return value;
  }
  return 1;
}

/** The value, or "" when it is falsy. */
function emptyTextIfFalsy(value) {
  if (value) {
    return value;
  }
  return "";
}

/** The list, or an empty list when it is missing. */
function emptyListIfFalsy(list) {
  if (list) {
    return list;
  }
  return EMPTY_LIST;
}

/** The table, or an empty table when it is missing. */
function emptyTableIfFalsy(table) {
  if (table) {
    return table;
  }
  return EMPTY_TABLE;
}

/** The file name without a leading slash. */
function bareName(fileName) {
  return String(emptyTextIfFalsy(fileName)).replace(/^\//, "");
}

/** The GB a lend asks for, or 0 when there is no such lend. */
function lendGb(lend) {
  if (lend) {
    return lend.ramGigabytes;
  }
  return 0;
}

/**
 * Lends cut to the pool, charge first, then share, then push, then exp.
 * -> {chargeGb, shareGb, expGb, pushGb, batchGb, cut}: `cut` says a lend was larger than the pool.
 */
export function splitPool(wholeGb, lend) {
  const whole = Math.max(0, zeroIfFalsy(Number(wholeGb)));
  const lends = emptyTableIfFalsy(lend);
  let left = whole;
  let cut = false;
  function takeGb(gb) {
    const want = Math.max(0, zeroIfFalsy(Number(gb)));
    if (want > left + 1e-9) {
      cut = true;
    }
    const got = Math.min(left, want);
    left -= got;
    return got;
  }
  const chargeGb = takeGb(lendGb(lends.charge));
  const shareGb = takeGb(lendGb(lends["share"]));
  const pushGb = takeGb(lendGb(lends.push)); // the stock push's lend
  const expGb = takeGb(lendGb(lends.exp));
  return {
    chargeGb,
    shareGb,
    expGb,
    pushGb,
    batchGb: left,
    cut,
  };
}

/** The pieces list of one push wave (for flatMap). */
function wavePiecesOf(wave) {
  return wave.pieces;
}

/** GB our workers hold per host, from the ledger, spare workers and the exp wave. */
export function ourGbByHost(ctx) {
  const gbByHost = new Map();
  function addGb(host, gb) {
    gbByHost.set(host, zeroIfFalsy(gbByHost.get(host)) + zeroIfFalsy(Number(gb)));
  }
  for (const target of ctx.targets.values()) {
    for (const entry of target.inflight) {
      for (const piece of emptyListIfFalsy(entry.pieces)) {
        addGb(piece[1], piece[2]);
      }
    }
  }
  for (const worker of ctx.spare.pids) {
    addGb(worker.host, worker.ramGigabytes);
  }
  for (const piece of emptyListIfFalsy(ctx.linger)) {
    addGb(piece[1], piece[2]);
  }
  let expWavePieces = EMPTY_LIST;
  if (ctx.spare.wave && ctx.spare.wave.pieces) {
    expWavePieces = ctx.spare.wave.pieces;
  }
  const pushWavePieces = pushWavesOut(ctx.spare).flatMap(wavePiecesOf);
  const tailPieces = emptyListIfFalsy(ctx.spare.tail);
  for (const piece of expWavePieces) {
    addGb(piece[1], piece[2]);
  }
  for (const piece of pushWavePieces) {
    addGb(piece[1], piece[2]);
  }
  for (const piece of tailPieces) {
    addGb(piece[1], piece[2]);
  }
  return gbByHost;
}

/** The push waves out: one slot a push host, ctx.spare["pw:<host>"] (lobe/hgw/spare.js pushWave). */
export function pushWavesOut(spare) {
  const slots = emptyTableIfFalsy(spare);
  const waves = [];
  for (const key of Object.keys(slots)) {
    if (key.startsWith("pw:") && slots[key]) {
      waves.push(slots[key]);
    }
  }
  return waves;
}

/** Sort order for grow: most cores first, then most free GB. */
function moreCoresFirst(first, second) {
  const byCores = second.cores - first.cores;
  if (byCores) {
    return byCores;
  }
  return second.free - first.free;
}

/** Sort order for hack: fewest cores first, then most free GB. */
function fewerCoresFirst(first, second) {
  const byCores = first.cores - second.cores;
  if (byCores) {
    return byCores;
  }
  return second.free - first.free;
}

/**
 * The pool this tick: each granted host's room is min(grant - ours, max - used).
 * `hostRam(name)` -> {max, used}. Hosts under one worker thread are kept (spare may fit).
 */
export function buildPool(grants, cores, hostRam, ours, lend) {
  const hosts = [];
  const seen = new Set();
  const coreTable = emptyTableIfFalsy(cores);
  for (const grant of emptyListIfFalsy(grants)) {
    const name = String(grant.host);
    if (seen.has(name)) {
      continue;
    }
    seen.add(name);
    const ram = hostRam(name);
    if (!ram || !(ram.max > 0)) {
      continue;
    }
    const cap = Math.max(0, Math.min(zeroIfFalsy(Number(grant.ramGigabytes)), ram.max));
    const mine = zeroIfFalsy(ours.get(name));
    const free = Math.max(0, Math.min(cap - mine, ram.max - ram.used));
    const hostCores = Math.max(1, oneIfFalsy(Number(coreTable[name])));
    hosts.push({
      name,
      cap,
      free,
      otherGb: Math.max(0, cap - mine - free), // granted GB neither ours nor free
      max: ram.max,
      cores: hostCores,
    });
  }
  let wholeGb = 0;
  for (const host of hosts) {
    wholeGb += host.cap;
  }
  const split = splitPool(wholeGb, lend);
  let home;
  for (const host of hosts) {
    if (host.name === "home") {
      home = host;
      break;
    }
  }
  const forGrow = [...hosts].sort(moreCoresFirst);
  const forHack = [...hosts].sort(fewerCoresFirst);
  let freeGb = 0;
  for (const host of hosts) {
    freeGb += host.free;
  }
  // Plan grow and weaken with home's cores only when most of the pool is home.
  let planCores = 1;
  if (home && home.cap >= 0.5 * split.batchGb) {
    planCores = home.cores;
  }
  return {
    hosts,
    forGrow,
    forHack,
    wholeGb,
    capacityGb: split.batchGb,
    freeGb,
    split,
    planCores,
  };
}

/**
 * Facts about a target: null for a host with no money. required, baseSecurity and growth never move and are read once;
 * moneyMax and minSecurity are read again every call, because a hash lot moves them (HacknetHelpers.tsx:497, 517:
 * x0.98 min security, x1.02 max money a level) and a cached copy would price the next lot and the row's income off the old ones.
 */
export function targetFacts(ns, ctx, host) {
  const cached = ctx.facts.get(host);
  if (cached !== undefined) {
    if (cached) {
      try {
        cached.moneyMax = ns.getServerMaxMoney(host);
        cached.minSecurity = ns.getServerMinSecurityLevel(host);
      } catch {
        // the last read stands
      }
    }
    return cached;
  }
  let facts = null;
  try {
    const moneyMax = ns.getServerMaxMoney(host);
    if (moneyMax > 0) {
      facts = {
        moneyMax,
        required: ns.getServerRequiredHackingLevel(host),
        minSecurity: ns.getServerMinSecurityLevel(host),
        baseSecurity: ns.getServerBaseSecurityLevel(host),
        growth: ns.getServerGrowth(host),
      };
      if (!Number.isFinite(facts.required) || !(facts.growth > 0)) {
        facts = null;
      }
    }
  } catch {
    facts = null;
  }
  ctx.facts.set(host, facts);
  return facts;
}

/** Weaken time at min security from the reading now: hack time is linear in req x sec + 500. */
export function weakenAtMin(weakenNow, security, minSecurity, required) {
  function timeScale(sec) {
    return 2.5 * required * sec + 500;
  }
  return weakenNow * (timeScale(minSecurity) / timeScale(Math.max(minSecurity, security)));
}

/** The order's node mults in the planners' shape (missing = 1). */
export function nodeMultipliers(nodeMults) {
  const mults = emptyTableIfFalsy(nodeMults);
  function multOrOne(key) {
    if (Number.isFinite(mults[key])) {
      return mults[key];
    }
    return 1;
  }
  return {
    hackMoney: multOrOne("ScriptHackMoney"),
    growthRate: multOrOne("ServerGrowthRate"),
    weakenRate: multOrOne("ServerWeakenRate"),
    hackMoneyGain: multOrOne("ScriptHackMoneyGain"),
  };
}

/** Formulas engine when the order says Formulas.exe is owned and a test call works. */
export function makeEngine(formulas, ctx, model, now) {
  if (!formulas) {
    return estimateEngine(model);
  }
  if (ctx.formulasFailedAt && now - ctx.formulasFailedAt < 60000) {
    return estimateEngine(model);
  }
  try {
    const engine = formulasEngine(formulas, model);
    if (Number.isFinite(engine.hackPercent(model.minSecurity))) {
      return engine;
    }
  } catch {
    // falls through
  }
  ctx.formulasFailedAt = now;
  return estimateEngine(model);
}

/** 1% level steps: a plan made a level ago is still good, the drift margin covers it. */
export function levelBucket(level) {
  return Math.floor(Math.log(Math.max(1, oneIfFalsy(Number(level)))) / Math.log(1.01));
}

/** One stock worth rounded to quarter steps of log2. */
function worthStep(worth) {
  return Math.round(Math.log2(1 + Math.max(0, worth)) * 4);
}

/** The part of a plan cache key that follows the stock push and the stock worths. */
function stockKey(model) {
  let pushPart = "";
  if (model.push) {
    pushPart = "push:";
  }
  let worthPart = "";
  if (model.stock && Array.isArray(model.stock.worth)) {
    const steps = model.stock.worth.map(worthStep);
    worthPart = steps.join(",");
  }
  return pushPart + worthPart;
}

/** The wider hack fraction a push host may use, or 0. */
function pushCap(ctx, opts, host) {
  if (ctx.push.has(host) && opts.pushFractionMax > opts.fractionMax) {
    return opts.pushFractionMax;
  }
  return 0;
}

/** chooseBatch, re-chosen under the push cap where the push out-earns the money. */
export function choosePushAware(ctx, host, model, engine, budgets, opts) {
  const base = chooseBatch(
    model,
    engine,
    budgets,
    opts,
  );
  if (base) {
    base.fractionMax = opts.fractionMax;
  }
  const wide = pushCap(ctx, opts, host);
  if (!(wide > 0) || !base || !(base.stockIncome > base.hackIncome)) {
    return base;
  }
  const wider = chooseBatch(
    model,
    engine,
    budgets,
    { ...opts, fractionMax: wide },
  );
  if (!wider || !(wider.value > base.value)) {
    return base;
  }
  wider.fractionMax = wide;
  return wider;
}

/** The standalone choice for a host, replanned when an input moves (level by bucket). */
export function cachedChoice(ctx, target, model, engine, pool, opts, now) {
  const key = `${levelBucket(model.level)}|${engine.name}|${opts.cores}|${Math.round(pool.capacityGb / 32)}|${ctx.procBudget}|${opts.gap}|${opts.fractionMax}|${pushCap(ctx, opts, target.host)}|${opts.margin}|${opts.cushion}|${stockKey(model)}`;
  const cached = ctx.plans.get(target.host);
  if (cached && cached.key === key && now - cached.at < PLAN_TTL_MS) {
    return cached.choice;
  }
  const budgets = { ramGigabytes: pool.capacityGb, capacityGb: pool.capacityGb, procs: ctx.procBudget };
  const choice = choosePushAware(
    ctx,
    target.host,
    model,
    engine,
    budgets,
    opts,
  );
  ctx.plans.set(target.host, { key, at: now, choice });
  return choice;
}

/**
 * The launch rate a batching prey has shown, batches a second, as a cap on its plan: null while
 * unmeasured. Batches in flight over the weaken time is the launch rate (each lives one weaken
 * time), smoothed by RATE_SEEN_EMA; it counts from `targetState.batchSince` and reads only once the
 * pipeline has had a weaken time plus LAUNCH_SETTLE_MS to fill. The cap is RATE_CAP_MARGIN over
 * the rate seen, never under one batch per weaken time: a plan that asks a quarter more than the
 * dispatcher delivers climbs when it can and stops claiming RAM when it cannot. A prey whose last
 * dispatch stopped for RAM (`targetState.stopWhy` "nofit") has no cap: its limit is RAM, not the dispatcher.
 * While a refill after a prep or drain settles, the last settled rate (`targetState.rateKept`) stands in:
 * without it the plan would read the uncapped window rate for one weaken time after every prep.
 */
export function launchCap(target, weakenTimeMs, batchesNow, now) {
  const weakenTimeS = Number(weakenTimeMs) / 1000;
  if (!(target.batchSince > 0) || !(weakenTimeS > 0)) {
    target.rateSeen = null;
    return null;
  }
  const seen = Math.max(0, zeroIfFalsy(Number(batchesNow))) / weakenTimeS;
  if (target.rateSeen === null || target.rateSeen === undefined) {
    target.rateSeen = seen;
  } else {
    target.rateSeen = target.rateSeen + RATE_SEEN_EMA * (seen - target.rateSeen);
  }
  if (target.stopWhy === "nofit") {
    return null;
  }
  if (now - target.batchSince < weakenTimeMs + LAUNCH_SETTLE_MS) {
    if (target.rateKept > 0) {
      return Math.max(target.rateKept * RATE_CAP_MARGIN, 1 / weakenTimeS);
    }
    return null;
  }
  target.rateKept = target.rateSeen;
  return Math.max(target.rateSeen * RATE_CAP_MARGIN, 1 / weakenTimeS);
}

/** Batch RAM the ready set's plans (`wantGb`) leave over this tick: held is the capacity less what is left. */
export function idleBatchGb(pool, wantGb) {
  if (!Number.isFinite(pool.batchLeftGb)) {
    return 0;
  }
  return Math.max(0, pool.batchLeftGb - Math.max(0, zeroIfFalsy(Number(wantGb)) - (pool.capacityGb - pool.batchLeftGb)));
}

/** A ready host's batch menu for the shadow allocator; margin rounded up to 0.5% steps. */
export function cachedFrontier(ctx, candidate, pool, opts, baseMargin, now) {
  const cap = pushCap(ctx, opts, candidate.targetState.host);
  let fractionMax = opts.fractionMax;
  if (cap > 0) {
    fractionMax = cap;
  }
  let margin = opts.margin;
  if (opts.margin > baseMargin) {
    margin = Math.ceil(opts.margin / FRONTIER_MARGIN_STEP - 1e-9) * FRONTIER_MARGIN_STEP;
  }
  const key = `${levelBucket(candidate.model.level)}|${candidate.engine.name}|${opts.cores}|${opts.gap}|${opts.legs}|${fractionMax}|${margin}|${opts.cushion}|${stockKey(candidate.model)}|${Math.round(pool.capacityGb / 32)}`;
  const cached = ctx.frontiers.get(candidate.targetState.host);
  if (cached && cached.key === key && now - cached.at < PLAN_TTL_MS) {
    return cached;
  }
  const shapes = batchFrontier(
    candidate.model,
    candidate.engine,
    pool.capacityGb,
    { ...opts, margin, fractionMax },
  );
  const entry = {
    key,
    at: now,
    fractionMax,
    shapes,
  };
  ctx.frontiers.set(candidate.targetState.host, entry);
  return entry;
}

/** A shadow pick shaped like a chooseBatch result, so dispatch and rows read it as one. */
export function planFromPick(pick, fractionMax) {
  return {
    ...pick.shape.plan,
    rate: pick.rate,
    income: pick.income,
    hackIncome: pick.hackIncome,
    stockIncome: pick.stockIncome,
    realIncome: pick.realIncome,
    value: pick.income,
    fractionMax,
  };
}

export function newTarget(host, now) {
  return {
    host,
    mode: "idle",
    inflight: [],
    lastAnchor: 0,
    lastWindow: 0,
    lastHackAt: 0,
    lastPlan: null,
    stockMark: null,
    desync: null,
    desyncCount: 0,
    fullShort: 0,
    floorBreaches: 0,
    seenAt: now,
    note: "",
  };
}

/**
 * Drop what landed (by time) and, with `alive`, what died. Returns early deaths. A piece dropped by the clock may
 * still run (a worker started on a host at higher security lands late): it goes to `linger`, which still bills its
 * GB to the host until ns.ps says the pid is gone, or the pool hands that RAM out twice.
 */
export function pruneInflight(target, now, alive, linger) {
  let early = 0;
  const kept = [];
  for (const entry of target.inflight) {
    if (now > entry.end + LANDING_GRACE_MS) {
      if (linger) {
        for (const piece of emptyListIfFalsy(entry.pieces)) {
          if (!alive || alive.has(piece[0])) {
            linger.push(piece);
          }
        }
      }
      continue;
    }
    if (alive && entry.pid && !alive.has(entry.pid)) {
      if (now < entry.end - 2000) {
        early += 1;
      }
      continue;
    }
    kept.push(entry);
  }
  target.inflight = kept;
  return early;
}

/** Push evidence from adopted workers: a flagged hack pushes "S", a flagged grow "L". */
export function adoptPushEvidence(target, pieces, now) {
  let hackThreads = 0;
  let growThreads = 0;
  for (const piece of pieces) {
    if (!piece.stockMark) {
      continue;
    }
    if (piece.part === "h") {
      hackThreads += piece.threads;
    }
    else if (piece.part === "g") {
      growThreads += piece.threads;
    }
  }
  if (hackThreads + growThreads <= 0) {
    return;
  }
  let side = "L";
  if (hackThreads >= growThreads) {
    side = "S";
  }
  let threads = growThreads;
  if (side === "S") {
    threads = hackThreads;
  }
  target.stockMark = { side, at: now, threads };
}

/** GB per thread of a batch part ("h", "g" or "w"). */
function costOfPart(part) {
  if (part === "h") {
    return WORKER_GB_BY_USE.hk;
  }
  if (part === "g") {
    return WORKER_GB_BY_USE.gr;
  }
  return WORKER_GB_BY_USE.wk;
}

/** GB one adopted piece holds. */
function pieceGb(piece) {
  return piece.threads * costOfPart(piece.part);
}

/** The ledger row of one adopted piece: [pid, host, gb]. */
function pieceRow(piece) {
  return [piece.pid, piece.host, pieceGb(piece)];
}

/** Threads of one part across a group's pieces. */
function threadsOfPart(pieces, part) {
  let total = 0;
  for (const piece of pieces) {
    if (piece.part === part) {
      total += piece.threads;
    }
  }
  return total;
}

/** True when an in-flight list already holds an entry with this id. */
function hasEntryId(inflight, id) {
  for (const entry of inflight) {
    if (entry.id === id) {
      return true;
    }
  }
  return false;
}

/**
 * Rebuild the ledger from `ps` rows ({host, pid, filename, threads, args}): workers carry
 * (target, landing, id, index, mkt), so the processes describe every batch and wave in
 * flight. Spare workers come back as spare pids. Returns {adopted, spare}.
 * A prep wave's security drop counts each weaken at its host's cores (`cores`: host -> cores) and the node's weaken rate.
 */
export function adoptRunning(ctx, rows, gap, now, weakenRate = 1, cores = {}) {
  const groups = new Map();
  let maxId = 0;
  let spare = 0;
  for (const row of rows) {
    const file = bareName(row.filename);
    const threads = oneIfFalsy(Number(row.threads));
    if (USE_OF[file]) {
      // a 5th arg: the hack loop's hold or reseed
      const hasFifthArg = emptyListIfFalsy(row.args).length > 4;
      let use = USE_OF[file];
      if (hasFifthArg && USE_OF[file] === "xp") {
        use = "xw";
      }
      else if (hasFifthArg && USE_OF[file] === "xg") {
        use = "xr";
      }
      let cell = "";
      if (use === "ch") {
        cell = String(emptyTextIfFalsy(row.args[2]));
      }
      let preyName = "";
      if (use[0] === "x") {
        preyName = String(emptyListIfFalsy(row.args)[0]);
      }
      ctx.spare.pids.push({
        pid: row.pid,
        host: row.host,
        threads,
        use,
        ramGigabytes: threads * WORKER_GB_BY_USE[use],
        cell,
        target: preyName,
      });
      spare += 1;
      continue;
    }
    const part = PART_OF[file];
    if (!part || !Array.isArray(row.args) || row.args.length < 3) {
      continue;
    }
    const landing = Number(row.args[1]);
    // a plain delay: an exp wave or nibble, it lands on its own, but holds its GB until then
    if (!(landing > 1e12)) {
      if (!ctx.linger) {
        ctx.linger = [];
      }
      ctx.linger.push([row.pid, row.host, threads * costOfPart(part)]);
      continue;
    }
    const id = zeroIfFalsy(Number(row.args[2]));
    const key = `${row.args[0]}|${id}`;
    let group = groups.get(key);
    if (!group) {
      group = { target: String(row.args[0]), id, pieces: [] };
    }
    group.pieces.push({
      part,
      landing,
      threads,
      pid: row.pid,
      host: row.host,
      stockMark: Number(row.args[4]) === 1,
    });
    groups.set(key, group);
    maxId = Math.max(maxId, id);
  }
  ctx.nextId = Math.max(ctx.nextId, maxId + 1);
  const coreTable = emptyTableIfFalsy(cores);
  let adopted = 0;
  for (const group of groups.values()) {
    let target = ctx.targets.get(group.target);
    if (!target) {
      target = newTarget(group.target, now);
    }
    ctx.targets.set(group.target, target);
    if (hasEntryId(target.inflight, group.id)) {
      continue;
    }
    const pieces = group.pieces;
    const landings = pieces.map((piece) => piece.landing);
    let last = pieces[0];
    for (let i = 1; i < pieces.length; i++) {
      if (pieces[i].landing >= last.landing) {
        last = pieces[i];
      }
    }
    const hackThreads = threadsOfPart(pieces, "h");
    const growThreads = threadsOfPart(pieces, "g");
    let weakenDrop = 0;
    const growLandings = [];
    for (const piece of pieces) {
      if (piece.part === "w") {
        weakenDrop = weakenDrop + piece.threads * weakenPerThread(coreTable[piece.host], weakenRate);
      }
      if (piece.part === "g") {
        growLandings.push(piece.landing);
      }
    }
    const isBatch = hackThreads > 0;
    adoptPushEvidence(target, pieces, now);
    let ramGb = 0;
    for (const piece of pieces) {
      ramGb = ramGb + pieceGb(piece);
    }
    let kind = "prep";
    let securityDrop = 0;
    let moneyTo = 0;
    if (isBatch) {
      kind = "batch";
    } else {
      securityDrop = weakenDrop - growFortify(growThreads);
      if (growThreads > 0) {
        moneyTo = 1e300;
      }
    }
    const entry = {
      id: group.id,
      kind,
      anchor: Math.min(...landings),
      end: Math.max(...landings),
      pid: last.pid,
      procs: pieces.length,
      ramGb,
      h: hackThreads,
      g: growThreads,
      hackFraction: 0,
      pieces: pieces.map(pieceRow),
      securityDrop,
      moneyTo,
    };
    if (isBatch && growLandings.length) {
      entry.growAt = Math.min(...growLandings);
    }
    target.inflight.push(entry);
    adopted += 1;
    if (isBatch) {
      const weakenSlots = new Set();
      for (const piece of pieces) {
        if (piece.part === "w") {
          weakenSlots.add(Math.round(piece.landing / 10));
        }
      }
      target.lastAnchor = Math.max(target.lastAnchor, Math.min(...landings));
      let windowGaps = 3;
      if (weakenSlots.size >= 2) {
        windowGaps = 4;
      }
      target.lastWindow = Math.max(target.lastWindow, windowGaps * gap);
      if (!target.lastPlan) {
        target.lastPlan = { h: hackThreads, g: growThreads, hackFraction: 0 };
      }
      if (target.mode === "idle" || target.mode === "prep") {
        target.mode = "batch";
      }
    } else if (target.mode === "idle") {
      target.mode = "prep";
    }
  }
  return { adopted, spare };
}

/** The pool's free share. Spare-held GB (the lends) counts as free: it comes back the instant batches or preps ask. */
function freeShare(ctx, pool) {
  let held = 0;
  for (const worker of ctx.spare.pids) {
    held = held + worker.ramGigabytes;
  }
  const capacity = pool.capacityGb + held;
  if (capacity > 0) {
    return (Math.min(pool.freeGb, pool.capacityGb) + held) / capacity;
  }
  return 0;
}

/** What binds the pool: "gb", "procs", "execs", "targets" or null (room to spare). */
export function poolBinding(ctx, pool, opts, alloc) {
  if (pool.capacityGb > 0 && freeShare(ctx, pool) <= SHORT_GB_FREE_SHARE) {
    return "gb";
  }
  if (ctx.procBudget > 0 && ctx.procsInFlight >= SHORT_PROC_SHARE * ctx.procBudget) {
    return "procs";
  }
  if (ctx.execsThisTick >= opts.maxExecs) {
    return "execs";
  }
  if (alloc.chosen >= alloc.maxTargets && alloc.readyUnserved > 0) {
    return "targets";
  }
  return null;
}

/** A batch could go out this tick: prepped with nothing landing, or already batching. */
export function targetReady(target, batchesNow, wavesNow, prepped) {
  if (target.mode === "drain") {
    return false;
  }
  if (batchesNow > 0) {
    return true;
  }
  if (wavesNow === 0) {
    return prepped;
  }
  return false;
}

/** Prep for an unranked target only on idle RAM (freeShare: lent RAM is idle RAM) and process headroom. */
export function aheadAllowed(ctx, pool, opts, now) {
  if (!(now - zeroIfFalsy(ctx.starvedAt) > STARVED_HOLD_MS)) {
    return false;
  }
  if (!(freeShare(ctx, pool) > AHEAD_FREE_SHARE)) {
    return false;
  }
  if (!(ctx.procsInFlight + 3 <= 0.8 * ctx.procBudget)) {
    return false;
  }
  return ctx.execsThisTick + 3 <= opts.maxExecs;
}

/** Most one prep wave may take: the lead the whole pool, others what is left under the cap. */
export function prepLimitGb(ctx, candidate, pool) {
  if (candidate.prepRole === "lead") {
    return Infinity;
  }
  const prep = ctx.prep;
  if (prep && prep.capOn) {
    return Math.max(0, prep.capGb - prep.heldGb);
  }
  return pool.freeGb / 2;
}

/**
 * A denied prep's reason as key=value words for its decision line. With `tickPrice` the cost was priced at
 * the median GB price (lobe/hgw.js prepPrice), and the line shows both.
 */
export function prepDeniedReason(refusal, roles, horizonMs, tickPrice) {
  let reason = "cost";
  if (refusal.reason) {
    reason = refusal.reason;
  }
  const words = { reason };
  if (refusal.reason === "level") {
    words.levelsPerMin = Number(zeroIfFalsy(roles.levelsPerMinute)).toFixed(1);
  } else if (refusal.reason === "window") {
    words.horizonS = Math.round(horizonMs / 1000);
  } else {
    words.gain = Math.round(zeroIfFalsy(refusal.gain));
    words.cost = Math.round(zeroIfFalsy(refusal.cost));
    if (tickPrice === undefined) {
      words.pricePerGbS = Number(zeroIfFalsy(roles.price)).toFixed(3);
    } else {
      words.medianPricePerGbS = Number(zeroIfFalsy(roles.price)).toFixed(3);
      words.tickPricePerGbS = Number(zeroIfFalsy(tickPrice)).toFixed(3);
    }
  }
  return words;
}

/** How long a strike sent now flies before its hack lands. */
export function choiceLookahead(opts) {
  return 2 * opts.interval + 4 * opts.gap;
}

export const INCOME_WINDOW_MS = 300e3; // the one window of the income figure (brain/rules.js incomeOf)
// GAME utils/MoneySourceTracker.ts: the earners past hacking that only gain (sleeves, corporation and stock also lose).
const EARNERS = ["infiltration", "darknet", "hacknet", "gang", "crime", "work", "codingcontract", "bladeburner"];

/** Mark the game's money tracker (getMoneySources, 1 GB): v the hack money the strikes really paid (misses, drained prey
 *  and killed batches included), o what the other earners paid, i infiltration's part of o. Keeps one mark a window old.
 *  A life that starts within a window of the install (installAt, the order's) starts at the install, where the tracker read 0. An unread tracker leaves no mark.
 *  -> the split since the install, moved sources only, whole dollars: the report's sources (brain/sequence.js tick line), or null. */
export function noteHackMark(ns, marks, now, installAt) {
  let sources = null;
  try {
    sources = ns.getMoneySources().sinceInstall;
  } catch {
    // unread
  }
  if (!marks.length && now - installAt < INCOME_WINDOW_MS) {
    marks.push({
      at: installAt,
      hackedMoney: 0,
      otherMoney: 0,
      infiltrationMoney: 0,
      install: true,
    });
  }
  if (sources && Number.isFinite(sources.hacking)) {
    let otherMoney = 0;
    for (const earner of EARNERS) {
      otherMoney = otherMoney + zeroIfFalsy(Number(sources[earner]));
    }
    marks.push({
      at: now,
      hackedMoney: sources.hacking,
      otherMoney: otherMoney,
      infiltrationMoney: zeroIfFalsy(Number(sources.infiltration)),
    });
  }
  while (marks.length > 1 && now - marks[1].at >= INCOME_WINDOW_MS) {
    marks.shift();
  }
  if (!sources) {
    return null;
  }
  const moved = [];
  for (const [source, money] of Object.entries(sources)) {
    if (Number(money)) {
      moved.push([source, Math.round(money)]);
    }
  }
  return Object.fromEntries(moved);
}

/** Money landed per s (hackedMoney the hack money, otherMoney the other earners, infiltrationMoney infiltration) from the oldest mark held to the newest;
 *  null until this lobe life holds a window of marks, or the install's mark. */
export function landedPerSecond(marks, field = "hackedMoney") {
  if (!(marks.length > 1)) {
    return null;
  }
  const first = marks[0];
  const last = marks[marks.length - 1];
  if (first.install || last.at - first.at >= INCOME_WINDOW_MS) {
    return (last[field] - first[field]) / ((last.at - first.at) / 1000);
  }
  return null;
}
