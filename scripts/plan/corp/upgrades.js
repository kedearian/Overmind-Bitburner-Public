// plan/corp/upgrades.js: what a corporation upgrade level is worth, as a share of the corp's revenue
// (plan/corp/allocate.js buys it by value per dollar). An upgrade's multiplier is 1 + benefit x level
// (Corporation.ts:444-476), so the next level adds benefit / (1 + benefit x level) of it. Employee output by job is a
// weighted sum of the stats (OfficeSpace.ts:148-163): with equal stats, the main office's management-heavy split
// (plan/corp/jobs.js) draws its output from the stats in the MAIN shares below, a producing office's from PRODUCE. A
// product's worth goes with about the square of its office output (rating^1.325 x quality^0.65, both linear in it),
// and its revenue with sqrt of production (TA.II). Pure, 0 GB.

import { numberOrIfFalsy, numberOrZero, valueOrIfFalsy } from "/core/helpers.js";

// stat -> share of an office's output, from OfficeSpace.ts:148-163 at equal stats and exp (derived, rounded)
const MAIN = {
  charismaShare: 0.32,
  intelligenceShare: 0.12,
  creativityShare: 0.04,
  efficiencyShare: 0.21,
};
const PRODUCE = {
  charismaShare: 0.13,
  intelligenceShare: 0.2,
  creativityShare: 0.08,
  efficiencyShare: 0.22,
};
const STAT = {
  "Speech Processor Implants": "charismaShare",
  "Neural Accelerators": "intelligenceShare",
  "Nuoptimal Nootropic Injector Implants": "creativityShare",
  FocusWires: "efficiencyShare",
};
const INSIGHT_GAIN = 0.002; // a Project Insight level: research +5%

/**
 * The share of revenue the next level adds at `level`, given productShare = the product divisions' share of revenue and
 * materialWorth = what more material output is worth as a share of revenue (sellWorth; 1 - productShare when unknown).
 * SalesBots sell, not make.
 */
export function upgradeGain(name, info, productShare, level = 0, materialWorth = null) {
  let baseBenefit = 0;
  if (info) {
    baseBenefit = numberOrZero(info.benefit);
  }
  const benefit = baseBenefit / (1 + baseBenefit * Math.max(0, numberOrZero(level)));
  const productPart = Math.max(0, Math.min(1, numberOrZero(productShare)));
  let made = 1 - productPart;
  if (Number.isFinite(materialWorth)) {
    made = Math.max(0, materialWorth);
  }
  if (name === "Smart Factories") {
    return productPart * (Math.sqrt(1 + benefit) - 1) + made * benefit;
  }
  // materials too: TA.II and our taPrice set price = mp + markupLimit x sqrt(salesMult x .../sold) (Division.ts:354-377),
  // so the bots lift only the markup, by sqrt
  if (name === "ABC SalesBots") {
    return Math.sqrt(1 + benefit) - 1;
  }
  if (STAT[name]) {
    return productPart * 2 * MAIN[STAT[name]] * benefit + made * PRODUCE[STAT[name]] * benefit;
  }
  // Smart Storage is priced on the boosts it holds (plan/corp/storage.js)
  if (name === "Project Insight") {
    return (INSIGHT_GAIN * benefit) / Math.max(1e-9, baseBenefit);
  }
  return 0;
}

/**
 * What more output is worth in a material division (or one city of it), as a share of its revenue: only the extra
 * that sells. Above the limit taPrice sells K / (p - mp)^2, so an extra unit adds mp + (p - mp) / 2; past demand
 * (production over the TA's D, or with no D more stock than ten cycles of sales) it adds nothing. Products, or no
 * sale read: 1. The unit input cost is left out.
 */
export function sellWorth(ctx, want, city = null) {
  if (want.data.makesProducts) {
    return 1;
  }
  const division = valueOrIfFalsy(valueOrIfFalsy(ctx.divisions, {})[want.name], {});
  const taReadings = valueOrIfFalsy(valueOrIfFalsy(ctx.lobeMemory, {}).customTaPrices, {});
  const materialTable = valueOrIfFalsy(valueOrIfFalsy(ctx.table, {}).materials, {});
  let worth = 0;
  let revenue = 0;
  let cities;
  if (city) {
    cities = [city];
  }
  else {
    cities = Object.keys(valueOrIfFalsy(division.materials, {}));
  }
  for (const cityName of cities) {
    for (const name of valueOrIfFalsy(want.data.producedMaterials, [])) {
      const material = valueOrIfFalsy(valueOrIfFalsy(division.materials, {})[cityName], {})[name];
      let sold = 0;
      let marketPrice = 0;
      if (material) {
        sold = Math.max(0, numberOrZero(material.actualSellAmount));
        marketPrice = numberOrZero(material.marketPrice);
      }
      if (!(sold > 0) || !(marketPrice > 0)) {
        continue;
      }
      let price = marketPrice;
      if (Number(material.desiredSellPrice) > 0) {
        price = Number(material.desiredSellPrice);
      }
      const reading = taReadings[`${want.name}/${cityName}/${name}`];
      const baseMarkup = numberOrZero(valueOrIfFalsy(materialTable[name], {}).baseMarkup);
      let markupLimit = 0;
      if (baseMarkup > 0) {
        markupLimit = numberOrIfFalsy(material.quality, 1) / baseMarkup;
      }
      let demand = null;
      if (reading && reading.sure && markupLimit > 0) {
        demand = reading.demandScale / (markupLimit * markupLimit);
      }
      const production = numberOrZero(material.productionAmount);
      let backlog;
      if (demand !== null) {
        backlog = production > demand * 1.02;
      }
      else {
        backlog = numberOrZero(material.stored) > 100 * sold;
      }
      let unitWorth;
      if (backlog) {
        unitWorth = 0;
      }
      else if (price > marketPrice + markupLimit) {
        unitWorth = marketPrice + (price - marketPrice) / 2;
      }
      else {
        unitWorth = price;
      }
      worth += sold * unitWorth;
      revenue += sold * price;
    }
  }
  if (revenue > 0) {
    return worth / revenue;
  }
  return 1;
}
