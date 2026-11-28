// plan/corp/jobs.js: a product division's main office job split, from the game's product formulas, not a
// fixed split. The main office's output by job during development is the
// product's creationJobFactors (Product.ts:109-133): quality and every stat are weighted sums of them times the
// balance mult (Product.ts:139-187), the rating weighs the stats by industry, and the markup divides by the
// business + management share (Product.ts:195-197). Under Market-TA.II revenue goes with markupLimit = rating /
// markup and sqrt of the sale volume (rating^0.65), so a product is worth rating^1.325 x quality^0.65 x share.
// Development speed is (Eng^0.34 + Ops^0.2) x (1 + Mgmt / 1.2 total) (Product.ts:118-120). Pure, 0 GB.

import { UPGRADE_NAMES, CORP_CYCLE_SECONDS, paidInMoney } from "/plan/corp/data.js";
import { numberOrZero, valueOrIfFalsy } from "/core/helpers.js";

export const PRODUCT_POWER = 1.975; // a product's worth against the work in it: rating^1.325 x quality^0.65, both linear in the work
const DEV_W = 0.5; // weight of development speed: a faster product is a newer one on the shelf
const STEP = 0.05; // the split grid
const BUS_PROD = 10; // a business seat's output
const STATS = {
  // per job: [Ops, Eng, Bus, Mgmt, R&D] (Product.ts:145-187)
  quality: [0.02, 0.1, 0.02, 0.05, 0.05],
  performance: [0.02, 0.15, 0.02, 0.02, 0.02],
  durability: [0.05, 0.05, 0.05, 0.02, 0.08],
  reliability: [0.05, 0.02, 0.08, 0.08, 0.02],
  aesthetics: [0.02, 0, 0.1, 0.08, 0.05],
  features: [0.05, 0.08, 0.05, 0.05, 0.02],
};
const BALANCE = [1.5, 1.2, 1, 0.9, 1.3];
const cache = new Map();

/** A product's worth from the main office's job fractions [ops, eng, bus, mgmt, rnd] at `n` seats. */
export function productWorth(fractions, weights, seatCount) {
  function weighted(row) {
    let total = 0;
    for (let i = 0; i < row.length; i++) {
      total = total + row[i] * fractions[i];
    }
    return total;
  }
  const balance = weighted(BALANCE);
  function statValue(key) {
    return balance * weighted(STATS[key]);
  }
  let rating = 0;
  for (const [key, weight] of Object.entries(valueOrIfFalsy(weights, { quality: 1 }))) {
    let statPart = 0;
    if (STATS[key]) {
      statPart = statValue(key);
    }
    rating = rating + numberOrZero(weight) * statPart;
  }
  const businessAndManagement = Math.max(fractions[2] + fractions[3], 1e-6); // the business + management share (not `share`: an ns name bills 2.4 GB)
  const operations = fractions[0] * seatCount;
  const engineers = fractions[1] * seatCount;
  const management = fractions[3] * seatCount;
  const devSpeed = (Math.pow(engineers, 0.34) + Math.pow(operations, 0.2)) * (1 + management / (1.2 * Math.max(1e-9, operations + engineers + management)));
  // business seats also sell in their own city: (1 + business output)^0.26 (Division.ts:1018-1021), one city of six,
  // against a tenth-business office (output a seat counted at BUS_PROD)
  function businessSales(part) {
    return Math.pow(1 + part * seatCount * BUS_PROD, 0.26);
  }
  const sales = (5 + businessSales(fractions[2]) / businessSales(0.1)) / 6;
  return Math.pow(Math.max(0, rating), 1.325) * Math.pow(Math.max(0, statValue("quality")), 0.65) * businessAndManagement * Math.pow(devSpeed, DEV_W) * sales;
}

/** A product's worth multiplier when each job's output is multiplied by lift[job], the seats even across the jobs. */
export function worthLift(lift, weights) {
  function lifted(row) {
    let total = 0;
    for (let j = 0; j < row.length; j++) {
      total = total + row[j] * lift[j];
    }
    return total;
  }
  function plain(row) {
    let total = 0;
    for (const value of row) {
      total = total + value;
    }
    return total;
  }
  const rows = Object.entries(valueOrIfFalsy(weights, { quality: 1 })).filter(([key]) => STATS[key]);
  let liftedRating = 0;
  for (const [key, weight] of rows) {
    liftedRating = liftedRating + weight * lifted(STATS[key]);
  }
  let plainRating = 0;
  for (const [key, weight] of rows) {
    plainRating = plainRating + weight * plain(STATS[key]);
  }
  const rating = liftedRating / plainRating;
  return Math.pow(rating, 1.325) * Math.pow(lifted(STATS.quality) / plain(STATS.quality), 0.65);
}

