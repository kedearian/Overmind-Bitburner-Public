// lobe/hgw.js: the HGW lobe. Turns the brain's RAM pool into money, exp, share and charge.
// Orders in, a report out, and one tick: candidates -> allocate (shadow) ->
// service -> lends -> report. It owns
// targets, prep, batches, landing times, the process budget and lag; never the lend split,
// the pool, holds or install timing (brain). Restart = adoptRunning from ns.ps args.
// RAM 5.50 GB: exec, kill, ps, seven server getters, level, weakenTime, max/used RAM, money sources.
// Gotchas: never name a local or key share/hack/grow/weaken/stock/probe (billed). Push
// sides arrive as "grow"/"hack" and are flagged "L"/"S" on the leg that pushes that way.

import { startLobe, RESTART_REASONS } from "/lobe/kit.js";
import { DEFAULTS } from "/lobe/hgw-cfg.js";
import { levelDriftMargin, weakenPerThread } from "/plan/hgw/formulas.js";
import { allocateShadow, capShapes } from "/plan/hgw/alloc.js";
import { heldGb } from "/plan/hgw/batch.js";
import { planPrep, planPrepRoles, slotCap, noteLevelMark, levelRates } from "/plan/hgw/prep.js";
import { batchSpacing } from "/plan/hgw/batch.js";
import { expPlan, EXP_USES, expHeldGb, trimLoops, fillLoop } from "/lobe/hgw/hackloop.js";
import { WORKER_GB_BY_USE, LANDING_GRACE_MS, pushWavesOut, ourGbByHost, buildPool, targetFacts, weakenAtMin, nodeMultipliers, makeEngine, cachedChoice, cachedFrontier, planFromPick, newTarget, pruneInflight, adoptRunning, noteHackMark, landedPerSecond, poolBinding, targetReady, aheadAllowed, prepDeniedReason, launchCap, idleBatchGb } from "/lobe/hgw/state.js";
import { serviceTarget, replaceSlowPreps, harvestBeforeInstall, committedEffects, driftFlightMs, reviveBrain, batchReachGb, idleLend } from "/lobe/hgw/dispatch.js";
import { readGenerations, announceSpare, spareHeldGb, stopSpare, clearHome, trimSpare, fillSpare, fillCharge, chargeTopHost, poolForLends, lendWants, sendWave, waveDone, pushWave, landingCycleSeconds, holdLoop } from "/lobe/hgw/spare.js";
import { valueOrIfFalsy, valueOrIfMissing } from "/core/helpers.js";

const FAST_HORIZON_MS = 600000;
const VERIFY_MS = 2000;
const EARLY_DEATH_LIMIT = 3;
const PAUSE_MS = 30000;
const LAG_WINDOW = 10;
const BUDGET_FLOOR = 16;
const TROUBLE_EVIDENCE_PROCS = 256;
const START_GRACE_MS = 300000;
const LAG_PERSIST_MS = 10000;
const SHRINK_EVERY_MS = 5000;
const GROW_AFTER_MS = 30000;
const TROUBLE_HOLD_MS = 900000;
const TROUBLE_MARGIN = 0.8;
const DESYNC_WINDOW_MS = 120000;
const PUSH_SIDE = {
  grow: "L",
  hack: "S",
  L: "L",
  S: "S",
};

/** The lobe's memory, fresh at start (nothing survives a restart but the workers). */
export function newHgwContext(cfg, now, kit) {
  function decide(topic, choice, because) {
    if (kit) {
      return kit.decide(topic, choice, because);
    }
    return null;
  }
  // note: record only
  function note(key, choice, because) {
    if (kit) {
      kit.note(key, choice, because);
    }
  }
  return {
    startedAt: now,
    now,
    facts: new Map(),
    targets: new Map(),
    plans: new Map(),
    frontiers: new Map(),
    push: new Map(),
    nextId: 1,
    procBudget: Math.max(BUDGET_FLOOR, cfg.processBudgetStart),
    procsInFlight: 0,
    execsThisTick: 0,
    execsAvg: 0,
    troubleLevel: 0,
    troubleAt: 0,
    awaitDrain: false,
    gapMs: cfg.batchGapMs,
    gapTroubleAt: 0,
    lastShrinkAt: 0,
    lastGrowAt: now,
    lagSamples: [],
    lagLoads: [],
    prepPrices: [],
    lagSteady: 0,
    lagHighSince: 0,
    shrinks: 0,
    holds: 0,
    lastCut: null,
    desyncTimes: [],
    lastDesyncAt: 0,
    batchesInFlight: 0,
    capTotal: 0,
    prep: null,
    starvedAt: 0,
    paused: false,
    harvestByAt: 0,
    pausedUntil: 0,
    earlyDeaths: 0,
    earlyDeathsSince: 0,
    verifiedAt: 0,
    adopted: new Set(),
    levelMarks: [],
    levelRate: 0,
    hackMarks: [],
    installAt: null,
    formulasFailedAt: 0,
    hackPays: true,
    spare: {
      pids: [],
      generations: null,
      wave: null,
      chargeKey: "",
      plan: null,
      fillGb: 0,
      brainGb: 0,
    },
    linger: [],
    decide,
    note,
  };
}

/** Planner options from the merged cfg (tactics only; strategy is the brain's). */
export function plannerOptions(cfg, ctx, pool) {
  const cushion = Math.min(0.2, Math.max(0, cfg.growCushion));
  return {
    gap: ctx.gapMs,
    fractionMax: cfg.hackFractionMax,
    pushFractionMax: cfg.pushFractionMax,
    cushion,
    margin: 0,
    desyncTicks: cfg.desyncTicks,
    securitySlack: cfg.preppedSecuritySlack,
    moneyFloor: cfg.preppedMoneyFraction,
    cost: { hk: WORKER_GB_BY_USE.hk, gr: WORKER_GB_BY_USE.gr, wk: WORKER_GB_BY_USE.wk },
    cores: pool.planCores,
    legs: cfg.legs,
    interval: cfg.intervalMs,
    maxExecs: cfg.maxExecsPerTick,
    harvestMarginMs: cfg.harvestMarginMs,
  };
}

/** ns.ps over hosts -> rows with host; adopt only hosts not seen before. */
function psRows(ns, hosts) {
  const rows = [];
  for (const hostName of hosts) {
    let list = [];
    try {
      list = ns.ps(hostName);
    } catch {
      list = [];
    }
    for (const proc of list) {
      rows.push({ ...proc, host: hostName });
    }
  }
  return rows;
}

/** Batches in flight on one target. */
function batchCount(targetState) {
  return targetState.inflight.filter((wave) => wave.kind === "batch").length;
}

/** The planners' model of one target. */
function targetModel(ctx, want, host, facts, security, weakenNow, level, nodeMults) {
  const mults = valueOrIfFalsy(want.mults, {});
  let pushWorth = null;
  if (ctx.pushWorth) {
    pushWorth = valueOrIfFalsy(ctx.pushWorth.get(host), null);
  }
  return {
    host,
    required: facts.required,
    minSecurity: facts.minSecurity,
    moneyMax: facts.moneyMax,
    growth: facts.growth,
    weakenTime: weakenAtMin(
      weakenNow,
      security,
      facts.minSecurity,
      facts.required,
    ),
    level,
    mults: {
      money: valueOrIfMissing(mults.hackingMoney, 1),
      growth: valueOrIfMissing(mults.hackingGrow, 1),
      chance: valueOrIfMissing(mults.hackingChance, 1),
    },
    intelligence: valueOrIfFalsy(Number(want.intelligence), 0),
    node: nodeMults,
    stock: pushWorth,
    push: ctx.push.has(host),
  };
}

