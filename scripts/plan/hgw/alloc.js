// plan/hgw/alloc.js: the shadow-price allocator, one GB price and one process price for all.
// Every target's shapes bid against the same two prices, so freed RAM goes to the
// shape that pays most for it.
// Gotchas: pure, no ns. Never name a key or local `share` (an ns function: the RAM
// analyzer bills it to every importer).

import { pushWorth } from "/plan/hgw/batch.js";
import { numberOrZero, valueOrIfFalsy } from "/core/helpers.js";

/** The most of either budget a keep floor holds before the fill raises it. */
const FLOOR_SHARE = 0.05;

/**
 * Divide a shared pool and process budget among many targets at once, by shadow prices.
 *
 * One price per GB (`lambda`) and per process (`mu`), the same for every target. Each target
 * picks the menu shape (batchFrontier) earning most after paying for what it holds, or none.
 * Prices are bisected until picks fit: lambda with mu fixed, then mu, three rounds. A budget
 * not short stays at price 0: an unconstrained pool gets the widest profitable shapes,
 * process-bound prices processes (wide batches), RAM-bound prices RAM (narrow batches).
 *
 * `keep`: the earner keeps its place. Its floor is the shape earning most for what it holds,
 * at a rate holding at most FLOOR_SHARE of each budget; the fill raises it.
 *
 * The fill: integer shapes leave budget idle at the clearing prices. Targets whose pick at
 * the last non-clearing price is wider are offered that wide shape at whatever partial rate
 * the leftover allows, best gain per GB first. One target runs one shape, never a blend.
 *
 * entries: [{ key, shapes, keep }]. budgets: { gb, procs }.
 * Returns { lambda, mu, picks }: picks Map key -> null, or -> { shape, rate, portion,
 * income, hackIncome, stockIncome, realIncome, gb, procs }, portion = rate / shape.rate.
 */
