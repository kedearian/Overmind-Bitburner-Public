// plan/hgw/batch.js: engines and the batch planner (one strike, the best fraction, the menu).
// Thread counts for a prey as it will be when the legs land, and each target's whole
// menu of shapes for the shadow allocator (plan/hgw/alloc.js).
// Gotchas: pure, no ns; formulasEngine takes `ns.formulas` from the caller. The stock curve
// is read as model["stock"] (an ns namespace name: a dotted read would bill).

import { hackPercent, hackChance, growthLog, growThreads, weakenPerThread, hackFortify, growFortify } from "/plan/hgw/formulas.js";
import { numberOrZero, valueOrIfFalsy, valueOrIfMissing } from "/core/helpers.js";

/**
 * Ms between anchors of consecutive batches on one target: the batch's own window, legs x gap,
 * so batches pack back to back. Lives here, not in prep.js, so the imports stay one-way;
 * prep.js re-exports it under the same name.
 */
export function batchSpacing(legs, gap) {
  return legs * gap;
}

// ---- engines ---------------------------------------------------------------------------

/**
 * The three answers a planner needs, from the transcriptions. `model`:
 *   required, minSecurity, moneyMax, growth      from the server getters
 *   level, mults { money, growth, chance }, intelligence
 *   node { hackMoney, growthRate, weakenRate }   BitNode multipliers, 1 in BN1
 */
export function estimateEngine(model) {
  const mults = valueOrIfFalsy(model.mults, {});
  const node = valueOrIfFalsy(model.node, {});
  return {
    name: "estimate",
    hackPercent: (security) => {
      return hackPercent(
        security,
        model.required,
        model.level,
        valueOrIfMissing(mults.money, 1),
        valueOrIfMissing(node.hackMoney, 1),
      );
    },
    hackChance: (security) => {
      return hackChance(
        security,
        model.required,
        model.level,
        valueOrIfMissing(mults.chance, 1),
        valueOrIfFalsy(model.intelligence, 0),
      );
    },
    growThreads: (security, startMoney, targetMoney, cores) => {
      const logRate = growthLog(
        security,
        model.growth,
        valueOrIfMissing(mults.growth, 1),
        valueOrIfMissing(node.growthRate, 1),
        cores,
      );
      return growThreads(
        logRate,
        startMoney,
        targetMoney,
        model.moneyMax,
      );
    },
  };
}

/**
 * The same answers from ns.formulas: exact, 0 GB. helpers.server checks fourteen keys and
 * the formula reads only what it needs, so a hand-built object passes and getServer (2 GB)
 * is never called. helpers.person checks hp, exp, mults and city.
 */
export function formulasEngine(formulas, model) {
  const mults = valueOrIfFalsy(model.mults, {});
  const person = {
    hp: { current: 10, max: 10 },
    exp: {},
    city: "Sector-12",
    skills: { hacking: model.level, intelligence: valueOrIfFalsy(model.intelligence, 0) },
    mults: {
      hacking_money: valueOrIfMissing(mults.money, 1),
      hacking_grow: valueOrIfMissing(mults.growth, 1),
      hacking_chance: valueOrIfMissing(mults.chance, 1),
      hacking_speed: 1,
    },
  };
  // A server object at this security and money, with every key helpers.server checks.
  function serverAt(security, moneyAvailable) {
    return {
      hostname: valueOrIfFalsy(model.host, "target"),
      ip: "0.0.0.0",
      sshPortOpen: true,
      ftpPortOpen: true,
      smtpPortOpen: true,
      httpPortOpen: true,
      sqlPortOpen: true,
      hasAdminRights: true,
      cpuCores: 1,
      isConnectedTo: false,
      ramUsed: 0,
      maxRam: 0,
      organizationName: "",
      purchasedByPlayer: false,
      backdoorInstalled: false,
      baseDifficulty: model.minSecurity,
      hackDifficulty: security,
      minDifficulty: model.minSecurity,
      moneyAvailable,
      moneyMax: model.moneyMax,
      numOpenPortsRequired: 0,
      openPortCount: 0,
      requiredHackingSkill: model.required,
      serverGrowth: model.growth,
    };
  }
  return {
    name: "formulas",
    hackPercent: (security) => {
      return formulas.hacking.hackPercent(serverAt(security, model.moneyMax), person);
    },
    hackChance: (security) => {
      return formulas.hacking.hackChance(serverAt(security, model.moneyMax), person);
    },
    growThreads: (security, startMoney, targetMoney, cores) => {
      return formulas.hacking.growThreads(
        serverAt(security, startMoney),
        person,
        targetMoney,
        cores,
      );
    },
  };
}

