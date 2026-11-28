// plan/corp/welfare.js: tea, parties and interns, each priced in the office's revenue. Pure, 0 GB.
// The game takes tea and parties straight out of funds (Actions.ts:403-423), never through `expenses`, so the
// profit we read never sees them.
// Office mechanics (OfficeSpace.ts:77-111): from 9 employees energy and morale scale by
// performanceMultiplier = 1 + 0.002 x min(1/9, interns/n - 1/9) x 9 a cycle (0.998 with no interns, 1 at one intern in nine),
// under 9 by 1.002; a flat ~0.001 a cycle comes off either way. Tea adds +2 energy; a party of p a head multiplies
// morale by 1 + p/10e6 and adds (mult - 1) x 10. Output goes with (morale x energy)^elasticity (OfficeSpace.ts:142).

import { CORP_CYCLE_SECONDS } from "/plan/corp/data.js";
import { numberOrIfFalsy, numberOrZero, valueOrIfFalsy } from "/core/helpers.js";


/** performanceMultiplier a cycle for an office of n with `interns` (the game's, without the losing-while-broke penalty). */
export function performanceMultiplier(employees, interns) {
  if (employees < 9) {
    return 1.002;
  }
  return 1 + 0.002 * Math.min(1 / 9, interns / employees - 1 / 9) * 9;
}

/** Cycles a lift of the office's level keeps, summed: the gap between the paths shrinks by performanceMultiplier a cycle. */
function liftCycles(keepRate, horizonCycles) {
  const cycles = Math.max(0, horizonCycles);
  if (keepRate >= 1) {
    return cycles;
  }
  return (1 - Math.pow(keepRate, cycles)) / (1 - keepRate);
}

/**
 * A lift of `added` on a level (energy or morale) in an office earning revenuePerSecond, over the hours left: revenue a
 * second x elasticity x added / level, kept for the summed cycles. -> dollars.
 */
function liftValue(revenuePerSecond, elasticity, level, added, keepRate, horizonSeconds) {
  if (!(revenuePerSecond > 0) || !(added > 0) || !(level > 0)) {
    return 0;
  }
  return revenuePerSecond * elasticity * (added / level) * liftCycles(keepRate, horizonSeconds / CORP_CYCLE_SECONDS) * CORP_CYCLE_SECONDS;
}

/** The performanceMultiplier of an office from its employee count and intern seats. */
function officePerfMult(office, employees) {
  const interns = numberOrZero(valueOrIfFalsy(office.employeeJobs, {}).Intern);
  return performanceMultiplier(employees, interns);
}

/** Tea for this office pays: +2 energy (capped at max) worth more than teaCost x n. -> {cost, value, lift: the level after over before}. */
export function teaQuote(office, revenuePerSecond, elasticity, horizonSeconds, teaCost) {
  const employees = numberOrZero(office.numEmployees);
  const energy = numberOrZero(office.avgEnergy);
  const maxEnergy = numberOrIfFalsy(office.maxEnergy, 100);
  const cost = teaCost * employees;
  const added = Math.min(2, maxEnergy - energy);
  const value = liftValue(
    revenuePerSecond,
    elasticity,
    energy,
    added,
    officePerfMult(office, employees),
    horizonSeconds,
  );
  let lift = 1;
  if (energy > 0) {
    lift = (energy + added) / energy;
  }
  return { cost, value, lift };
}

/** A party of `perHead` a head pays: the morale it adds worth more than perHead x n. -> {cost, value, lift: the level after over before}. */
export function partyQuote(office, revenuePerSecond, elasticity, horizonSeconds, perHead) {
  const employees = numberOrZero(office.numEmployees);
  const morale = numberOrZero(office.avgMorale);
  const maxMorale = numberOrIfFalsy(office.maxMorale, 100);
  const mult = 1 + perHead / 10e6;
  const added = Math.min(maxMorale, (morale + (mult - 1) * 10) * mult) - morale;
  const cost = perHead * employees;
  const value = liftValue(
    revenuePerSecond,
    elasticity,
    morale,
    added,
    officePerfMult(office, employees),
    horizonSeconds,
  );
  let lift = 1;
  if (morale > 0) {
    lift = (morale + added) / morale;
  }
  return { cost, value, lift };
}

/**
 * Interns for an office of n: one in nine stops the 0.2% decay (performanceMultiplier 1). They pay when the output those seats
 * would make is worth less than holding energy and morale up without them: 0.2% of each level a cycle at tea's
 * $teaCost a head for +2 and a party's ~+5.5 for $500k a head. lostPerS: what a ninth of the seats as interns costs
 * a second (the caller's). -> seats to give interns (0 under 9).
 */
export function internSeats(employees, lostPerS, teaCost) {
  if (employees < 9) {
    return 0;
  }
  const seats = Math.ceil(employees / 9);
  const lost = Math.max(0, lostPerS);
  const decay = 0.002 * 100; // a level's loss a cycle near the cap, both levels
  const keepCost = (employees * (teaCost * (decay / 2) + 500e3 * (decay / 5.5))) / CORP_CYCLE_SECONDS;
  if (lost < keepCost) {
    return seats;
  }
  return 0;
}

/** Move `interns` seats into Intern from the biggest jobs; the plan keeps its total. */
export function withInterns(plan, interns, internJob) {
  const out = { ...plan };
  for (let left = interns; left > 0; left -= 1) {
    const jobsWithSeats = Object.entries(out).filter(([job, count]) => job !== internJob && count > 0);
    jobsWithSeats.sort((one, other) => other[1] - one[1]);
    const biggest = valueOrIfFalsy(jobsWithSeats[0], []);
    const job = biggest[0];
    if (!job) {
      break;
    }
    out[job] -= 1;
    out[internJob] = valueOrIfFalsy(out[internJob], 0) + 1;
  }
  return out;
}