export function allocateShadow(entries, budgets) {
  const capGb = Math.max(0, numberOrZero(budgets.ramGigabytes));
  const capProcs = Math.max(0, numberOrZero(budgets.procs));

  // The share of both budgets a shape holds, added together.
  function heldShare(shape) {
    let gbPart = 0;
    if (capGb > 0) {
      gbPart = shape.ramGigabytes / capGb;
    }
    let procPart = 0;
    if (capProcs > 0) {
      procPart = shape.procs / capProcs;
    }
    return gbPart + procPart;
  }

  // A keep floor is the shape earning most for the share of the budgets it holds, run at a
  // rate holding no more than FLOOR_SHARE of either. Don't use the smallest shape at full
  // rate: it can hold most of the process budget for a sliver of what a wide batch
  // elsewhere earns on far fewer. The fill raises the floor
  // again when budget is left over.
  const list = entries.map((entry) => {
    const shapes = valueOrIfFalsy(entry.shapes, []).filter((shape) => shape.income > 0);
    let floor = null;
    if (entry.keep) {
      // Ranked as held at the floor rate: a batch wider than the floor share holds its whole batch there.
      for (const menuShape of shapes) {
        let gbLimit = 1;
        if (capGb > 0) {
          gbLimit = (FLOOR_SHARE * capGb) / menuShape.ramGigabytes;
        }
        let procLimit = 1;
        if (capProcs > 0) {
          procLimit = (FLOOR_SHARE * capProcs) / menuShape.procs;
        }
        const rateShare = Math.min(1, gbLimit, procLimit);
        let candidate = menuShape;
        if (rateShare < 1) {
          candidate = scaledShape(menuShape, rateShare);
        }
        if (!floor || candidate.income * heldShare(floor) > floor.income * heldShare(candidate)) {
          floor = candidate;
        }
      }
    }
    return { key: entry.key, shapes, floor };
  });

  // Floors that don't fit run at a lower rate. Menu shapes run at their window's full
  // rate, so one target's smallest shape can hold more processes than the whole budget.
  // Unscaled, no price could clear: both would climb without bound, and the RAM price
  // would shut out every prep wave. Scaled floors let the prices
  // clear, and the fill then trades each floor for its widest shape the budget allows.
  let floorGb = 0;
  let floorProcs = 0;
  for (const item of list) {
    if (!item.floor) {
      continue;
    }
    floorGb += item.floor.ramGigabytes;
    floorProcs += item.floor.procs;
  }
  let gbOver = 0;
  if (capGb > 0) {
    gbOver = floorGb / capGb;
  }
  let procOver = 0;
  if (capProcs > 0) {
    procOver = floorProcs / capProcs;
  }
  const over = Math.max(gbOver, procOver);
  if (over > 1) {
    const shrink = (1 - 1e-9) / over;
    for (const item of list) {
      if (item.floor) {
        item.floor = scaledShape(item.floor, shrink);
      }
    }
  }

  // The shape a target picks at these prices, or its floor when no shape earns more than it costs.
  function pickOf(item, lambda, mu) {
    let best = null;
    let bestValue = 0;
    for (const shape of item.shapes) {
      const value = shape.income - lambda * shape.ramGigabytes - mu * shape.procs;
      if (value > bestValue) {
        bestValue = value;
        best = shape;
      }
    }
    if (best) {
      return best;
    }
    return item.floor;
  }

  // GB and processes every target's pick holds at these prices.
  function usage(lambda, mu) {
    let gb = 0;
    let procs = 0;
    for (const item of list) {
      const shape = pickOf(item, lambda, mu);
      if (shape) {
        gb += shape.ramGigabytes;
        procs += shape.procs;
      }
    }
    return { ramGigabytes: gb, procs };
  }

  // At lambda = the best income per GB of any shape, no shape is worth its RAM: a safe
  // top for the bisection. Same for mu.
  let topGb = 0;
  let topProcs = 0;
  for (const item of list) {
    for (const shape of item.shapes) {
      if (shape.ramGigabytes > 0) {
        topGb = Math.max(topGb, shape.income / shape.ramGigabytes);
      }
      if (shape.procs > 0) {
        topProcs = Math.max(topProcs, shape.income / shape.procs);
      }
    }
  }

  function fitsGb(used) {
    return used.ramGigabytes <= capGb;
  }

  function fitsProcs(used) {
    return used.procs <= capProcs;
  }

  // Bisect one price with the other fixed. Returns the price that clears (hi) and the
  // last one that did not (lo).
  function bisect(top, usageAt, fits) {
    if (fits(usageAt(0))) {
      return { upperPrice: 0, lowerPrice: 0 };
    }
    let lo = 0;
    let hi = top * (1 + 1e-9);
    for (let i = 0; i < 48 && hi - lo > 1e-7 * hi; i += 1) {
      const mid = (lo + hi) / 2;
      if (fits(usageAt(mid))) {
        hi = mid;
      }
      else {
        lo = mid;
      }
    }
    return { upperPrice: hi, lowerPrice: lo };
  }

  let lambda = 0;
  let mu = 0;
  let loLambda = 0;
  let loMu = 0;
  for (let round = 0; round < 3; round += 1) {
    const gbPrice = bisect(topGb, (price) => usage(price, mu), fitsGb);
    const procPrice = bisect(topProcs, (price) => usage(gbPrice.upperPrice, price), fitsProcs);
    const moved = gbPrice.upperPrice !== lambda || procPrice.upperPrice !== mu;
    lambda = gbPrice.upperPrice;
    loLambda = gbPrice.lowerPrice;
    mu = procPrice.upperPrice;
    loMu = procPrice.lowerPrice;
    if (!moved) {
      break;
    }
  }

  // A process price can push a pick to a shape with more RAM. If the pair still doesn't
  // fit, raise both prices together until it does. Keep floors were scaled to fit above,
  // so only a zero budget defeats this.
  let used = usage(lambda, mu);
  if (!(fitsGb(used) && fitsProcs(used))) {
    let baseLambda = topGb * 1e-6;
    if (lambda > 0) {
      baseLambda = lambda;
    }
    let baseMu = topProcs * 1e-6;
    if (mu > 0) {
      baseMu = mu;
    }
    let lo = 1;
    let hi = 2;
    function fitsAt(factor) {
      const usedAt = usage(baseLambda * factor, baseMu * factor);
      return fitsGb(usedAt) && fitsProcs(usedAt);
    }
    while (!fitsAt(hi) && hi < 1e12) {
      lo = hi;
      hi *= 2;
    }
    for (let i = 0; i < 40 && hi - lo > 1e-7 * hi; i += 1) {
      const mid = (lo + hi) / 2;
      if (fitsAt(mid)) {
        hi = mid;
      }
      else {
        lo = mid;
      }
    }
    loLambda = baseLambda * lo;
    loMu = baseMu * lo;
    lambda = baseLambda * hi;
    mu = baseMu * hi;
    used = usage(lambda, mu);
  }

  const picks = new Map();
  for (const item of list) {
    const shape = pickOf(item, lambda, mu);
    if (shape) {
      picks.set(item.key, wholePick(shape));
    }
    else {
      picks.set(item.key, null);
    }
  }

  // The fill, see the doc comment.
  let leftGb = capGb - used.ramGigabytes;
  let leftProcs = capProcs - used.procs;
  if ((lambda > 0 || mu > 0) && (leftGb > 0 || leftProcs > 0)) {
    const offers = [];
    for (const item of list) {
      const current = picks.get(item.key);
      const wide = pickOf(item, loLambda, loMu);
      if (!wide) {
        continue;
      }
      if (current && wide === current.shape) {
        continue;
      }
      let currentGb = 0;
      let currentIncome = 0;
      if (current) {
        currentGb = current.ramGigabytes;
        currentIncome = current.income;
      }
      if (!(wide.income > currentIncome)) {
        continue;
      }
      const gainGb = wide.ramGigabytes - currentGb;
      let ratio = Infinity;
      if (gainGb > 0) {
        ratio = (wide.income - currentIncome) / gainGb;
      }
      offers.push({ item, wide, ratio });
    }
    offers.sort((first, second) => second.ratio - first.ratio);
    for (const offer of offers) {
      if (!(leftGb > 0) && !(leftProcs > 0)) {
        break;
      }
      const item = offer.item;
      const current = picks.get(item.key);
      let currentGb = 0;
      let currentProcs = 0;
      let currentIncome = 0;
      if (current) {
        currentGb = current.ramGigabytes;
        currentProcs = current.procs;
        currentIncome = current.income;
      }
      let wide = offer.wide;
      // The leftover cannot hold one whole batch of it: offer the best shape whose batch fits instead.
      if (currentGb + leftGb < valueOrIfFalsy(wide.plan.ramGb, 0)) {
        const fitting = item.shapes.filter((shape) => shape.plan.ramGb <= currentGb + leftGb);
        fitting.sort((first, second) => second.income - first.income);
        wide = fitting[0];
      }
      if (!wide) {
        continue;
      }
      let gbScale = 1;
      if (wide.ramGigabytes > 0) {
        gbScale = Math.max(0, currentGb + leftGb) / wide.ramGigabytes;
      }
      let procScale = 1;
      if (wide.procs > 0) {
        procScale = Math.max(0, currentProcs + leftProcs) / wide.procs;
      }
      const scale = Math.min(1, gbScale, procScale);
      if (!(scale > 0)) {
        continue;
      }
      const rate = wide.rate * scale;
      const hackIncome = rate * wide.plan.expected;
      let stockIncome = 0;
      if (wide.curve) {
        stockIncome = pushWorth(wide.curve, rate * 60 * wide.plan.points) / 3600;
      }
      const income = hackIncome + stockIncome;
      if (!(income > currentIncome)) {
        continue;
      }
      const usedGb = Math.max(wide.ramGigabytes * scale, valueOrIfFalsy(wide.plan.ramGb, 0)); // heldGb: never under one whole batch
      const usedProcs = wide.procs * scale;
      leftGb -= usedGb - currentGb;
      leftProcs -= usedProcs - currentProcs;
      let realHackIncome = hackIncome;
      if (wide.plan.phantom) {
        realHackIncome = 0;
      }
      picks.set(item.key, {
        shape: wide,
        rate,
        portion: scale,
        income,
        hackIncome,
        stockIncome,
        realIncome: realHackIncome + stockIncome,
        ramGigabytes: usedGb,
        procs: usedProcs,
      });
    }
  }
  return { gbShadowPrice: lambda, processShadowPrice: mu, picks };
}