// ---- one batch -------------------------------------------------------------------------

/**
 * One strike of `hackThreads` hack threads against prepped prey, 4 or 3 legs.
 *
 * HWGW: the grow lands at minimum security. HGW: the grow lands at the hack's security and
 * one weaken clears both fortifies: more grow threads, one process fewer, a window one gap
 * shorter. RAM-bound HWGW tends to win; process-bound HGW does. The chooser tries both.
 *
 * Grow is sized for a hack `margin` stronger than dispatched (the level climbs mid-flight)
 * plus `cushion` of max money. Overshoot costs threads; undershoot drains the prey.
 * Null when the batch can't exist (a hack over the whole server).
 */
export function planBatch(model, engine, hackThreads, opts, legs = 4) {
  const cores = valueOrIfFalsy(opts.cores, 1);
  const percent = engine.hackPercent(model.minSecurity);
  if (!(percent > 0) || hackThreads < 1) {
    return null;
  }
  const fraction = Math.min(1, percent * hackThreads);
  // Margin scales with the fraction (at 0.9 a tenth is 9% of max); the cushion is a flat few percent
  // (hgw.grow_cushion), and with it on the fixed margin is 0.
  const cushion = Math.max(0, numberOrZero(opts.cushion));
  const planned = fraction * (1 + valueOrIfFalsy(opts.margin, 0)) + cushion;
  if (planned >= 1) {
    return null;
  }

  const hackSecurity = hackFortify(hackThreads, percent);
  const left = model.moneyMax * (1 - planned);
  let growSecurity = model.minSecurity;
  if (legs === 3) {
    growSecurity = model.minSecurity + hackSecurity;
  }
  const growCount = Math.max(1, Math.ceil(engine.growThreads(
    growSecurity,
    left,
    model.moneyMax,
    cores,
  )));
  if (!Number.isFinite(growCount)) {
    return null;
  }

  let nodeWeakenRate = model.node;
  if (model.node) {
    nodeWeakenRate = model.node.weakenRate;
  }
  const weakenEach = weakenPerThread(cores, nodeWeakenRate);
  let firstWeaken = 0;
  let secondWeaken;
  if (legs === 3) {
    secondWeaken = Math.max(1, Math.ceil((hackSecurity + growFortify(growCount)) / weakenEach));
  } else {
    firstWeaken = Math.max(1, Math.ceil(hackSecurity / weakenEach));
    secondWeaken = Math.max(1, Math.ceil(growFortify(growCount) / weakenEach));
  }

  const weakenMs = model.weakenTime;
  const cost = opts.cost;
  const ramGb = hackThreads * cost.hk + growCount * cost.gr + (firstWeaken + secondWeaken) * cost.wk;
  // Every leg launches at dispatch and sleeps through its delay: RAM held one weaken time.
  const ramSeconds = (weakenMs / 1000) * ramGb;
  const procSeconds = (weakenMs / 1000) * legs;
  const chance = engine.hackChance(model.minSecurity);
  let paidShare = 1;
  if (model.node && Number.isFinite(model.node.hackMoneyGain)) {
    paidShare = model.node.hackMoneyGain;
  }
  // Money that never arrives (BN8: ScriptHackMoneyGain 0) is worth 0: there a batch is worth
  // its stock push only, and the GB a non-push batch would hold stays idle for share or the
  // exp farm (brain/orders.js idleTo).
  // A flagged push host (model.push) with no worth curve ranks at a millionth of its steal.
  let takeMult = 0;
  if (paidShare > 0) {
    takeMult = paidShare;
  }
  else if (model.push) {
    takeMult = 1e-6;
  }
  const expected = chance * fraction * model.moneyMax * takeMult;
  // Forecast points a batch moves the prey's stock: 0.1 with chance = fraction taken.
  const points = chance * fraction * 0.1;
  const curve = model["stock"];
  let stockExpected = 0;
  if (curve) {
    stockExpected = (bestSecant(curve) / 60) * points;
  }
  // The margin travels with the plan (desync judges by it); a cushion folds in as its
  // multiplicative equivalent so the envelope maths reads one number.
  let cushionMargin = 0;
  if (cushion > 0 && fraction > 0) {
    cushionMargin = cushion / fraction;
  }
  const margin = valueOrIfFalsy(opts.margin, 0) + cushionMargin;
  // Phantom: a take that never reaches the wallet (BN8), so real income can be told apart.
  const phantom = !(paidShare > 0);
  return {
    legs,
    h: hackThreads,
    g: growCount,
    w1: firstWeaken,
    w2: secondWeaken,
    hackFraction: fraction,
    hackPercentPerThread: percent,
    chance,
    margin,
    ramGb,
    ramSeconds,
    procSeconds,
    expected,
    points,
    stockExpected,
    phantom,
    threads: hackThreads + growCount + firstWeaken + secondWeaken,
  };
}

