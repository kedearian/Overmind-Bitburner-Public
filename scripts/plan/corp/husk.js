// plan/corp/husk.js: empty divisions held only for valuation. Each owned office and
// warehouse multiplies the corp's valuation by 1.008 (Corporation.ts:208-217), so a division with six cities and
// six warehouses lifts private offers and the public share price x1.1 for its open, city and warehouse fees. A husk
// hires no one, buys nothing, sells nothing: every other planner skips a husk by its name (isHusk). Pure, 0 GB.

import { CITIES, DIVISION_NAMES, divisionAge, maxDivisions, isLab, officeOpenCost, warehouseOpenCost } from "/plan/corp/data.js";
import { numberOrIfFalsy, valueOrIfFalsy } from "/core/helpers.js";

// themed husk names, never a numbered "-2"; the prefix still marks husks a save already holds
const HUSK_NAMES = valueOrIfFalsy(DIVISION_NAMES.Restaurant, []);

/** Is this division a husk (a themed husk name, or the legacy prefix)? */
export function isHusk(name, cfg) {
  if (!name) {
    return false;
  }
  if (HUSK_NAMES.includes(String(name))) {
    return true;
  }
  let prefix = "Husk";
  if (cfg && cfg.husk_prefix) {
    prefix = cfg.husk_prefix;
  }
  return String(name).startsWith(String(prefix));
}

/** The husk names, in build order, up to husk_divisions. */
export function huskNames(cfg) {
  let huskCount = 0;
  if (cfg) {
    huskCount = numberOrIfFalsy(cfg.husk_divisions, 0);
  }
  return HUSK_NAMES.slice(0, Math.max(0, huskCount));
}

export const HUSK_VALUATION_STEP = 1.0079741; // valuation x a step: an office or a warehouse (Corporation.ts:208-217); 12 steps x1.1

/** 1 when the value is set (not null or undefined), else 0. */
function countIfSet(value) {
  if (value !== null && value !== undefined) {
    return 1;
  }
  return 0;
}

/** Offices plus warehouses in report rows: each row is [city, staff, size, morale, energy, used, size]. */
function countReportSites(siteRows) {
  let rows = [];
  if (Array.isArray(siteRows)) {
    rows = siteRows;
  }
  let total = 0;
  for (const row of rows) {
    total = total + countIfSet(row[2]) + countIfSet(row[6]);
  }
  return total;
}

/** Offices plus warehouses of the husks: report rows (sites: [city, staff, size, morale, energy, used, size]) or snapshot divisions by name. */
export function huskSites(divs, cfg) {
  let list;
  if (Array.isArray(divs)) {
    list = divs;
  } else {
    list = [];
    for (const [name, division] of Object.entries(valueOrIfFalsy(divs, {}))) {
      list.push({ name, divisionData: division });
    }
  }
  const huskRows = list.filter((row) => row && isHusk(row.name, cfg));
  let total = 0;
  for (const row of huskRows) {
    let rowSites;
    if (row.divisionData) {
      const officeCount = Object.keys(valueOrIfFalsy(row.divisionData.offices, {})).length;
      const warehouseCount = Object.values(valueOrIfFalsy(row.divisionData.warehouses, {})).filter(Boolean).length;
      rowSites = officeCount + warehouseCount;
    } else {
      rowSites = countReportSites(row.sites);
    }
    total = total + rowSites;
  }
  return total;
}

/** The offer without the husks' lift: offer / 1.1^(sites / 12). Floors and targets read this one. */
export function offerWithoutHusks(offer, sites) {
  const offerAmount = numberOrIfFalsy(offer, 0);
  const siteCount = Math.max(0, numberOrIfFalsy(sites, 0));
  return offerAmount / Math.pow(HUSK_VALUATION_STEP, siteCount);
}

/**
 * Does the rest of a husk lift the offer more than it costs? Its `steps` offices and
 * warehouses lift the valuation by (HUSK_VALUATION_STEP^steps - 1) x valuation, 0.1 x valuation for a whole husk; its price leaves
 * funds, cost / 3 of the valuation (Corporation.ts:198-223). No offer read yet: unknown, no husk.
 */