/** A shape at a part `rateShare` of its rate; a push is priced again on its curve, as the fill does. */
export function scaledShape(shape, rateShare) {
  const rate = shape.rate * rateShare;
  const hackIncome = shape.hackIncome * rateShare;
  let stockIncome;
  if (shape.curve) {
    stockIncome = pushWorth(shape.curve, rate * 60 * shape.plan.points) / 3600;
  }
  else {
    stockIncome = valueOrIfFalsy(shape.stockIncome, 0) * rateShare;
  }
  let realHackIncome = hackIncome;
  if (shape.plan && shape.plan.phantom) {
    realHackIncome = 0;
  }
  let batchGb = 0;
  if (shape.plan && shape.plan.ramGb) {
    batchGb = shape.plan.ramGb;
  }
  return {
    ...shape,
    rate,
    portion: valueOrIfFalsy(shape.portion, 1) * rateShare,
    income: hackIncome + stockIncome,
    hackIncome,
    stockIncome,
    realIncome: realHackIncome + stockIncome,
    ramGigabytes: Math.max(shape.ramGigabytes * rateShare, batchGb), // heldGb: never under one whole batch
    procs: shape.procs * rateShare,
  };
}

/**
 * A menu cut to the launch rate a prey has shown: every shape faster than `rateCap` batches a
 * second runs at the cap instead. A menu prices each shape at its landing window's full rate
 * (eight launches a second on a 5 s prey), and the dispatcher cannot send that many: ticks,
 * landing grace and the process scan keep it near two or three. Unbounded, the pick claims
 * RAM it never fills. At the cap the allocator picks a fatter batch, or a second prey, and the RAM moves.
 */
