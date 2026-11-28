// plan/corp/diner.js: a public corp sells a Diner (Restaurant) division when the sale grows the product division more than
// the Diner earns. Divisions only, never shares. The private side's Diner rule (a slot) is husk.js's. Pure, 0 GB.

import { officeOpenCost, warehouseOpenCost } from "/plan/corp/data.js";
import { isHusk, husksOf, HUSK_VALUATION_STEP } from "/plan/corp/husk.js";
import { numberOrZero, valueOrIfFalsy } from "/core/helpers.js";

const BRIBE_DOOR = 100e12; // corpConstants.bribeThreshold (Constants.ts:61): under it the corp bribes nothing (Actions.ts:644)

/** What the game pays for a division sold: half its build, Sector-12's office and warehouse free (Division.ts:139 calculateRecoupableValue, Actions.ts removeDivision). */
export function recoupValue(division, ctx) {
  let industries = {};
  if (ctx.table && ctx.table.industries) {
    industries = ctx.table.industries;
  }
  let industryName = "Restaurant";
  if (division && division.industry) {
    industryName = division.industry;
  } else if (ctx.configuration && ctx.configuration.husk_industry) {
    industryName = ctx.configuration.husk_industry;
  }
  const industryData = valueOrIfFalsy(industries[industryName], {});
  let cities = [];
  if (division && division.cities) {
    cities = division.cities;
  }
  const otherCities = cities.filter((city) => city !== "Sector-12");
  const startingCost = numberOrZero(industryData.startingCost);
  const officesCost = otherCities.length * officeOpenCost(ctx.corpConstants);
  const citiesWithWarehouse = otherCities.filter((city) => division.warehouses && division.warehouses[city]);
  const warehousesCost = citiesWithWarehouse.length * warehouseOpenCost(ctx.corpConstants);
  return (startingCost + officesCost + warehousesCost) / 2;
}

/** True for a wanted product division that is open, not a Diner and not a husk. */
function isProductDivision(want, divisions, cfg) {
  if (!want || !want.data || !want.data.makesProducts) {
    return false;
  }
  if (!divisions[want.name]) {
    return false;
  }
  if (/^Diner/.test(want.name)) {
    return false;
  }
  return !isHusk(want.name, cfg);
}

/**
 * The Diner to sell this pass: what the sale returns plus the costs it stops, over the horizon, beat the Diner's own profit
 * over it. The money is counted dollar for dollar (a floor; a profit-lifting step returns more, price its yield if
 * the floor ever holds a sale back). Only a public corp short of funds (under an hour of its profit: it spends what it earns)
 * with a product division open to grow; never an earning product Diner; never a husk whose lift holds
 * the valuation over the bribe door. No horizon: an earning Diner is never sold. -> {name, why} | null, husks first.
 */
export function dinerSale(ctx) {
  const corp = valueOrIfFalsy(ctx.corporationInfo, {});
  const divisions = valueOrIfFalsy(ctx.divisions, {});
  const profit = numberOrZero(corp.revenue) - numberOrZero(corp.expenses);
  const funds = Number(corp.funds);
  if (corp.public !== true) {
    return null;
  }
  if (!(profit > 0)) {
    return null;
  }
  if (!Number.isFinite(funds)) {
    return null;
  }
  if (funds >= 3600 * profit) {
    return null;
  }
  const wanted = valueOrIfFalsy(ctx.wanted, []);
  if (!wanted.some((want) => isProductDivision(want, divisions, ctx.configuration))) {
    return null;
  }

  let horizonSeconds = Infinity;
  if (Number(ctx.hoursLeft) > 0) {
    horizonSeconds = ctx.hoursLeft * 3600;
  }
  function overHorizon(perSecond) {
    if (perSecond > 0) {
      return perSecond * horizonSeconds;
    }
    return 0;
  }
  const valuation = numberOrZero(corp.valuation);

  const husks = husksOf(divisions, ctx.configuration);
  const diners = Object.keys(divisions).filter((name) => /^Diner/.test(name));
  const candidates = [...new Set([...husks, ...diners])];
  for (const name of candidates) {
    const division = valueOrIfFalsy(divisions[name], {});
    const revenue = numberOrZero(division.lastCycleRevenue);
    const cost = numberOrZero(division.lastCycleExpenses);
    const officeCount = valueOrIfFalsy(division.cities, []).length;
    const warehouseCount = Object.values(valueOrIfFalsy(division.warehouses, {})).filter(Boolean).length;
    const sites = officeCount + warehouseCount;
    if (valuation >= BRIBE_DOOR && valuation / Math.pow(HUSK_VALUATION_STEP, sites) < BRIBE_DOOR) {
      continue;
    }
    const moneyBack = recoupValue(division, ctx);
    const gain = moneyBack + overHorizon(cost);
    const ownProfit = overHorizon(revenue - cost);
    if (gain > ownProfit) {
      const back = (moneyBack / 1e9).toFixed(1);
      const costs = (cost / 1e6).toFixed(1);
      const own = ((revenue - cost) / 1e6).toFixed(1);
      const fundsText = (funds / 1e9).toFixed(1);
      const why = `${name} sold: $${back}b back and $${costs}m/s of costs grow the products more than its $${own}m/s (funds $${fundsText}b under an hour of profit)`;
      return { name, why };
    }
  }
  return null;
}

/** After huskSection: one division sold a pass at most (a husk that gave its slot this pass is the pass's sale). */
export function dinerSection(ctx) {
  const alreadySold = ctx.out.some((action) => action.operationName === "shed");
  if (alreadySold) {
    return;
  }
  const sale = dinerSale(ctx);
  if (!sale) {
    return;
  }
  if (ctx.lobeMemory) {
    ctx.lobeMemory.shopDirty = true;
  }
  ctx.add(
    "shed",
    "shed",
    [sale.name],
    0,
    sale.why,
  );
}