/** The exp planners' facts about one host. */
function expFacts(host, facts, security, money, weakenNow, model) {
  return {
    host,
    hackingNeeded: facts.required,
    securityBase: facts.baseSecurity,
    securityNow: security,
    securityFloor: facts.minSecurity,
    money,
    moneyMax: facts.moneyMax,
    weakenMs: weakenNow,
    rateMs: model.weakenTime,
  };
}

/** Every hackable target as a candidate: model, engine, choice, readiness, lead score. */
export function listCandidates(ns, ctx, want, pool, opts, level, now) {
  const result = [];
  const nodeMults = nodeMultipliers(want.nodeMults);
  ctx.hackPays = nodeMults.hackMoney * nodeMults.hackMoneyGain > 0;
  let names;
  if (Array.isArray(want.targets) && want.targets.length) {
    names = want.targets;
  }
  else {
    names = pool.hosts.map((host) => host.name);
  }
  for (const host of new Set(names)) {
    if (host === "home") {
      continue;
    }
    const facts = targetFacts(ns, ctx, host);
    if (!facts) {
      continue;
    }
    let security;
    let money;
    let weakenNow;
    try {
      security = ns.getServerSecurityLevel(host);
      money = ns.getServerMoneyAvailable(host);
      weakenNow = ns.getWeakenTime(host);
    } catch {
      continue;
    }
    if (!(weakenNow > 0)) {
      continue;
    }
    const model = targetModel(
      ctx,
      want,
      host,
      facts,
      security,
      weakenNow,
      level,
      nodeMults,
    );
    const base = expFacts(
      host,
      facts,
      security,
      money,
      weakenNow,
      model,
    );
    if (facts.required > level) {
      result.push({ exp: base, targetState: null });
      continue;
    }
    let formulas = null;
    if (want.formulas) {
      formulas = ns.formulas;
    }
    const engine = makeEngine(
      formulas,
      ctx,
      model,
      now,
    );
    let targetState = ctx.targets.get(host);
    if (!targetState) {
      targetState = newTarget(host, now);
    }
    ctx.targets.set(host, targetState);
    const choice = cachedChoice(
      ctx,
      targetState,
      model,
      engine,
      pool,
      opts,
      now,
    );
    const batchesNow = batchCount(targetState);
    const wavesNow = targetState.inflight.length - batchesNow;
    const prepped = security <= facts.minSecurity + opts.securitySlack && money >= facts.moneyMax * opts.moneyFloor;
    const ready = targetReady(
      targetState,
      batchesNow,
      wavesNow,
      prepped,
    );
    let prepLeft;
    if (ready) {
      prepLeft = 0;
    }
    else if (wavesNow > 0) {
      prepLeft = Math.max(0, Math.max(...targetState.inflight.map((wave) => wave.end)) - now);
    }
    else {
      prepLeft = weakenNow + 2 * opts.gap;
    }
    for (const wave of targetState.inflight) {
      if (wave.kind === "batch" && wave.anchor <= now) {
        targetState.lastHackAt = Math.max(valueOrIfFalsy(targetState.lastHackAt, 0), wave.anchor);
      }
    }
    let xpThreads = 0;
    for (const worker of ctx.spare.pids) {
      if (worker.use === "xp" && worker.target === host) {
        xpThreads += worker.threads;
      }
    }
    let potential = 0;
    let realPotential = 0;
    if (choice) {
      potential = choice.income;
      realPotential = choice.realIncome;
    }
    const earning = targetState.lastHackAt > 0 && now - targetState.lastHackAt < 2 * model.weakenTime + 5000;
    result.push({
      targetState: targetState,
      model,
      engine,
      state: { security, money },
      weakenNow,
      choice,
      ready,
      producing: batchesNow > 0,
      exp: { ...base, busy: targetState.inflight.length > 0 },
      earning,
      warmup: prepLeft + model.weakenTime,
      potential,
      realPotential,
      expDrop: xpThreads * weakenPerThread(1, nodeMults.weakenRate),
      plan: null,
      cap: 0,
      bite: false,
      prepRole: "",
      lead: false,
    });
  }
  return result;
}

/** The prep-roles entry of a target not yet ready. */
function prepCandidate(ctx, cand, pool, opts, now, lead, keeper) {
  const prep = planPrep(
    cand.model,
    cand.engine,
    cand.state,
    committedEffects(cand.targetState, cand.expDrop),
    opts,
  );
  let prepProcs = 0;
  if (prep.w1 > 0) {
    prepProcs += 1;
  }
  if (prep.g > 0) {
    prepProcs += 2;
  }
  let heldPrepGb = 0;
  for (const wave of cand.targetState.inflight) {
    if (wave.kind !== "batch") {
      heldPrepGb += valueOrIfFalsy(Number(wave.ramGb), 0);
    }
  }
  return {
    key: cand.targetState.host,
    ready: false,
    shapes: cachedFrontier(
      ctx,
      cand,
      pool,
      opts,
      opts.margin,
      now,
    ).shapes,
    warmupMs: cand.warmup,
    prepGb: (prep.w1 + prep.w2) * WORKER_GB_BY_USE.wk + prep.g * WORKER_GB_BY_USE.gr,
    prepProcs,
    landMs: cand.weakenNow + 3 * opts.gap,
    heldPrepGb,
    lead: cand === lead,
    priority: cand === keeper || ctx.push.has(cand.targetState.host),
  };
}

/** The candidate that opens first while nothing produces: the most income soon, then the shortest warmup. */
function pickLead(live) {
  function leadScore(cand) {
    return cand.realPotential * Math.max(0, FAST_HORIZON_MS - cand.warmup);
  }
  const paying = live.filter((cand) => cand.realPotential > 0);
  paying.sort((first, second) => {
    const byScore = leadScore(second) - leadScore(first);
    if (byScore) {
      return byScore;
    }
    return first.warmup - second.warmup;
  });
  return valueOrIfFalsy(paying[0], null);
}

/** Set each prep candidate's role and gain from the prep roles, and log the call. */
function applyPrepRoles(ctx, prepList, roles, entries, got, horizonMs) {
  for (const cand of prepList) {
    const roleInfo = roles.roles.get(cand.targetState.host);
    // the biggest edge over the ready set preps first (tick); lead and priority roles before any
    if (roleInfo) {
      cand.prepRole = roleInfo.role;
    }
    else {
      cand.prepRole = "priced";
    }
    if (!roleInfo) {
      cand.prepGain = 0;
    }
    else if (roleInfo.role === "lead" || roleInfo.role === "priority") {
      cand.prepGain = Infinity;
    }
    else {
      cand.prepGain = valueOrIfFalsy(Number(roleInfo.gain), 0) - valueOrIfFalsy(Number(roleInfo.cost), 0);
    }
    if (cand.prepRole === "lead" || cand.prepRole === "priority") {
      cand.plan = cand.choice;
      cand.cap = 0;
    } else if (cand.prepRole === "denied") {
      let tickPrice;
      if (entries.length) {
        tickPrice = got.gbShadowPrice;
      }
      ctx.decide(`prep:${cand.targetState.host}`, `deny-prep-${cand.targetState.host}`, prepDeniedReason(
        roleInfo,
        roles,
        horizonMs,
        tickPrice,
      ));
    } else {
      ctx.decide(`prep:${cand.targetState.host}`, `prep-${cand.targetState.host}`, { role: cand.prepRole, horizonS: Math.round(horizonMs / 1000) });
    }
  }
}