/** The most a point a minute is worth on the curve, dollars an hour, over its rates. */
export function bestSecant(curve) {
  if (!curve || !Array.isArray(curve.rates) || !Array.isArray(curve.worth)) {
    return 0;
  }
  let best = 0;
  for (let i = 0; i < Math.min(curve.rates.length, curve.worth.length); i += 1) {
    const rate = Number(curve.rates[i]);
    const worth = Number(curve.worth[i]);
    if (rate > 0 && worth > 0) {
      best = Math.max(best, worth / rate);
    }
  }
  return best;
}

/**
 * Dollars an hour a push planned to send `pointsPerMin` second-order forecast points earns, from the stock planner's
 * curve `{ rates, worth }` (rates ascending). Linear in log rate between points, linear from
 * zero below the first, flat past the last (a bigger push is worth nothing more).
 */
export function pushWorth(curve, pointsPerMin) {
  if (!curve || !Array.isArray(curve.rates) || !Array.isArray(curve.worth)) {
    return 0;
  }
  const count = Math.min(curve.rates.length, curve.worth.length);
  if (count === 0 || !(pointsPerMin > 0)) {
    return 0;
  }
  const firstRate = Number(curve.rates[0]);
  if (!(firstRate > 0)) {
    return 0;
  }
  if (pointsPerMin <= firstRate) {
    return Math.max(0, numberOrZero(curve.worth[0])) * (pointsPerMin / firstRate);
  }
  for (let i = 1; i < count; i += 1) {
    const lowRate = Number(curve.rates[i - 1]);
    const highRate = Number(curve.rates[i]);
    if (pointsPerMin > highRate) {
      continue;
    }
    const lowWorth = Math.max(0, numberOrZero(curve.worth[i - 1]));
    const highWorth = Math.max(0, numberOrZero(curve.worth[i]));
    const position = (Math.log(pointsPerMin) - Math.log(lowRate)) / (Math.log(highRate) - Math.log(lowRate));
    return lowWorth + (highWorth - lowWorth) * position;
  }
  return Math.max(0, numberOrZero(curve.worth[count - 1]));
}

/** The leg counts a config value allows: 3, 4, or both for "auto". */
export function legOptions(setting) {
  if (setting === 3 || setting === "3") {
    return [3];
  }
  if (setting === 4 || setting === "4") {
    return [4];
  }
  return [3, 4];
}

/** Most hack threads under the fraction cap: f * (1 + margin) + cushion stays under it. */
export function maxHackThreads(engine, model, opts) {
  const fractionMax = Math.min(0.99, valueOrIfFalsy(opts.fractionMax, 0.95));
  const percent = engine.hackPercent(model.minSecurity);
  if (!(percent > 0)) {
    return 0;
  }
  const room = fractionMax - Math.max(0, numberOrZero(opts.cushion));
  if (!(room > 0)) {
    return 0;
  }
  return Math.max(1, Math.floor(room / (percent * (1 + valueOrIfFalsy(opts.margin, 0)))));
}

/**
 * The hack fraction that earns most under three limits at once: one batch per window of
 * legs, budget GB over the GB-seconds a batch holds, budget processes over its
 * process-seconds. Income = rate x expected take, plus the push at that rate (pushWorth).
 * RAM-bound favours small batches; gap- or process-bound favours big ones. Integer threads
 * make it lumpy: scanned on a geometric grid, refined around the best point.
 *
 * budgets: { gb, capacityGb, procs }: steady-state GB, the most one batch may take, procs.
 * opts.alt (the ranked neighbour's prices) is tolerated and ignored; `value` = income.
 */