export function huskPays(ctx, cost, steps) {
  const corp = valueOrIfFalsy(ctx.corporationInfo, {});
  const snapshot = valueOrIfFalsy(ctx.snap, {});
  const offer = valueOrIfFalsy(snapshot.offer, {});
  if (!(Number(offer.funds) > 0)) {
    return false;
  }
  const valuation = Math.max(0, numberOrIfFalsy(corp.valuation, 0));
  return (Math.pow(HUSK_VALUATION_STEP, steps) - 1) * valuation > cost / 3;
}

/** The husks the corp holds, oldest first (place in the themed list, else the trailing number). */
export function husksOf(divisions, cfg) {
  const husks = Object.keys(divisions).filter((name) => isHusk(name, cfg));
  husks.sort(oldestHuskFirst);
  return husks;
}

/** Sort order for husks: by age, then by name. */
function oldestHuskFirst(first, second) {
  const ageGap = divisionAge(first, "Restaurant") - divisionAge(second, "Restaurant");
  if (ageGap) {
    return ageGap;
  }
  return first.localeCompare(second);
}

/**
 * From husk_from_round, last in the pass and from budgetLeft (what the setup's owed money leaves, boosts included),
 * nothing the round wants short, and only when the husk's steps lift the offer more than its price takes out, build
 * the next husk step: open the division, then each city's office and warehouse, one husk at a time.
 */