/** Shadow allocation over ready targets, then prep roles; marks c.plan / c.cap / c.prepRole. */
export function allocate(ctx, cands, pool, opts, cfg, horizonMs, now) {
  const live = cands.filter((cand) => cand.targetState && cand.potential > 0);
  const maxTargets = Math.min(Math.max(1, Math.floor(pool.capacityGb / Math.max(1, cfg.gbPerTarget))), Math.max(1, cfg.maxTargets));
  let lead = null;
  if (!live.some((cand) => cand.producing)) {
    lead = pickLead(live);
    if (lead) {
      lead.lead = true;
    }
  }
  const earners = live.filter((cand) => cand.earning && cand.realPotential > 0);
  earners.sort((first, second) => second.realPotential - first.realPotential);
  const keeper = valueOrIfFalsy(earners[0], null);
  // these keep their seats whatever they pay
  function seated(cand) {
    if (cand === lead || cand === keeper || ctx.push.has(cand.targetState.host)) {
      return 1;
    }
    return 0;
  }
  // a small pool opens GB/64 prey: the richest, never the first the crawl met
  live.sort((first, second) => {
    const bySeat = seated(second) - seated(first);
    if (bySeat) {
      return bySeat;
    }
    const byReal = second.realPotential - first.realPotential;
    if (byReal) {
      return byReal;
    }
    return second.potential - first.potential;
  });
  const ready = live.filter((cand) => cand.ready).slice(0, maxTargets);
  const prepList = live.filter((cand) => !cand.ready).slice(0, maxTargets);
  const entries = ready.map((cand) => {
    const drift = levelDriftMargin(cand.model.required, cand.model.level, cand.model.level + ctx.levelRate * driftFlightMs(cand, opts));
    cand.planOptions = { ...opts, margin: Math.max(opts.margin, drift) };
    const frontier = cachedFrontier(
      ctx,
      cand,
      pool,
      cand.planOptions,
      opts.margin,
      now,
    );
    const rateCap = launchCap(
      cand.targetState,
      cand.model.weakenTime,
      batchCount(cand.targetState),
      now,
    );
    return { key: cand.targetState.host, keep: cand === keeper, shapes: capShapes(frontier.shapes, rateCap) };
  });
  let got;
  if (entries.length) {
    got = allocateShadow(entries, { ramGigabytes: pool.capacityGb, procs: ctx.procBudget });
  }
  else {
    got = { gbShadowPrice: 0, processShadowPrice: 0, picks: new Map() };
  }
  let wantGb = 0;
  for (const cand of ready) {
    const pick = got.picks.get(cand.targetState.host);
    if (!pick || !(pick.income > 0)) {
      continue;
    }
    cand.plan = planFromPick(pick, ctx.frontiers.get(cand.targetState.host).fractionMax);
    const slots = slotCap(cand.model.weakenTime, batchSpacing(cand.plan.legs, opts.gap));
    cand.cap = Math.min(slots, Math.max(1, Math.ceil((cand.plan.rate * cand.model.weakenTime) / 1000)));
    wantGb += heldGb(cand.plan, cand.plan.rate);
  }
  const readyEntries = ready.filter((cand) => cand.plan).map((cand) => {
    const plan = { income: cand.plan.income, ramGigabytes: heldGb(cand.plan, cand.plan.rate) };
    return { key: cand.targetState.host, ready: true, plan };
  });
  const prepEntries = prepList.map((cand) => prepCandidate(
    ctx,
    cand,
    pool,
    opts,
    now,
    lead,
    keeper,
  ));
  const roles = planPrepRoles({
    candidates: [...readyEntries, ...prepEntries],
    capacityGb: pool.capacityGb,
    procs: ctx.procBudget,
    shadow: true,
    gbShadowPrice: prepPrice(ctx, got.gbShadowPrice, entries.length > 0),
    processShadowPrice: got.processShadowPrice,
    horizonMs,
    shareMax: cfg.prepShareMax,
    anyProducing: live.some((cand) => cand.producing),
    level: opts.level,
    levelsPerMinute: ctx.levelRate * 60000,
    idleGb: idleBatchGb(pool, wantGb),
  });
  applyPrepRoles(
    ctx,
    prepList,
    roles,
    entries,
    got,
    horizonMs,
  );
  ctx.prep = {
    capOn: roles.capOn,
    capGb: roles.capGb,
    heldGb: roles.heldGb,
    lead: roles.lead,
    price: roles.price,
  };
  const chosen = ready.filter((cand) => cand.plan).length;
  if (chosen === 0 && prepList.length === 0 && live.length) {
    live.sort((first, second) => second.realPotential - first.realPotential);
    for (const cand of live.slice(0, maxTargets)) {
      cand.bite = true;
    }
  }
  return {
    gbShadowPrice: got.gbShadowPrice,
    price: Math.max(got.gbShadowPrice, roles.demand.price),
    wantGb,
    idleGb: Math.max(0, roles.idleGb - roles.demand.ramGigabytes),
    chosen,
    maxTargets,
    prepList,
    readyUnserved: live.filter((cand) => cand.ready && !cand.plan).length,
  };
}

/** The exp worker use that runs a loop plan's verb, or null for a wave plan. */
function loopUseOf(plan) {
  if (plan && plan.verb === "weaken") {
    return "xp";
  }
  if (plan && plan.verb === "growLoop") {
    return "xg";
  }
  if (plan && plan.verb === "hackLoop") {
    return "xh";
  }
  return null;
}

/** GB the push waves still in flight hold; a landed one frees its slot. */
function pushWavesOutGb(ctx, now) {
  let outGb = 0;
  const slots = Object.keys(ctx.spare).filter((key) => key.startsWith("pw:"));
  for (const slot of slots) {
    if (!waveDone(
      ctx,
      now,
      LANDING_GRACE_MS,
      slot,
    )) {
      outGb += ctx.spare[slot].ramGigabytes;
    }
  }
  return outGb;
}

/** The exp planner's ask: the hosts, the player's mults and the lend pool's blocks. */
function expAsk(ctx, want, pool, lendPool, cands, exp, cfg, level) {
  // a prey the batch side serves this tick is busy with nothing in flight too
  const hosts = cands.map((cand) => {
    if (cand.targetState && cand.targetState.mode !== "idle") {
      return { ...cand.exp, busy: true };
    }
    return cand.exp;
  });
  // the wave's dead time (grace + a tick) and its largest piece are priced too (plan/hgw/exp.js)
  let pieceGb = 0;
  for (const host of pool.hosts) {
    pieceGb = Math.max(pieceGb, host.cap);
  }
  // each host's hack loop block: free, or the exp loops' own
  const blocks = lendPool.hosts.map((host) => {
    let loopsGb = 0;
    for (const worker of ctx.spare.pids) {
      if (EXP_USES.includes(worker.use) && worker.host === host.name) {
        loopsGb += worker.ramGigabytes;
      }
    }
    return host.free + loopsGb;
  });
  blocks.sort((first, second) => second - first);
  return {
    level,
    hosts,
    mults: want.mults,
    nodeMults: want.nodeMults,
    verb: exp.verb,
    target: exp.target,
    intelligence: want.intelligence,
    lastExpPlan: ctx.spare.lastExp,
    push: ctx.push,
    waveGapMs: LANDING_GRACE_MS + cfg.intervalMs,
    pieceGb,
    blocks,
  };
}

