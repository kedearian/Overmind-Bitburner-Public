// plan/corp/research.js: what a study is worth. A study bought in one division lands in every division of its
// industry (Actions.ts:526-529), but points never pool, and a division's held points lift the quality of its own
// output (Division.ts:636-689), so a spend has a price too. The research division that buys them is
// plan/corp/lab.js. Research per office is 0.004 x sqrt(R&D output) a state (Division.ts:477). Pure, 0 GB.

import { PRODUCT_POWER, worthLift, productDevelopmentHours } from "/plan/corp/jobs.js";
import { isLab, hoursToFinish } from "/plan/corp/data.js";
import { isFiniteNumber, numberOrZero, valueOrIfFalsy } from "/core/helpers.js";

// Market-TA.II: revenue over our own pricing. Products: our pricer reaches 89-99% of TA.II's,
// so ~0.02. Materials: 0.1
const TA2_GAIN = { product: 0.02, material: 0.1 };

// studies the table gives no mults for, read from the source. Go-Juice and Sti.mu raise max energy and morale 100 -> 110
// (OfficeSpace.ts:70-71) and every job's output goes with morale x energy (:142): x1.1 each once the offices reach it.
// AutoBrew/AutoPartyManager keep them there for free. A Capacity study is one more shelf place: the places a
// division holds after it (Division.ts:44-53), priced by shelfGain.
const WELFARE = { "Go-Juice": 1.1, "Sti.mu": 1.1 };
const NAMED = { AutoBrew: 0.02, AutoPartyManager: 0.02 };
const SHELF = { "uPgrade: Capacity.I": 4, "uPgrade: Capacity.II": 5 };
// what a job's output is made of: [int, cha, exp, cre, eff] for [Ops, Eng, Bus, Mgmt, R&D] (OfficeSpace.ts:150-162)
const JOB_STATS = [[0.6, 0.1, 1, 0.5, 1], [1, 0.1, 1.5, 0, 1], [0.4, 1, 0.5, 0, 0], [0, 2, 1, 0.2, 0.7], [1.5, 0, 0.8, 1, 0.5]];
const STAT_MULTS = ["employeeIntMult", "employeeChaMult", "", "employeeCreMult", "employeeEffMult"];

/**
 * Each job's output multiplier under a study: a stat term is weight x stat x upgrade mult x study mult, experience is
 * not multiplied (OfficeSpace.ts:138-162), so `stats` [int, cha, exp, cre, eff] weigh each term (jobs.js jobStats; unknown:
 * the five taken equal), x the welfare lift.
 */
export function jobLift(name, mults, stats = null) {
  const welfareMult = valueOrIfFalsy(WELFARE[name], 1);
  let statWeights = [1, 1, 1, 1, 1];
  if (Array.isArray(stats) && stats.length === 5) {
    statWeights = stats;
  }
  function multAt(i) {
    if (isFiniteNumber(mults[STAT_MULTS[i]])) {
      return mults[STAT_MULTS[i]];
    }
    return 1;
  }
  const lifts = [];
  for (const row of JOB_STATS) {
    let lifted = 0;
    for (let i = 0; i < row.length; i++) {
      lifted = lifted + row[i] * statWeights[i] * multAt(i);
    }
    let plain = 0;
    for (let i = 0; i < row.length; i++) {
      plain = plain + row[i] * statWeights[i];
    }
    lifts.push((welfareMult * lifted) / plain);
  }
  return lifts;
}

function productWorthOf(rating) {
  return Math.pow(rating, PRODUCT_POWER);
}

/**
 * The share of product revenue one more shelf place adds, from the ratings on the shelves (one array of finished
 * products' ratings a division). One place always develops, so of `slots` places slots - 1 sell and the new one keeps
 * the product the shelf drops today: worth rating^PRODUCT_POWER against the better ones kept. With that product gone
 * already, its rating is the next step down at the step between the last two. Under two ratings, or with a place
 * still empty, there is no reading and no gain.
 */