// the first product develops 0.6-0.7 min slower on this split than on a speed-only one; a speed split for the
// first product only is the upgrade if the dev lines show it matters
/** The best split for `n` seats as {Operations, Engineer, Business, Management, Research & Development}, cached. */
export function bestMainSplit(seatCount, weights) {
  const key = `${seatCount}|${JSON.stringify(valueOrIfFalsy(weights, {}))}`;
  if (cache.has(key)) {
    return cache.get(key);
  }
  const steps = Math.round(1 / STEP);
  let best = null;
  for (let ops = 0; ops <= steps; ops += 1) {
    for (let eng = 0; eng <= steps - ops; eng += 1) {
      for (let bus = 0; bus <= steps - ops - eng; bus += 1) {
        for (let mgmt = 0; mgmt <= steps - ops - eng - bus; mgmt += 1) {
          const counts = [ops, eng, bus, mgmt, steps - ops - eng - bus - mgmt];
          const fractions = counts.map((count) => count / steps);
          const worth = productWorth(fractions, weights, Math.max(1, seatCount));
          if (!best || worth > best.jobWorth) {
            best = { jobWorth: worth, jobFractions: fractions };
          }
        }
      }
    }
  }
  const out = {
    Operations: best.jobFractions[0],
    Engineer: best.jobFractions[1],
    Business: best.jobFractions[2],
    Management: best.jobFractions[3],
    "Research & Development": best.jobFractions[4],
  };
  cache.set(key, out);
  return out;
}

/**
 * Hours a product takes to develop in a division, measured from the rise of its developing product between passes
 * (mem.devSeen / mem.devRate, % an hour); null until measured.
 */
export function productDevelopmentHours(mem, name) {
  let rate = 0;
  if (mem && mem.devRate) {
    rate = Number(mem.devRate[name]);
  }
  if (rate > 0) {
    return 100 / rate;
  }
  return null;
}

/**
 * A product division before its first product sells: nothing it owns earns, so its seats (and its research
 * division's) price on the mean earning division's revenue a second. -> {meanRevenuePerS} | null once a product is done or nothing
 * earns. Its development speed is the lead product's (leadProduct below).
 */
export function firstProduct(divisions, name) {
  const made = Object.values(valueOrIfFalsy(valueOrIfFalsy(valueOrIfFalsy(divisions, {})[name], {}).products, {})); // never `ps`: the analyzer bills ns.ps
  if (!made.length || made.some((product) => Number(product.developmentProgress) >= 100)) {
    return null;
  }
  const revenues = Object.values(divisions).map((division) => numberOrZero(division.lastCycleRevenue));
  const earning = revenues.filter((revenue) => revenue > 0);
  if (!earning.length) {
    return null;
  }
  let total = 0;
  for (const revenue of earning) {
    total = total + revenue;
  }
  return { meanRevenuePerS: total / earning.length };
}

// A minute off the first product lists the corp a minute sooner, and the whole climb after it comes a minute sooner.
// Profit after the listing is taken to double every DOUBLING_MIN minutes, and round-4 money to be R4_OVER_PAIDIN times
// the paid-in capital. Both are set low on purpose.
const DOUBLING_MIN = 2;
const R4_OVER_PAIDIN = 10;
/** Dollars a minute of the first product's development is worth. */
export function developmentMinuteValue(paidInCapital) {
  return (Math.LN2 / DOUBLING_MIN) * R4_OVER_PAIDIN * paidInCapital;
}

/**
 * Minutes of corp cycles a product at `progress` still needs in an office whose output by job is `by`
 * (employeeProductionByJob), each job's output times lift[o|e|m]: 0.01 x (E^0.34 + O^0.2) x (1 + M / 1.2 (E + O + M))
 * a cycle (Product.ts:118-124). Infinity when the office makes nothing.
 */
export function developmentMinutesLeft(by, progress, lift = { operationsLift: 1, engineerLift: 1, managementLift: 1 }) {
  const operations = numberOrZero(by.Operations) * lift.operationsLift;
  const engineers = numberOrZero(by.Engineer) * lift.engineerLift;
  const management = numberOrZero(by.Management) * lift.managementLift;
  let perCycle = 0;
  if (operations + engineers + management > 0) {
    perCycle = (Math.pow(engineers, 0.34) + Math.pow(operations, 0.2)) * (1 + management / (1.2 * (operations + engineers + management)));
  }
  if (perCycle > 0) {
    return ((100 - progress) / (0.01 * perCycle)) * (CORP_CYCLE_SECONDS / 60);
  }
  return Infinity;
}

// each job's weights on [int, cha, exp, cre, eff] (OfficeSpace.ts:150-162), and the stat each upgrade lifts by a tenth
// a level (Corporation.ts:456-470, the table's benefit 0.1); the Office API gives no stat averages, so hires' 75
const JOB_W = { operationsLift: [0.6, 0.1, 1, 0.5, 1], engineerLift: [1, 0.1, 1.5, 0, 1], managementLift: [0, 2, 1, 0.2, 0.7] };

function dotProduct(weights, stats) {
  let total = 0;
  for (let i = 0; i < weights.length; i++) {
    total = total + weights[i] * stats[i];
  }
  return total;
}