/** Send one hack or grow exp wave when the last one landed and it lands before any harvest. */
function sendExpWave(ns, ctx, lendPool, cands, plan, restGive, opts, now) {
  const targetCand = cands.find((cand) => cand.exp.host === plan.target);
  let weakenNow = 0;
  if (targetCand) {
    weakenNow = targetCand.exp.weakenMs;
  }
  let landPart = 0.25;
  if (plan.verb === "grow") {
    landPart = 0.8;
  }
  const lands = now + weakenNow * landPart;
  if (weakenNow > 0 && !ctx.paused && !(ctx.harvestByAt > 0 && lands > ctx.harvestByAt)) {
    sendWave(
      ns,
      ctx,
      lendPool,
      plan,
      restGive,
      weakenNow,
      opts,
      now,
    );
  }
}

/** The lends after the batches: charge, share, then exp (xp loops or hack/grow waves). `idle` (dispatch.js idleLend): the idle
 *  GB lent; its fillGb, the part a filling pipeline asks back (a kill frees a loop at once, a wave holds its GB until it
 *  lands, so no wave takes it: it runs weaken loops); fell: a lend fell, so this tick the workers over their lend go with no resize band. */
export function spendLends(ns, ctx, want, pool, cands, { idleGb, fillGb, fell }, cfg, opts, level, now) {
  const lend = valueOrIfFalsy(want.lend, {});
  let band = cfg.spareResizeHigh;
  if (fell) {
    band = 1;
  }
  const split = pool.split;
  const charged = fillCharge(
    ns,
    ctx,
    pool,
    lend.charge,
    split.chargeGb,
    opts,
    now,
  );
  if (charged > 0) {
    const chargeThreads = ctx.spare.pids.filter((worker) => worker.use === "ch").map((worker) => worker.threads).join("/");
    ctx.decide("charge", `charge-${chargeThreads}`, { ramGigabytes: Math.round(spareHeldGb(ctx, "ch")), placed: charged });
  }
  const wants = lendWants(
    split,
    want.idleTo,
    idleGb,
    spareHeldGb(ctx, "ch"),
    fillGb,
  );
  const { expWant, shareWant, pushGb, fillWant, pickGb, pickVerb } = wants;
  const lendPool = poolForLends(
    ctx,
    pool,
    lend.charge,
    split.chargeGb,
  ); // the charge's first claim; trims keep the whole pool (held is not gone)
  trimSpare(
    ns,
    ctx,
    pool,
    "sh",
    shareWant,
    band,
  );
  fillSpare(
    ns,
    ctx,
    lendPool,
    "sh",
    shareWant,
    "",
    opts,
  );
  const exp = valueOrIfFalsy(lend.exp, {});
  // Rule: no exp farm on a pushed stock's host (the farm falls to the next, n00dles at worst)
  let avoid = null;
  if (pushGb > 0) {
    avoid = new Set(ctx.push.keys());
  }
  const ask = expAsk(
    ctx,
    want,
    pool,
    lendPool,
    cands,
    exp,
    cfg,
    level,
  );
  let picked = null;
  if (expWant > 0) {
    picked = expPlan({
      ...ask,
      verb: valueOrIfFalsy(pickVerb, exp.verb),
      ramGigabytes: pickGb,
      avoid,
    });
  }
  let lastExp = ctx.spare.lastExp;
  if (avoid && ctx.spare.lastExp && avoid.has(ctx.spare.lastExp.target)) {
    lastExp = null;
  }
  const { plan, since } = holdLoop(
    picked,
    lastExp,
    ctx.spare.switchSince,
    now,
  ); // spare.js: a loop swap waits 60 s
  ctx.spare.switchSince = since;
  ctx.spare.plan = plan;
  // the best exp per GB-s, also with nothing lent or a forced weaken: the brain prices a lend by it
  let farmPlan;
  if (plan && !pickVerb) {
    farmPlan = plan;
  }
  else {
    farmPlan = valueOrIfFalsy(expPlan({ ...ask, ramGigabytes: 0, avoid }), { perGbS: 0 });
  }
  ctx.spare.farmPerGbS = farmPlan.perGbS;
  // no plan this tick keeps the running pick (else weaken targets swap)
  if (plan) {
    ctx.spare.lastExp = plan;
    ctx.decide("exp", `${plan.verb}-${plan.target}`, { ...plan.why, ramGigabytes: Math.round(expWant) });
  }
  // xp.js or xpg.js on a full prey: the other gives its RAM back
  const loopUse = loopUseOf(plan);
  const looping = loopUse !== null;
  // the push slice stays free while no push wave is out: else an exp want topped up by unplaced charge takes every GB a landed wave frees
  let keep = 0;
  if (pushGb > 0) {
    keep = Math.max(0, pushGb - pushWavesOutGb(ctx, now));
  }
  let lendFreeGb = 0;
  for (const host of lendPool.hosts) {
    lendFreeGb += host.free;
  }
  const expGive = Math.min(expWant, Math.max(0, expHeldGb(ctx) + lendFreeGb - keep));
  // the fill's weaken loops (spare.js lendWants), in the pick's own when it is weaken
  let restGive;
  if (loopUse === "xp") {
    restGive = expGive;
  }
  else {
    restGive = Math.max(0, expGive - fillWant);
  }
  let trimBand = band;
  if (keep > 0) {
    trimBand = 1;
  }
  trimLoops(
    ns,
    ctx,
    pool,
    plan,
    loopUse,
    restGive,
    trimBand,
    expGive - restGive,
  );
  if (looping) {
    fillLoop(
      ns,
      ctx,
      lendPool,
      plan,
      loopUse,
      restGive,
      opts,
    );
  } else if (plan && plan.threads > 0 && !(avoid && avoid.has(plan.target)) && waveDone(ctx, now, LANDING_GRACE_MS)) {
    sendExpWave(
      ns,
      ctx,
      lendPool,
      cands,
      plan,
      restGive,
      opts,
      now,
    );
  }
  if (restGive < expGive) {
    const weakenPick = valueOrIfFalsy(expPlan({
      ...ask,
      verb: "weaken",
      ramGigabytes: expGive - restGive,
      avoid,
    }), {});
    fillSpare(
      ns,
      ctx,
      lendPool,
      "xp",
      expGive - restGive,
      weakenPick.target,
      opts,
    );
  }
  // a slot a push host beside the exp farm, one wave at a time each
  if (pushGb > 0) {
    pushWave(
      ns,
      ctx,
      want,
      lendPool,
      cands,
      pushGb,
      ask,
      opts,
      now,
      LANDING_GRACE_MS,
    );
  }
  // the fills above set the free GB of the lend pool, a copy
  let freeGb = 0;
  for (const host of pool.hosts) {
    freeGb += host.free;
  }
  pool.freeGb = freeGb;
}