export function shelfGain(shelves, slots) {
  const keptCount = slots - 2;
  let kept = 0;
  let added = 0;
  for (const ratings of valueOrIfFalsy(shelves, [])) {
    const sorted = ratings.map(Number).filter((rating) => rating > 0);
    sorted.sort((one, other) => other - one);
    if (sorted.length < 2 || sorted.length < keptCount) {
      continue;
    }
    for (const rating of sorted.slice(0, keptCount)) {
      kept = kept + productWorthOf(rating);
    }
    let droppedRating;
    if (sorted.length > keptCount) {
      droppedRating = sorted[keptCount];
    }
    else {
      droppedRating = (sorted[keptCount - 1] * sorted[keptCount - 1]) / sorted[keptCount - 2];
    }
    added += productWorthOf(droppedRating);
  }
  if (kept > 0) {
    return added / kept;
  }
  return 0;
}

/**
 * How production follows storage: boosts fill a share of the warehouse, and a city's production multiplier is
 * (prod (1 + 0.002 qty)^factor)^0.73 (Division.ts:128-133), so with every boost scaled by s it goes with
 * s^(0.73 x the industry's four factors). null when the industry's factors are unknown.
 */
export function boostPower(data) {
  const factorNames = ["realEstateFactor", "hardwareFactor", "robotFactor", "aiCoreFactor"];
  const factors = factorNames.map((key) => Number(valueOrIfFalsy(data, {})[key]));
  if (!factors.every(isFiniteNumber)) {
    return null;
  }
  let sum = 0;
  for (const factor of factors) {
    sum = sum + factor;
  }
  return 0.73 * sum;
}

/** A product's sales factor at b = 1 + Business output. */
function salesFactor(business) {
  return Math.pow(business, 0.26) + business / 1e4;
}

/**
 * The share of an industry's revenue a study adds, 0 when it adds none we price. Products sell under TA.II at a
 * price that falls with volume, so revenue goes with sqrt(production) (Division.ts:363-386); materials sell flat.
 * shelves: the industry's earners' finished product ratings (shelfGain), for the Capacity pair. at: data.js freshShare, busOutput,
 * stats (jobs.js divisionStats).
 */
export function studyGain(name, info, makesProducts, data = null, shelves = null, at = {}) {
  const { fresh = 1, businessPower: bus = null, stats = null } = valueOrIfFalsy(at, {});
  let mults = {};
  if (info && info.mults) {
    mults = info.mults;
  }
  function productionGain(mult) {
    if (makesProducts) {
      return Math.sqrt(mult) - 1;
    }
    return mult - 1;
  }
  let gain = 0;
  if (isFiniteNumber(mults.productionMult)) {
    gain += productionGain(mults.productionMult);
  }
  if (makesProducts && isFiniteNumber(mults.productProductionMult)) {
    gain += productionGain(mults.productProductionMult);
  }
  // storage: more boosts held, production up by storageMult^boostPower (unknown factors: no gain priced)
  const power = boostPower(data);
  if (isFiniteNumber(mults.storageMult) && power !== null) {
    gain += productionGain(Math.pow(mults.storageMult, power));
  }
  // work: production is Ops^0.4 + Eng^0.3 (Division.ts:1004, the two terms taken equal). A product's TA.II revenue goes
  // with sqrt(production x sales factor) (Division.ts:368-386), the sales factor b^0.26 + b/1e4 at b = 1 + Business
  // output (Division.ts:1018-1022; unknown output: b^0.26). A material sells what it makes; its TA.II price carries the
  // sales factor too (Division.ts:307-308, 368-385), left out as small. Every product developed after the study carries
  // the lift in its rating and quality (Product.ts:130-197), live for `fresh` of the hours left
  const lift = jobLift(name, mults, stats);
  if (lift.some((value) => value !== 1)) {
    let sales = 1;
    if (makesProducts) {
      if (isFiniteNumber(bus)) {
        sales = salesFactor(1 + lift[2] * bus) / salesFactor(1 + bus);
      }
      else {
        sales = Math.pow(lift[2], 0.26);
      }
    }
    gain += productionGain(((Math.pow(lift[0], 0.4) + Math.pow(lift[1], 0.3)) / 2) * sales);
    if (makesProducts) {
      // an empty `data` is passed on as it is
      let ratingWeights = data;
      if (data) {
        ratingWeights = data.ratingWeights;
      }
      gain += (worthLift(lift, ratingWeights) - 1) * fresh;
    }
  }
  if (SHELF[name] && makesProducts) {
    gain += shelfGain(shelves, SHELF[name]);
  }
  if (isFiniteNumber(NAMED[name]) && (makesProducts || !(info && info.productOnly))) {
    gain += NAMED[name];
  }
  // every sale, materials too
  if (name === "Market-TA.II") {
    if (makesProducts) {
      gain += TA2_GAIN.product;
    }
    else {
      gain += TA2_GAIN.material;
    }
  }
  return gain;
}