/** Each job's output ratio when upgrade `stat` gets `extraLevels` more levels over `levels`. -> {o, e, m} */
export function statLift(levels, exp, stat, extraLevels) {
  function statsWithExtra(extra) {
    return jobStats({ ...levels, [stat]: numberOrZero(levels[stat]) + extra }, exp);
  }
  const statsNow = statsWithExtra(0);
  const statsLater = statsWithExtra(extraLevels);
  const result = {};
  for (const [job, weights] of Object.entries(JOB_W)) {
    result[job] = dotProduct(weights, statsLater) / dotProduct(weights, statsNow);
  }
  return result;
}

/** The five job inputs [int, cha, exp, cre, eff] as the game weighs them: hires' 75 x the upgrade mult, exp as is (OfficeSpace.ts:138-162). */
export function jobStats(levels, exp) {
  const upgrades = [UPGRADE_NAMES.neural, UPGRADE_NAMES.speech, null, UPGRADE_NAMES.nootropic, UPGRADE_NAMES.focus];
  return upgrades.map((upgrade) => {
    if (!upgrade) {
      return exp;
    }
    return 75 * (1 + 0.1 * numberOrZero(valueOrIfFalsy(levels, {})[upgrade]));
  });
}

/** A division's job inputs from the pass's levels and its offices' mean experience a seat (research.js studyGain `at.stats`). */
export function divisionStats(ctx, name) {
  const offices = Object.values(valueOrIfFalsy(valueOrIfFalsy(valueOrIfFalsy(ctx.divisions, {})[name], {}).offices, {}));
  let employees = 0;
  for (const office of offices) {
    employees = employees + numberOrZero(office.numEmployees);
  }
  let levels = {};
  if (ctx.levels) {
    levels = ctx.levels;
  } else if (valueOrIfFalsy(ctx.shop, {}).upgrades) {
    levels = ctx.shop.upgrades;
  }
  let experience = 75;
  if (employees > 0) {
    let totalExperience = 0;
    for (const office of offices) {
      totalExperience = totalExperience + numberOrZero(office.totalExperience);
    }
    experience = totalExperience / employees;
  }
  return jobStats(levels, experience);
}

/**
 * While private with no product finished, the developing product with the fewest minutes left in its division's main
 * office: {ownerDivision, name, office, by (its employeeProductionByJob), progress, minutesLeft, minuteValue, levels (the snapshot's), exp}, else
 * null. Once a pass, on ctx.
 */
export function leadProduct(ctx) {
  if (ctx.lead !== undefined) {
    return ctx.lead;
  }
  ctx.lead = null;
  if (valueOrIfFalsy(ctx.corporationInfo, {}).public === true) {
    return null;
  }
  let best = null;
  for (const [divisionName, division] of Object.entries(valueOrIfFalsy(ctx.divisions, {}))) {
    const office = valueOrIfFalsy(division.offices, {})[ctx.mainCity];
    let by = {};
    if (office && office.employeeProductionByJob) {
      by = office.employeeProductionByJob;
    }
    for (const [name, product] of Object.entries(valueOrIfFalsy(division.products, {}))) {
      const progress = numberOrZero(product.developmentProgress);
      if (progress >= 100) {
        return null; // a product is finished: pricing goes back to revenue
      }
      const minutesLeft = developmentMinutesLeft(by, progress);
      if (minutesLeft < Infinity && (!best || minutesLeft < best.minutesLeft)) {
        best = {
          ownerDivision: divisionName,
          name,
          office,
          by,
          progress,
          minutesLeft,
        };
      }
    }
  }
  if (!best) {
    return null;
  }
  const exp = numberOrZero(best.office.totalExperience) / Math.max(1, numberOrZero(best.office.numEmployees));
  best.minuteValue = developmentMinuteValue(paidInMoney(valueOrIfFalsy(ctx.lobeMemory, {})));
  best.levels = valueOrIfFalsy(valueOrIfFalsy(ctx.shop, {}).upgrades, {});
  best.exp = exp;
  ctx.lead = best;
  return best;
}

/** Dollars the lead's development gains when its office's output lift goes from `from` to `to` ({o, e, m} each). */
export function developmentGain(lead, from, to) {
  const minutesBefore = developmentMinutesLeft(lead.by, lead.progress, from);
  const minutesAfter = developmentMinutesLeft(lead.by, lead.progress, to);
  return (minutesBefore - minutesAfter) * lead.minuteValue;
}

/** The same lift on every job. */
export function evenLift(ratio) {
  return { operationsLift: ratio, engineerLift: ratio, managementLift: ratio };
}

/** Record a division's developing product progress for productDevelopmentHours. */
export function recordDevelopment(mem, name, product, now) {
  if (!mem || !product || !Number.isFinite(now)) {
    return;
  }
  mem.devSeen = valueOrIfFalsy(mem.devSeen, {});
  const seen = mem.devSeen;
  mem.devRate = valueOrIfFalsy(mem.devRate, {});
  const rate = mem.devRate;
  const progress = numberOrZero(product.developmentProgress);
  const previous = seen[name];
  if (previous && previous.product === product.name && now > previous.at && progress > previous.progressSeen) {
    rate[name] = ((progress - previous.progressSeen) / (now - previous.at)) * 3.6e6;
  }
  seen[name] = { product: product.name, progressSeen: progress, at: now };
}