/** Max and used RAM of a host, or null when the game cannot read it. */
function hostRamOf(ns, hostName) {
  try {
    return { max: ns.getServerMaxRam(hostName), used: ns.getServerUsedRam(hostName) };
  } catch {
    return null;
  }
}

/** Read the order's fields that hold for the whole tick into ctx. */
function readOrder(ctx, order, want, now) {
  ctx.now = now;
  ctx.execsThisTick = 0;
  ctx.shortGb = 0;
  ctx.paused = order.mode === "hold" || now < ctx.pausedUntil;
  if (order.mode === "harvest") {
    ctx.harvestByAt = valueOrIfFalsy(Number(want.harvestByAt), now);
  }
  else {
    ctx.harvestByAt = 0;
  }
  ctx.installAt = want.installAt; // the income window never reaches behind the install (state.js noteHackMark)
  const pushLegs = valueOrIfFalsy(want.push, []);
  ctx.push = new Map(pushLegs.filter((leg) => PUSH_SIDE[leg.side]).map((leg) => [String(leg.host), PUSH_SIDE[leg.side]]));
  ctx.pushWorth = new Map(pushLegs.filter((leg) => leg.worth).map((leg) => [String(leg.host), leg.worth]));
}

/** Serve every candidate with a target state: the batching ones first, then the rest by prep gain. */
function serveTargets(ns, ctx, served, pool, opts, alloc, now) {
  const rows = [];
  let ahead = 0;
  const batching = served.filter((cand) => cand.plan && cand.ready);
  const others = served.filter((cand) => !(cand.plan && cand.ready));
  others.sort((first, second) => valueOrIfFalsy(second.prepGain, 0) - valueOrIfFalsy(first.prepGain, 0));
  for (const cand of [...batching, ...others]) {
    let mode = "serve";
    if (!cand.plan && !cand.bite) {
      if (cand.targetState.inflight.length > 0 || cand.targetState.mode === "drain") {
        mode = "track";
      } else if (cand.potential > 0 && cand.prepRole && cand.prepRole !== "denied" && ahead < alloc.maxTargets && aheadAllowed(
        ctx,
        pool,
        opts,
        now,
      )) {
        mode = "ahead";
        ahead += 1;
      } else {
        cand.targetState.mode = "idle";
        continue;
      }
    }
    try {
      rows.push(serviceTarget(
        ns,
        ctx,
        cand,
        pool,
        opts,
        now,
        mode,
      ));
    } catch (err) {
      if (ctx.error) {
        ctx.error(`serve ${cand.targetState.host}`, err);
      }
    }
  }
  return rows;
}

/** One pass under a standing order. Returns the report state. */
export function tick(ns, ctx, order, cfg, now) {
  const want = valueOrIfFalsy(order.want, {});
  readOrder(
    ctx,
    order,
    want,
    now,
  );
  const level = ns.getHackingLevel();
  noteLevelMark(ctx.levelMarks, level, now);
  const hackingMult = valueOrIfMissing(valueOrIfFalsy(want.mults, {}).hacking, 1);
  const levelMult = valueOrIfMissing(valueOrIfFalsy(want.nodeMults, {}).HackingLevelMultiplier, 1);
  const rates = levelRates(ctx.levelMarks, now, hackingMult * levelMult);
  ctx.levelRate = rates.levelRate;
  const hostNames = valueOrIfFalsy(want.pool, []).map((grant) => String(grant.host));
  // the lobe's own host is adopted on the first order: its prep waves are priced at its cores and the node's weaken rate
  const firstHosts = [];
  if (ctx.adoptFirst) {
    firstHosts.push(ctx.adoptFirst);
  }
  const newHosts = [...new Set([...firstHosts, ...hostNames])].filter((hostName) => !ctx.adopted.has(hostName));
  ctx.adoptFirst = null;
  if (newHosts.length) {
    adoptHosts(
      ns,
      ctx,
      cfg,
      newHosts,
      now,
      want,
    );
  }
  verify(
    ns,
    ctx,
    hostNames,
    now,
  );
  const pool = buildPool(
    want.pool,
    want.cores,
    (hostName) => hostRamOf(ns, hostName),
    ourGbByHost(ctx),
    want.lend,
  );
  const chargeHost = chargeTopHost(ctx, pool, pool.split.chargeGb); // held for the charge's largest run: the batches place elsewhere
  if (chargeHost) {
    pool.forGrow = pool.forGrow.filter((host) => host !== chargeHost);
    pool.forHack = pool.forHack.filter((host) => host !== chargeHost);
  }
  let batchHeld = 0;
  for (const targetState of ctx.targets.values()) {
    for (const wave of targetState.inflight) {
      batchHeld += valueOrIfFalsy(Number(wave.ramGb), 0);
    }
  }
  pool.batchLeftGb = Math.max(0, pool.capacityGb - batchHeld);
  const opts = { ...plannerOptions(cfg, ctx, pool), level };
  const cands = listCandidates(
    ns,
    ctx,
    want,
    pool,
    opts,
    level,
    now,
  );
  const horizonMs = cfg.prepHorizonMin * 60000; // the prep payback horizon
  const alloc = allocate(
    ctx,
    cands,
    pool,
    opts,
    cfg,
    horizonMs,
    now,
  );
  replaceSlowPreps(
    ns,
    ctx,
    alloc.prepList,
    pool,
    opts,
    now,
  );
  const served = cands.filter((cand) => cand.targetState);
  const rows = serveTargets(
    ns,
    ctx,
    served,
    pool,
    opts,
    alloc,
    now,
  );
  harvestBeforeInstall(
    ns,
    ctx,
    served,
    pool,
    opts,
    now,
  );
  for (const [host, targetState] of ctx.targets) {
    if (!targetState.inflight.length && targetState.mode === "idle" && now - targetState.seenAt > 60000) {
      ctx.targets.delete(host);
      ctx.plans.delete(host);
      ctx.frontiers.delete(host);
    }
  }
  let batchesInFlight = 0;
  for (const targetRow of rows) {
    batchesInFlight += targetRow.batches;
  }
  ctx.batchesInFlight = batchesInFlight;
  let capTotal = 0;
  for (const cand of served) {
    capTotal += valueOrIfFalsy(cand.cap, 0);
  }
  ctx.capTotal = capTotal;
  const shortOf = poolBinding(
    ctx,
    pool,
    opts,
    alloc,
  );
  // Only a pool short of GB lends nothing: a tick out of execs or processes is not short of RAM.
  // idleNow: batch GB the plans and the prep waves that may go leave over for good (the report, a wave's most).
  const lends = order.mode === "run" && shortOf !== "gb";
  let idleNow = 0;
  if (lends) {
    idleNow = alloc.idleGb;
  }
  // The loops and share get the batch GB the batch side cannot place before a kill gives it back (dispatch.js batchReachGb).
  let lendGb = 0;
  if (lends) {
    lendGb = Math.max(0, pool.batchLeftGb - batchReachGb(
      ctx,
      pool,
      served,
      opts,
    ));
  }
  const idle = idleLend(
    ctx,
    pool,
    served,
    idleNow,
    lendGb,
  );
  // an install is coming (harvest): the spare loops never end on their own and held home past every
  // press, so the install drone finds no room; the install kills them anyway
  // harvest over (last call spent): home's workers land after the install and block the press (~80 s)
  if (ctx.harvestByAt > 0 && now >= ctx.harvestByAt) {
    if (!ctx.homeCleared) {
      ctx.homeCleared = true;
      clearHome(ns);
    }
  } else if (!(ctx.harvestByAt > 0)) {
    ctx.homeCleared = false;
  }
  if (ctx.harvestByAt > 0 && ctx.spare.pids.length) {
    stopSpare(
      ns,
      ctx,
      [...EXP_USES, "sh", "ch"],
      now,
    );
  }
  else if (!ctx.paused && !(ctx.harvestByAt > 0)) {
    spendLends(
      ns,
      ctx,
      want,
      pool,
      cands,
      idle,
      cfg,
      opts,
      level,
      now,
    );
  }
  ctx.execsAvg += 0.2 * (ctx.execsThisTick - ctx.execsAvg); // execs a tick, smoothed
  return buildReportState(
    ctx,
    order,
    pool,
    served,
    rows,
    alloc,
    shortOf,
    idleNow,
    level,
    rates,
    now,
  );
}