/** The mean of valueAt(points grown) over `hours` at `ratePerH`; today's valueAt(0) when either is unknown. */
function regrown(ratePerH, hours, valueAt) {
  if (!(ratePerH > 0) || !(hours > 0)) {
    return valueAt(0);
  }
  const steps = 24;
  let sum = 0;
  for (let i = 0; i < steps; i++) {
    sum += valueAt(ratePerH * hours * ((i + 0.5) / steps));
  }
  return sum / steps;
}

/**
 * The share of the paying division's quality a spend of `cost` points takes: quality scales with
 * 1 + rp^scienceFactor / 800 (Product.ts:149), at a pool of `rp`. `power`: what is lost goes with quality^power (a
 * product's worth, PRODUCT_POWER).
 */
export function pointLoss(rp, cost, scienceFactor, power = 1) {
  let factor = 0.5;
  if (isFiniteNumber(scienceFactor) && scienceFactor > 0) {
    factor = scienceFactor;
  }
  function qualityAt(points) {
    return 1 + Math.pow(Math.max(0, points), factor) / 800;
  }
  if (!(rp > 0)) {
    return 0;
  }
  return 1 - Math.pow(qualityAt(rp - cost) / qualityAt(rp), power);
}

/**
 * Revenue a second lost while division `want` holds `cost` points fewer, as its points regrow (mem.researchRate), over the
 * hours left (ctx.hoursLeft), as office.js nextStudy prices the gain. A product division's points are read once, when a
 * product finishes (Product.ts:136-149): the shelf loses nothing, each later product its worth with quality^PRODUCT_POWER
 * at its finish's pool (mem.devRate) less the spend, gone for good. A product steps down one shelf place a development,
 * the places' parts summing to one: it sells one development of the revenue. Development or hours unknown: the next
 * product's loss held over every hour.
 * A material's quality is read every cycle: its own sales go with
 * engineers / 90 + RP^science (Division.ts:677-679), and its quality also caps what is made from it: a material at
 * min(own, input mean x sqrt(own)) (:681-682), a product's rating at min(rating, input mean x sqrt(rating)) (:930), the
 * other inputs at the market's quality 1. So a material's loss runs down the chain to every sale it reaches, over the
 * hours left (the mean as it regrows). Division means, a material's own input cap left out.
 */