export function huskSection(ctx) {
  const { configuration: cfg, divisions, corpConstants: corpConstants, table } = ctx;
  const divisionCap = maxDivisions(cfg);
  const mem = valueOrIfFalsy(ctx.lobeMemory, {});

  function shedDivision(divisionName, reason) {
    mem.shopDirty = true;
    ctx.add(
      "shed",
      "shed",
      [divisionName],
      0,
      reason,
    );
  }

  // a husk stays (no staff, no upkeep, it holds the valuation) until a wanted division claims its slot, then the oldest
  // goes, one a pass. Private too, outside the offer's window and a strike
  // a wanted division never waits on a Diner (Restaurant). At the cap, or once the game refused a
  // new division (lobe/corp.js shedDiner), one Diner goes a pass, a husk first, and the expand retries
  const claim = ctx.wanted.find((want) => !divisions[want.name]);
  const refused = Boolean(mem.shedDiner);
  delete mem.shedDiner;
  let sellADiner = refused;
  if (!sellADiner && claim && Object.keys(divisions).length >= divisionCap) {
    sellADiner = true;
  }
  if (sellADiner) {
    const diners = Object.keys(divisions).filter((name) => /^Diner/.test(name) && !ctx.wanted.some((want) => want.name === name));
    let diner = diners.find((name) => husksOf(divisions, cfg).includes(name));
    if (!diner) {
      diner = diners[0];
    }
    if (diner) {
      let reason;
      if (refused) {
        reason = "the game refused a new division at its cap";
      } else {
        reason = `every slot is taken and ${claim.name} is wanted`;
      }
      shedDivision(diner, `${diner} sold: ${reason}`);
      return;
    }
  }

  // a feeder's feeder past its ratio goes, the newest first, one a pass: its slot is a product feeder's
  let feederIndustries = [];
  if (ctx.feederCap) {
    // one Software at most
    const builtFeeders = ctx.wanted.filter((want) => divisions[want.name] && (!want.data.makesProducts || want.industry === "Software"));
    feederIndustries = new Set(builtFeeders.map((want) => want.industry));
  }
  for (const industryName of feederIndustries) {
    const ownWanted = ctx.wanted.filter((want) => want.industry === industryName && divisions[want.name] && !isLab(ctx, want.name));
    const ownNames = ownWanted.map((want) => want.name);
    ownNames.sort((first, second) => divisionAge(second, industryName) - divisionAge(first, industryName));
    // the two oldest (the main and its research division) never go: labs is this pass's pick
    if (ownNames.length > ctx.feederCap(industryName)) {
      let keepAtLeast = 2;
      if (industryName === "Software") {
        keepAtLeast = 1;
      }
      if (ownNames.length > keepAtLeast) {
        shedDivision(ownNames[0], `${ownNames[0]} sold: ${ownNames.length} ${industryName} divisions, its ratio is ${ctx.feederCap(industryName)}`);
        return;
      }
    }
  }

  const oldestHusk = husksOf(divisions, cfg)[0];
  let slotIsFree = false;
  if (ctx.corporationInfo) {
    if (ctx.corporationInfo.public) {
      slotIsFree = true;
    } else if (!ctx.offerHush && !ctx.snipeSkip) {
      slotIsFree = true;
    }
  }
  if (oldestHusk && claim && slotIsFree && Object.keys(divisions).length >= divisionCap) {
    shedDivision(oldestHusk, `${oldestHusk} gives its slot to ${claim.name}: every slot is taken, and a real division lifts the valuation as much and earns`);
    return;
  }
  if (ctx.corporationInfo && ctx.corporationInfo.public) {
    return; // a public corp's Diner sale: plan/corp/diner.js, after this section
  }

  const names = huskNames(cfg);
  if (!names.length) {
    return;
  }
  if (ctx.offerHush) {
    return;
  }
  if (ctx.snipeSkip) {
    return;
  }
  if (ctx.round < numberOrIfFalsy(cfg.husk_from_round, 3)) {
    return;
  }
  if (ctx.missingSetup.length) {
    return;
  }
  const industry = String(valueOrIfFalsy(cfg.husk_industry, "Restaurant"));
  let data = null;
  if (table && table.industries) {
    data = table.industries[industry];
  }
  if (!data) {
    return;
  }
  const officePrice = officeOpenCost(corpConstants);
  const warehousePrice = warehouseOpenCost(corpConstants);
  for (const name of names) {
    const division = divisions[name];
    let builtCities = [];
    if (division && division.cities) {
      builtCities = division.cities;
    }
    // a new division comes with its Sector-12 office and warehouse (Division.ts:92-100)
    let officesLeft;
    let warehousesLeft;
    let openPrice;
    if (division) {
      officesLeft = CITIES.length - builtCities.length;
      const builtWarehouses = builtCities.filter((city) => division.warehouses && division.warehouses[city]);
      warehousesLeft = CITIES.length - builtWarehouses.length;
      openPrice = 0;
    } else {
      officesLeft = CITIES.length - 1;
      warehousesLeft = CITIES.length - 1;
      openPrice = numberOrIfFalsy(data.startingCost, Infinity);
    }
    const rest = openPrice + officesLeft * officePrice + warehousesLeft * warehousePrice;
    if (rest > 0) {
      if (!huskPays(ctx, rest, officesLeft + warehousesLeft)) {
        return;
      }
    }
    if (!division) {
      // a division setup opens this pass counts
      const openingThisPass = ctx.out.filter((action) => action.operationName === "industry").length;
      if (Object.keys(divisions).length + openingThisPass >= divisionCap) {
        return;
      }
      if (ctx.budgetLeft() < rest) {
        return;
      }
      ctx.add(
        "expand",
        "industry",
        [industry, name],
        data.startingCost,
        `${name}, an empty ${industry} division: six offices and six warehouses lift the valuation x1.1`,
      );
      ctx.spend(data.startingCost);
      return; // its cities follow next pass, once the game holds it
    }
    for (const city of CITIES) {
      const cityList = valueOrIfFalsy(division.cities, []);
      if (!cityList.includes(city)) {
        if (ctx.budgetLeft() < officePrice + warehousePrice) {
          return;
        }
        ctx.add(
          "expand",
          "city",
          [name, city],
          officePrice,
          `${name} opens ${city}: an office is +0.8% valuation`,
        );
        ctx.spend(officePrice);
      }
      if (!division.warehouses || !division.warehouses[city]) {
        if (ctx.budgetLeft() < warehousePrice) {
          return;
        }
        ctx.add(
          "warehouse",
          "buyWarehouse",
          [name, city],
          warehousePrice,
          `${name} ${city} warehouse: +0.8% valuation`,
        );
        ctx.spend(warehousePrice);
      }
    }
  }
}