function adoptHosts(ns, ctx, cfg, hosts, now, want = {}) {
  for (const hostName of hosts) {
    ctx.adopted.add(hostName);
  }
  const known = new Set(ctx.spare.pids.map((worker) => worker.pid));
  const rows = psRows(ns, hosts).filter((proc) => !known.has(proc.pid));
  const got = adoptRunning(
    ctx,
    rows,
    cfg.batchGapMs,
    now,
    nodeMultipliers(want.nodeMults).weakenRate,
    want.cores,
  );
  if (got.adopted || got.spare) {
    ctx.decide("adopt", `adopt-${got.adopted}-${got.spare}`, { batches: got.adopted, spare: got.spare, hosts: hosts.length });
  }
}

/** Check every host our workers run on against ns.ps; drop the dead pids. Returns the live pid set. */
function checkAlive(ns, ctx, hosts, now) {
  // scan every host our pieces run on: one the grant dropped mid-flight (a hash server the lend gave back) still runs them, else they read dead and three of them pause the dispatch
  const hostsToCheck = new Set(hosts);
  for (const worker of ctx.spare.pids) {
    hostsToCheck.add(worker.host);
  }
  for (const targetState of ctx.targets.values()) {
    for (const wave of targetState.inflight) {
      for (const piece of valueOrIfFalsy(wave.pieces, [])) {
        hostsToCheck.add(piece[1]);
      }
    }
  }
  const alive = new Set(psRows(ns, [...hostsToCheck]).map((proc) => proc.pid));
  const aliveSpare = ctx.spare.pids.filter((worker) => alive.has(worker.pid));
  const aliveLinger = ctx.linger.filter((piece) => alive.has(piece[0]));
  ctx.spare.pids = aliveSpare;
  ctx.linger = aliveLinger;
  ctx.sources = valueOrIfFalsy(noteHackMark(
    ns,
    ctx.hackMarks,
    now,
    ctx.installAt,
  ), ctx.sources);
  return alive;
}

/** Prune landed work every tick; check pids against ns.ps every VERIFY_MS; pause on early deaths. */
function verify(ns, ctx, hosts, now) {
  let alive = null;
  if (now - ctx.verifiedAt >= VERIFY_MS) {
    ctx.verifiedAt = now;
    alive = checkAlive(
      ns,
      ctx,
      hosts,
      now,
    );
  }
  let died = 0;
  ctx.procsInFlight = 0;
  for (const targetState of ctx.targets.values()) {
    died += pruneInflight(
      targetState,
      now,
      alive,
      ctx.linger,
    );
    for (const wave of targetState.inflight) {
      ctx.procsInFlight += wave.procs;
    }
  }
  waveDone(ctx, now, LANDING_GRACE_MS);
  for (const key of Object.keys(ctx.spare)) {
    if (key.startsWith("pw:")) {
      waveDone(
        ctx,
        now,
        LANDING_GRACE_MS,
        key,
      );
    }
  }
  if (died > 0) {
    if (now - ctx.earlyDeathsSince > 30000) {
      ctx.earlyDeaths = 0;
      ctx.earlyDeathsSince = now;
    }
    ctx.earlyDeaths += died;
    if (ctx.earlyDeaths >= EARLY_DEATH_LIMIT && now >= ctx.pausedUntil) {
      ctx.pausedUntil = now + PAUSE_MS;
      ctx.decide("pause", "pause-dispatch", { earlyDeaths: ctx.earlyDeaths, pauseS: PAUSE_MS / 1000 });
      ctx.earlyDeaths = 0;
    }
  }
}

/** GB the push waves out now hold. */
function pushOutGb(spare) {
  let total = 0;
  for (const wave of pushWavesOut(spare)) {
    total += wave.ramGigabytes;
  }
  return total;
}

/** Threads our spare workers of one use run. */
function threadsOf(ctx, use) {
  let total = 0;
  for (const worker of ctx.spare.pids) {
    if (worker.use === use) {
      total += worker.threads;
    }
  }
  return total;
}

/** The report's exp lend: GB, threads, the pick and the wave out. */
function expLendReport(ctx, pool, expGb, now) {
  const wave = ctx.spare.wave;
  const plan = ctx.spare.plan;
  let expThreads = 0;
  let sentAt = null;
  let landsAt = null;
  let landed = null;
  if (wave) {
    expThreads = wave.threads;
    sentAt = wave.sentAt;
    landsAt = wave.landsAt;
    landed = now >= wave.landsAt;
  }
  for (const worker of ctx.spare.pids) {
    if (EXP_USES.includes(worker.use)) {
      expThreads += worker.threads;
    }
  }
  let verb = null;
  let target = null;
  if (plan) {
    verb = plan.verb;
    target = plan.target;
  }
  return {
    ramGigabytes: expGb,
    threads: expThreads,
    verb,
    target,
    sentAt,
    landsAt,
    landed,
    cut: pool.split.cut,
    cycleS: landingCycleSeconds(ctx.spare),
  };
}

/** The report's push legs; live: a batch lands its flagged legs there, or a push wave went out on it in the last 2 min. */
function pushReport(ctx, now) {
  return [...ctx.push].map(([host, side]) => {
    let sideName = "hack";
    if (side === "L") {
      sideName = "grow";
    }
    const waves = valueOrIfFalsy(valueOrIfFalsy(ctx.spare.pushWaves, {})[host], 0); // this host's, since the lobe started
    // a wave still in flight is live too: a long weaken makes the gap between sends pass 2 min
    let live = false;
    if (valueOrIfFalsy(ctx.targets.get(host), {}).stockMark) {
      live = true;
    }
    if (ctx.spare[`pw:${host}`]) {
      live = true;
    }
    if (now - valueOrIfFalsy(valueOrIfFalsy(ctx.spare.pushAt, {})[host], 0) < 120000) {
      live = true;
    }
    return {
      host,
      side: sideName,
      waves,
      live,
    };
  });
}