export function chooseBatch(model, engine, budgets, opts) {
  const mostThreads = maxHackThreads(engine, model, opts);
  if (mostThreads < 1) {
    return null;
  }
  const legs = legOptions(opts.legs);
  const curve = model["stock"];

  // One plan at this many hack threads and legs, priced at the rate the budgets allow, or null.
  function evaluate(hackThreads, legCount) {
    const plan = planBatch(
      model,
      engine,
      hackThreads,
      opts,
      legCount,
    );
    if (!plan || plan.ramGb > budgets.capacityGb) {
      return null;
    }
    const gapRate = 1000 / batchSpacing(legCount, opts.gap);
    const rate = Math.min(gapRate, budgets.ramGigabytes / plan.ramSeconds, budgets.procs / plan.procSeconds);
    if (!(rate > 0)) {
      return null;
    }
    const hackIncome = rate * plan.expected;
    let stockIncome = 0;
    if (curve) {
      stockIncome = pushWorth(curve, rate * 60 * plan.points) / 3600;
    }
    const income = hackIncome + stockIncome;
    // What reaches us: hack money where the node pays it, and the push always.
    let realHackIncome = hackIncome;
    if (plan.phantom) {
      realHackIncome = 0;
    }
    const realIncome = realHackIncome + stockIncome;
    return {
      ...plan,
      rate,
      income,
      hackIncome,
      stockIncome,
      realIncome,
      value: income,
    };
  }

  let best = null;
  function consider(hackThreads) {
    if (hackThreads < 1 || hackThreads > mostThreads) {
      return;
    }
    for (const legCount of legs) {
      const result = evaluate(hackThreads, legCount);
      if (result && (!best || result.value > best.value)) {
        best = result;
      }
    }
  }

  for (let threads = 1; threads <= mostThreads; threads = Math.max(threads + 1, Math.floor(threads * 1.25))) {
    consider(threads);
  }
  consider(mostThreads);
  if (best) {
    const centre = best.h;
    for (let threads = Math.max(1, centre - 4); threads <= Math.min(mostThreads, centre + 4); threads += 1) {
      consider(threads);
    }
  }
  return best;
}

// ---- the menu --------------------------------------------------------------------------

/**
 * Every batch shape a target could run, each at the full rate of its landing window: the
 * geometric grid of hack threads plus the cap, per allowed leg count. A stock host also gets
 * each shape at 1/2, 1/4, 1/8 of the rate (push worth is concave at the top).
 * Shape: { plan, rate, income, hackIncome, stockIncome, realIncome, gb, procs, curve }.
 */
export function batchFrontier(model, engine, capacityGb, opts) {
  const mostThreads = maxHackThreads(engine, model, opts);
  const shapes = [];
  if (mostThreads < 1) {
    return shapes;
  }
  const grid = [];
  for (let threads = 1; threads <= mostThreads; threads = Math.max(threads + 1, Math.floor(threads * 1.25))) {
    grid.push(threads);
  }
  if (grid[grid.length - 1] !== mostThreads) {
    grid.push(mostThreads);
  }
  const curve = valueOrIfFalsy(model["stock"], null);
  for (const legCount of legOptions(opts.legs)) {
    const fullRate = 1000 / batchSpacing(legCount, opts.gap);
    for (const threads of grid) {
      const plan = planBatch(
        model,
        engine,
        threads,
        opts,
        legCount,
      );
      if (!plan || plan.ramGb > capacityGb) {
        continue;
      }
      shapes.push(shapeAt(plan, fullRate, curve));
      if (curve) {
        for (const divisor of [2, 4, 8]) {
          shapes.push(shapeAt(plan, fullRate / divisor, curve));
        }
      }
    }
  }
  return shapes;
}

/** One shape of a plan at a rate, priced as chooseBatch prices it. */
export function shapeAt(plan, rate, curve) {
  const hackIncome = rate * plan.expected;
  let stockIncome = 0;
  if (curve) {
    stockIncome = pushWorth(curve, rate * 60 * plan.points) / 3600;
  }
  let realHackIncome = hackIncome;
  if (plan.phantom) {
    realHackIncome = 0;
  }
  return {
    plan,
    rate,
    income: hackIncome + stockIncome,
    hackIncome,
    stockIncome,
    realIncome: realHackIncome + stockIncome,
    ramGigabytes: heldGb(plan, rate),
    procs: rate * plan.procSeconds,
    curve,
  };
}

/**
 * The GB a pipeline of `plan` at `rate` holds: its GB-seconds a second, but never under one whole batch. A pipeline below
 * one batch a weaken time still launches whole batches.
 */
export function heldGb(plan, rate) {
  return Math.max(rate * plan.ramSeconds, plan.ramGb);
}