export function capShapes(shapes, rateCap) {
  const cap = Number(rateCap);
  if (!(cap > 0)) {
    return shapes;
  }
  return valueOrIfFalsy(shapes, []).map((shape) => {
    if (shape.rate > cap) {
      return scaledShape(shape, cap / shape.rate);
    }
    return shape;
  });
}

/** A pick of a whole shape at its own rate, with the figures the caller reads. */
export function wholePick(shape) {
  return {
    shape,
    rate: shape.rate,
    portion: valueOrIfFalsy(shape.portion, 1),
    income: shape.income,
    hackIncome: shape.hackIncome,
    stockIncome: shape.stockIncome,
    realIncome: shape.realIncome,
    ramGigabytes: shape.ramGigabytes,
    procs: shape.procs,
  };
}

// ---- prep pricing ----------------------------------------------------------------------

/**
 * The most a target adds, in dollars a second, at the shadow prices of the ready set.
 *
 * The pick allocateShadow would give the target at these prices: the menu shape that
 * earns most after paying `lambda` per GB and `mu` per process it holds. When the ready
 * set fills the pool, lambda is what a GB earns there, so a target no better per
 * GB-second adds 0. When RAM isn't short, lambda is 0 and the target adds its best income.
 */
export function shadowSurplus(shapes, lambda, mu) {
  let best = 0;
  for (const shape of valueOrIfFalsy(shapes, [])) {
    const value = numberOrZero(shape.income) - valueOrIfFalsy(lambda, 0) * numberOrZero(shape.ramGigabytes) - valueOrIfFalsy(mu, 0) * numberOrZero(shape.procs);
    if (value > best) {
      best = value;
    }
  }
  return best;
}