/** The report body. shortOfGb is short of the whole grant: a lend the batches can ask back is no shortage. */
export function buildReportState(ctx, order, pool, served, rows, alloc, shortOf, idleGb, level, rates, now) {
  const wave = ctx.spare.wave;
  const plan = ctx.spare.plan;
  const xpGb = expHeldGb(ctx);
  let waveGb = 0;
  if (wave) {
    waveGb = wave.ramGigabytes;
  }
  const expGb = xpGb + waveGb + pushOutGb(ctx.spare); // the push waves earn exp too
  let used = 0;
  for (const host of pool.hosts) {
    used += host.cap - host.free;
  }
  // money that landed over the last 5 minutes: hack money (none on the node: a measured 0) and the other earners'
  let incomePerS = 0;
  if (ctx.hackPays) {
    incomePerS = landedPerSecond(ctx.hackMarks);
  }
  // the planned hack income of ready targets with a batch in flight; the push's worth is the book's income, never hack money (BN8)
  let planIncomePerS = 0;
  for (const cand of served) {
    if (cand.plan && cand.ready && cand.targetState.inflight.some((entry) => entry.kind === "batch")) {
      planIncomePerS += valueOrIfFalsy(Number(cand.plan.hackIncome), 0);
    }
  }
  let expPerS = 0;
  if (plan) {
    expPerS = plan.perGbS * expGb;
  }
  let pushSlice = 0;
  if (pool.split) {
    pushSlice = valueOrIfFalsy(Number(pool.split.pushGb), 0);
  }
  else {
    pushSlice = valueOrIfFalsy(Number(pool.split), 0);
  }
  const pushWavesGb = pushOutGb(ctx.spare);
  const lagSamples = valueOrIfFalsy(ctx.lagSamples, []);
  const slowestAt = lagSamples.indexOf(Math.max(...lagSamples));
  const lagLoad = valueOrIfFalsy(valueOrIfFalsy(ctx.lagLoads, [])[slowestAt], null); // [execs, procs] of the tick before the slowest sleep
  const targets = rows.slice();
  targets.sort((first, second) => second.planIncomePerS - first.planIncomePerS);
  return {
    formatVersion: 1,
    hackLevel: level,
    levelPerS: rates.levelRate * 1000,
    incomePerS,
    otherPerS: landedPerSecond(ctx.hackMarks, "otherMoney"),
    infilPerS: landedPerSecond(ctx.hackMarks, "infiltrationMoney"),
    sources: valueOrIfFalsy(ctx.sources, null),
    planIncomePerS,
    gbPricePerS: alloc.price,
    batchDemandGb: alloc.wantGb,
    expPerS,
    expPerGbS: valueOrIfFalsy(ctx.spare.farmPerGbS, 0),
    expTotalPerS: valueOrIfFalsy(rates.expPerSec, 0),
    poolGb: pool.wholeGb,
    usedGb: used,
    freeGb: pool.freeGb,
    shortOf,
    idleGb,
    lend: {
      exp: expLendReport(
        ctx,
        pool,
        expGb,
        now,
      ),
      ["share"]: { ramGigabytes: spareHeldGb(ctx, "sh"), threads: threadsOf(ctx, "sh") },
      charge: {
        ramGigabytes: spareHeldGb(ctx, "ch"),
        threads: threadsOf(ctx, "ch"),
        cells: ctx.spare.pids.filter((worker) => worker.use === "ch").length,
      },
      // ramGigabytes: the larger of the brain's slice and the waves out now (idle RAM runs them too)
      push: { ramGigabytes: Math.max(pushSlice, pushWavesGb), slice: pushSlice, out: pushWavesGb },
    },
    procs: ctx.procsInFlight,
    procBudget: ctx.procBudget,
    lagMaxMs: Math.round(Math.max(0, ...lagSamples)),
    lagLoad,
    hackLoopKills: valueOrIfFalsy(ctx.spare.hackLoopKills, 0), // hack loop processes killed and started since the lobe began
    hackLoopStarts: valueOrIfFalsy(ctx.spare.hackLoopStarts, 0),
    execsAvg: Math.round(valueOrIfFalsy(ctx.execsAvg, 0) * 10) / 10,
    targets: targets.slice(0, 20),
    push: pushReport(ctx, now),
  };
}

/** Kill every worker we know of (unless keep); returns how many. */
export function stopAll(ns, ctx, keep, now) {
  if (keep) {
    return 0;
  }
  let killed = stopSpare(
    ns,
    ctx,
    [...EXP_USES, "sh", "ch"],
    now,
  );
  // tail and linger: their RAM outlives the stop
  const groups = [];
  for (const targetState of ctx.targets.values()) {
    for (const wave of targetState.inflight) {
      groups.push(valueOrIfFalsy(wave.pieces, []));
    }
  }
  let wavePieces = [];
  if (ctx.spare.wave && ctx.spare.wave.pieces) {
    wavePieces = ctx.spare.wave.pieces;
  }
  groups.push(wavePieces);
  for (const wave of pushWavesOut(ctx.spare)) {
    groups.push(wave.pieces);
  }
  groups.push(valueOrIfFalsy(ctx.spare.tail, []));
  groups.push(valueOrIfFalsy(ctx.linger, []));
  const pieces = [];
  for (const group of groups) {
    if (Array.isArray(group)) {
      for (const piece of group) {
        pieces.push(piece);
      }
    } else {
      pieces.push(group);
    }
  }
  for (const piece of pieces) {
    try {
      if (ns.kill(piece[0])) {
        killed += 1;
      }
    } catch {
      /* gone */
    }
  }
  return killed;
}

/** One sleep overshoot: the median feeds steerBudget. */
export function noteLag(ctx, late) {
  ctx.lagSamples.push(late);
  ctx.lagLoads.push([ctx.execsThisTick, ctx.procsInFlight]);
  if (ctx.lagSamples.length > LAG_WINDOW) {
    ctx.lagSamples.shift();
  }
  if (ctx.lagLoads.length > LAG_WINDOW) {
    ctx.lagLoads.shift();
  }
  ctx.lagSteady = median(ctx.lagSamples);
}

/**
 * The GB price prep roles pay: the median of the last LAG_WINDOW priced ticks, this one included.
 * A tick with nothing ready (`priced` false) has no price to read: it pays its own and is not kept.
 */
export function prepPrice(ctx, lambda, priced) {
  if (!priced) {
    return lambda;
  }
  ctx.prepPrices.push(lambda);
  if (ctx.prepPrices.length > LAG_WINDOW) {
    ctx.prepPrices.shift();
  }
  return median(ctx.prepPrices);
}

export function median(values) {
  if (!values.length) {
    return 0;
  }
  const sorted = [...values];
  sorted.sort((first, second) => first - second);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2) {
    return sorted[mid];
  }
  return (sorted[mid - 1] + sorted[mid]) / 2;
}

/** Cut the process budget a fifth below the load when the load is evidence, else count a hold. */
function cutBudget(ctx, now, steady, desyncsRecent, lagHeld) {
  const load = Math.min(ctx.procBudget, ctx.procsInFlight);
  if (load >= TROUBLE_EVIDENCE_PROCS && !(now - ctx.startedAt < START_GRACE_MS)) {
    ctx.troubleLevel = load;
    ctx.troubleAt = now;
    ctx.procBudget = Math.max(BUDGET_FLOOR, Math.floor(load * TROUBLE_MARGIN));
    ctx.awaitDrain = true;
    ctx.shrinks += 1;
    let why = "desync";
    if (lagHeld) {
      why = "lag";
    }
    ctx.lastCut = {
      at: now,
      load,
      budget: ctx.procBudget,
      steadyMs: Math.round(steady),
      desyncs: desyncsRecent,
      why,
    };
    ctx.decide("budget", `budget-${ctx.procBudget}`, { lagMedianMs: Math.round(steady), load, why: ctx.lastCut.why });
  } else {
    ctx.holds += 1;
  }
  ctx.lastShrinkAt = now;
  ctx.lastGrowAt = now;
}

