// plan/corp/money.js: the output share of storage, dividends, and the stall way out.
// Transcribed from Corporation.ts / Actions.ts at v3.0.1. Pure, 0 GB.

import { moneyInWords, UNLOCK_NAMES, CITIES, isLab, officeOpenCost, warehouseOpenCost } from "/plan/corp/data.js";
import { isHusk } from "/plan/corp/husk.js";
import { cycleDividendAt, tributeFromSoftcap } from "/plan/corp/payout.js";
import { fieldIfTruthy as fieldOf, numberOrIfFalsy, objectOrEmptyIfFalsy } from "/core/helpers.js";

/**
 * The share of every warehouse no buyer may fill: room for the division's own output (a full
 * warehouse makes nothing). A flat share, not sized to production.
 */
export function outputFraction(cfg) {
  const fraction = Number(fieldOf(cfg, "output_storage_fraction"));
  if (Number.isFinite(fraction) && fraction >= 0 && fraction < 1) {
    return fraction;
  }
  return 0.2;
}

/** getCycleDividends: what one ten-second cycle pays us, the tribute from the node's softcap and the pair owned. */
export function cycleDividend(profit, rate, owned, total, softcap = 1, unlocks = {}) {
  let tribute = tributeFromSoftcap(softcap);
  if (unlocks && unlocks[UNLOCK_NAMES.shadyAccounting]) {
    tribute -= 0.05;
  }
  if (unlocks && unlocks[UNLOCK_NAMES.government]) {
    tribute -= 0.1;
  }
  return cycleDividendAt(
    profit,
    rate,
    owned,
    total,
    tribute,
  );
}

/** A minutes setting from the config, or the fallback when it is not a number. */
function minutesOrIfNotFinite(setting, fallback) {
  const minutes = Number(setting);
  if (Number.isFinite(minutes)) {
    return minutes;
  }
  return fallback;
}

/**
 * The way out of a stall: which division to sell, or a note. Funds under zero: the game
 * refuses tea and parties, energy and morale sink to 10, nothing is made, salaries dig deeper
 * (e.g. -$3.5b with revenue $0). Selling a division pays half its build cost with no funds
 * needed. Narrow rule: stalled stall_minutes, never the last of its
 * industry, the fewest seats first, stall_shed_gap_minutes between sales.
 */
export function stallRemedy(info) {
  const { snap, configuration: cfg, table, lobeMemory: mem, now } = info;
  const corp = objectOrEmptyIfFalsy(fieldOf(snap, "corp"));
  const constants = objectOrEmptyIfFalsy(fieldOf(table, "constants"));
  const funds = numberOrIfFalsy(corp.funds, 0);
  const profit = numberOrIfFalsy(corp.revenue, 0) - numberOrIfFalsy(corp.expenses, 0);
  if (!(funds < 0 && profit <= 0)) {
    mem.stallSince = 0;
    return null;
  }
  if (!mem.stallSince) {
    let startedAt = now;
    if (!startedAt) {
      startedAt = 1;
    }
    mem.stallSince = startedAt;
  }
  const waitMs = Math.max(0, minutesOrIfNotFinite(cfg.stall_minutes, 5)) * 60e3;
  const since = now - Number(mem.stallSince);
  if (since < waitMs) {
    const minutesLeft = Math.ceil((waitMs - since) / 60e3);
    return { note: `the corporation is stalled: funds under zero and no profit. A division is sold in ${minutesLeft} minute(s) if that does not change` };
  }
  const gapMs = Math.max(0, minutesOrIfNotFinite(cfg.stall_shed_gap_minutes, 10)) * 60e3;
  if (mem.shedAt && now - Number(mem.shedAt) < gapMs) {
    const minutesLeft = Math.ceil((gapMs - (now - Number(mem.shedAt))) / 60e3);
    return { note: `the corporation is stalled, and the last division sale has ${minutesLeft} more minute(s) to work` };
  }
  const divisions = Object.entries(objectOrEmptyIfFalsy(fieldOf(snap, "divisions")));
  const perIndustry = {};
  for (const [, division] of divisions) {
    perIndustry[division.industry] = numberOrIfFalsy(perIndustry[division.industry], 0) + 1;
  }
  function isResearchDivision(name) {
    return isLab({ labs: fieldOf(mem, "labs") }, name);
  }
  // earners per industry: the last earner is never spare, so beside its research division the lab is the one sold
  const earners = {};
  for (const [name, division] of divisions) {
    if (!isResearchDivision(name)) {
      earners[division.industry] = numberOrIfFalsy(earners[division.industry], 0) + 1;
    }
  }
  const office = officeOpenCost(constants);
  const warehouse = warehouseOpenCost(constants);
  // a husk earns nothing, so it goes first and whatever its count
  function isSpare(name, division) {
    if (isHusk(name, cfg)) {
      return true;
    }
    if (!(perIndustry[division.industry] > 1)) {
      return false;
    }
    if (isResearchDivision(name)) {
      return true;
    }
    return earners[division.industry] > 1;
  }
  const spare = [];
  for (const [name, division] of divisions) {
    if (!isSpare(name, division)) {
      continue;
    }
    const cities = Object.keys(objectOrEmptyIfFalsy(division.offices));
    let seats = 0;
    for (const city of cities) {
      seats = seats + numberOrIfFalsy(division.offices[city].size, 0);
    }
    const industries = objectOrEmptyIfFalsy(fieldOf(table, "industries"));
    let pays = numberOrIfFalsy(fieldOf(industries[division.industry], "startingCost"), 0);
    for (const city of cities) {
      if (city === CITIES[0]) {
        continue;
      }
      let warehouseCost = 0;
      if (objectOrEmptyIfFalsy(division.warehouses)[city]) {
        warehouseCost = warehouse;
      }
      pays += office + warehouseCost;
    }
    spare.push({
      name,
      industry: division.industry,
      seats,
      pays: pays / 2,
    });
  }
  // a research division (plan/corp/lab.js, mem.labs) goes last: its sale throws away the points it banks for the industry
  spare.sort((first, second) => {
    const byHusk = Number(isHusk(second.name, cfg)) - Number(isHusk(first.name, cfg));
    if (byHusk) {
      return byHusk;
    }
    const byLab = Number(isResearchDivision(first.name)) - Number(isResearchDivision(second.name));
    if (byLab) {
      return byLab;
    }
    const bySeats = first.seats - second.seats;
    if (bySeats) {
      return bySeats;
    }
    return first.pays - second.pays;
  });
  if (!spare.length) {
    return { note: "the corporation is stalled, and every division is the last of its industry, so none is sold" };
  }
  const pick = spare[0];
  const minutes = Math.round(since / 60e3);
  return {
    shed: pick.name,
    pays: pick.pays,
    why: `${pick.name} is sold for ${moneyInWords(pick.pays)}: the funds are ${moneyInWords(funds)} with no profit for ${minutes} minutes, so the game refuses tea and parties and nothing is made. It is the ${pick.industry} division with the fewest seats (${pick.seats})`,
  };
}