export function pointLossPerSecond(ctx, want, cost) {
  const divisions = valueOrIfFalsy(ctx.divisions, {});
  function revenueOf(name) {
    return Math.max(0, numberOrZero(divisions[name].lastCycleRevenue));
  }
  if (!divisions[want.name]) {
    return 0;
  }
  const mem = valueOrIfFalsy(ctx.lobeMemory, {});
  const rate = numberOrZero(valueOrIfFalsy(mem.researchRate, {})[want.name]);
  const points = numberOrZero(divisions[want.name].researchPoints);
  if (want.data.makesProducts) {
    const devHours = valueOrIfFalsy(productDevelopmentHours(mem, want.name), 0);
    const hoursLeft = numberOrZero(ctx.hoursLeft);
    // the pool each product reads at its finish: one point, no mean (no devRate: today's)
    function lossAt(hours) {
      return pointLoss(
        points + rate * hours,
        cost,
        Number(want.data.scienceFactor),
        PRODUCT_POWER,
      );
    }
    const firstFinish = hoursToFinish(divisions, mem, want.name);
    if (!(devHours > 0 && hoursLeft > 0)) {
      return revenueOf(want.name) * lossAt(firstFinish);
    }
    let lost = 0;
    for (let hour = firstFinish; hour < hoursLeft; hour += devHours) {
      lost += (lossAt(hour) * Math.min(devHours, hoursLeft - hour)) / hoursLeft;
    }
    return revenueOf(want.name) * lost;
  }

  function ownQuality(source, less = 0) {
    const division = divisions[source.name];
    const offices = Object.values(valueOrIfFalsy(division.offices, {}));
    let engineers = 0;
    for (const office of offices) {
      engineers = engineers + numberOrZero(valueOrIfFalsy(office.employeeProductionByJob, {}).Engineer);
    }
    const meanEngineers = engineers / Math.max(1, offices.length);
    return meanEngineers / 90 + Math.pow(Math.max(0, numberOrZero(division.researchPoints) - less), numberOrZero(source.data.scienceFactor));
  }

  function lostDownstream(source, qualityBefore, qualityAfter, seen) {
    let lost = 0;
    if (qualityBefore > 0) {
      lost = revenueOf(source.name) * (1 - qualityAfter / qualityBefore);
    }
    let customers;
    if (source.data.makesProducts) {
      customers = [];
    }
    else {
      customers = valueOrIfFalsy(ctx.wanted, []);
    }
    for (const customer of customers) {
      const needs = Object.keys(valueOrIfFalsy(customer.data.requiredMaterials, {}));
      const needCount = needs.length;
      const fed = needs.some((material) => valueOrIfFalsy(source.data.producedMaterials, []).includes(material));
      if (!divisions[customer.name] || seen.has(customer.name) || isLab(ctx, customer.name) || !fed) {
        continue;
      }
      if (customer.data.makesProducts) {
        const bestRating = Math.max(0, ...shelvesOf(divisions, [customer.name])[0]);
        function cappedRating(quality) {
          return Math.min(bestRating, ((needCount + quality) / needCount) * Math.sqrt(bestRating));
        }
        if (bestRating > 0) {
          lost += revenueOf(customer.name) * (1 - cappedRating(qualityAfter) / cappedRating(qualityBefore));
        }
      } else {
        const customerOwn = ownQuality(customer);
        function cappedQuality(quality) {
          return Math.min(customerOwn, Math.max(1, (quality + needCount - 1) / needCount) * Math.max(1, Math.sqrt(customerOwn)));
        }
        lost += lostDownstream(
          customer,
          cappedQuality(qualityBefore),
          cappedQuality(qualityAfter),
          new Set([...seen, customer.name]),
        );
      }
    }
    return lost;
  }

  const hoursLeft = numberOrZero(ctx.hoursLeft);
  return regrown(rate, hoursLeft, (grown) => lostDownstream(
    want,
    ownQuality(want, -grown),
    ownQuality(want, cost - grown),
    new Set([want.name]),
  ));
}

/** The finished products' ratings of one division (shelfGain). */
function finishedRatings(divisions, name) {
  const division = valueOrIfFalsy(valueOrIfFalsy(divisions, {})[name], {});
  const products = Object.values(valueOrIfFalsy(division.products, {}));
  const finished = products.filter((product) => Number(product.developmentProgress) >= 100);
  return finished.map((product) => numberOrZero(product.rating));
}

/** The finished products' ratings of the named divisions, one array each (shelfGain). */
export function shelvesOf(divisions, names) {
  return names.map((name) => finishedRatings(divisions, name));
}