/**
 * Process budget and gap: cut a fifth below the load only on
 * steady lag held LAG_PERSIST_MS (or desyncs under lag), with >= 256 procs, after the
 * start grace; one cut per drain; probe up while calm; narrow the gap while slots bind.
 */
export function steerBudget(cfg, ctx, now) {
  const tolerance = Math.max(10, cfg.lagToleranceMs);
  const maxBudget = Math.max(BUDGET_FLOOR, cfg.maxWorkerProcs);
  const gapMax = Math.max(20, cfg.batchGapMs);
  const gapMin = Math.min(gapMax, Math.max(20, cfg.batchGapMinMs));
  if (ctx.procBudget > maxBudget) {
    ctx.procBudget = maxBudget;
  }
  if (ctx.troubleLevel && (now - ctx.troubleAt > TROUBLE_HOLD_MS || ctx.troubleLevel < TROUBLE_EVIDENCE_PROCS)) {
    ctx.troubleLevel = 0;
  }
  const desyncsRecent = ctx.desyncTimes.filter((at) => now - at < DESYNC_WINDOW_MS).length;
  let recentDesync = false;
  if (ctx.lastDesyncAt && now - ctx.lastDesyncAt < SHRINK_EVERY_MS) {
    recentDesync = true;
  }
  let steady = 0;
  if (ctx.lagSamples.length >= LAG_WINDOW) {
    steady = ctx.lagSteady;
  }
  if (steady > tolerance) {
    ctx.lagHighSince = valueOrIfFalsy(ctx.lagHighSince, now);
  }
  else {
    ctx.lagHighSince = 0;
  }
  const lagHeld = steady > tolerance && now - ctx.lagHighSince >= LAG_PERSIST_MS;
  let trouble = false;
  if (lagHeld) {
    trouble = true;
  }
  else if ((desyncsRecent >= 2 || recentDesync) && steady > tolerance / 2) {
    trouble = true;
  }
  if (desyncsRecent >= 2 && ctx.gapMs < gapMax && now - ctx.gapTroubleAt > SHRINK_EVERY_MS) {
    ctx.gapMs = Math.min(gapMax, Math.ceil(ctx.gapMs * 1.25));
    ctx.gapTroubleAt = now;
  }
  if (ctx.awaitDrain && ctx.procsInFlight <= ctx.procBudget) {
    ctx.awaitDrain = false;
  }
  if (trouble && !ctx.awaitDrain && now - ctx.lastShrinkAt > SHRINK_EVERY_MS) {
    cutBudget(
      ctx,
      now,
      steady,
      desyncsRecent,
      lagHeld,
    );
    return;
  }
  const headroom = steady / tolerance;
  const calm = headroom < TROUBLE_MARGIN && desyncsRecent === 0;
  if (!calm || now - ctx.lastShrinkAt < GROW_AFTER_MS || now - ctx.lastGrowAt < GROW_AFTER_MS / 3) {
    return;
  }
  let step;
  if (headroom < 1 / 3) {
    step = 0.1;
  }
  else if (headroom < 0.6) {
    step = 0.05;
  }
  else {
    step = 0.02;
  }
  let ceiling = maxBudget;
  if (ctx.troubleLevel) {
    ceiling = Math.min(maxBudget, Math.floor(ctx.troubleLevel * TROUBLE_MARGIN));
  }
  if (ctx.procsInFlight >= 0.9 * ctx.procBudget && ctx.procBudget < ceiling) {
    ctx.procBudget = Math.min(ceiling, ctx.procBudget + Math.max(8, Math.ceil(ctx.procBudget * step)));
    ctx.lastGrowAt = now;
  } else if (ctx.capTotal > 0 && ctx.batchesInFlight >= 0.95 * ctx.capTotal && ctx.gapMs > gapMin && headroom < 1 / 3) {
    ctx.gapMs = Math.max(gapMin, Math.floor(ctx.gapMs * 0.85));
    ctx.lastGrowAt = now;
  }
}

/** @param {NS} ns */
export async function main(ns) {
  const kit = startLobe(ns, { name: "hgw", reportMs: DEFAULTS.reportMs });
  let cfg = { ...DEFAULTS };
  const ctx = newHgwContext(cfg, Date.now(), kit);
  ctx.error = function reportError(where, err) {
    return kit.error(where, err);
  };
  ctx.spare.generations = readGenerations(ns, Date.now());
  announceSpare(ns, ctx.spare.generations);
  ctx.adoptFirst = kit.host;
  for (;;) {
    const before = Date.now();
    await kit.tick(cfg.intervalMs);
    noteLag(ctx, Math.max(0, Date.now() - before - cfg.intervalMs));
    const order = kit.order;
    if (kit.stopping) {
      // the next instance adopts the running workers
      const keepWorkers = RESTART_REASONS.includes(kit.stopWhy);
      if (!keepWorkers && ctx.adoptFirst) {
        adoptHosts(
          ns,
          ctx,
          cfg,
          [ctx.adoptFirst],
          Date.now(),
        ); // stopped before any order: its workers are still ours
      }
      const stopped = stopAll(
        ns,
        ctx,
        keepWorkers,
        Date.now(),
      );
      let outcome = "killed";
      if (keepWorkers) {
        outcome = "kept";
      }
      kit.bye(`stop workers=${stopped} ${outcome}`);
      return;
    }
    for (const job of kit.jobs) {
      kit.done(job.id, false, "unknownCmd");
    }
    reviveBrain(
      ns,
      kit,
      ctx,
      Date.now(),
    );
    if (order) {
      cfg = { ...DEFAULTS, ...valueOrIfFalsy(order.configuration, {}) };
    }
    const tickStart = Date.now();
    try {
      if (order) {
        const report = tick(
          ns,
          ctx,
          order,
          cfg,
          tickStart,
        );
        const topHosts = valueOrIfFalsy(report.targets, []).slice(0, 3).map((target) => target.host);
        kit.report(report, { why: whyOf(ctx), doing: { targets: topHosts, ramGigabytes: report.poolGb } });
      } else {
        verify(
          ns,
          ctx,
          [...ctx.adopted],
          tickStart,
        );
      }
    } catch (err) {
      kit.error("tick", err);
    }
    steerBudget(cfg, ctx, Date.now());
  }
}

/** The report's one-line reason: the exp lend and its verb, or the processes in flight. */
function whyOf(ctx) {
  const plan = ctx.spare.plan;
  if (!plan) {
    return `procs=${ctx.procsInFlight}`;
  }
  let waveGb = 0;
  if (ctx.spare.wave) {
    waveGb = ctx.spare.wave.ramGigabytes;
  }
  return `lend exp=${Math.round(expHeldGb(ctx) + waveGb + pushOutGb(ctx.spare))}GB verb=${plan.verb}`;
}
