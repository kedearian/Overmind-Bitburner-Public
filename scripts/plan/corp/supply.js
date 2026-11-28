// plan/corp/supply.js: what the warehouses take in and let out. Production maths, the input
// buyer that stands in for Smart Supply, sell orders, a home-made Market-TA.II, the boost
// buyer and the export routes. Decide sections C-supply, E5 and H of the corp pass.
// Every formula here is read off src/Corporation/Division.ts at v3.0.1 (line numbers in the comments).
// Gotchas: pure, 0 GB. Never name a read identifier after an ns leaf (sell, research,
// share, export...): the RAM walker bills them. The child is `ship`, never the e-word.
// Imports data/money/lab only (the game refuses circular imports).

import { JOB_NAMES, STUDY_NAMES, UNLOCK_NAMES, UPGRADE_NAMES, SELL_MAX, SELL_MARKET_PRICE, EXPORT_FORMULA, marketTaSwitchDue } from "/plan/corp/data.js";
import { outputFraction } from "/plan/corp/money.js";
import { isLab } from "/plan/corp/lab.js";
import { numberOrIfFalsy, numberOrZero, textOrEmptyIfFalsy, valueOrIfFalsy } from "/core/helpers.js";

/** The value as a number, never below 0. */
function positive(value) {
  return Math.max(0, numberOrZero(value));
}

// Space this pass's bulk buys already claim, per warehouse. bulkPurchase refuses units x size past
// size - sizeUsed at the moment of the buy (Actions.ts:342-351), and every buy before it in the pass
// raised sizeUsed, so each buy sizes to what the earlier ones left: inputs first, then the boosts.
function binKey(division, city) {
  return `${division}/${city}`;
}

function claimed(ctx, division, city) {
  const taken = valueOrIfFalsy(ctx.binTaken, {});
  return numberOrZero(taken[binKey(division, city)]);
}

function claim(ctx, division, city, space) {
  ctx.binTaken = valueOrIfFalsy(ctx.binTaken, {});
  ctx.binTaken[binKey(division, city)] = claimed(ctx, division, city) + positive(space);
}

// ---------------------------------------------------------------------------------------
// Production: what an office makes, what it eats, what fits
// ---------------------------------------------------------------------------------------

/**
 * Units one office makes per second before inputs or room limit it.
 * getOfficeProductivity (Division.ts 991-1013): 0.05 * (ops^0.4 + eng^0.3) * (1 + mgmt /
 * (1.2 * (ops + eng + mgmt))), halved for a product. Times the boost multiplier, floored at
 * 1 (Division.ts 136), Smart Factories 1 + benefit * level (Corporation.ts 429, 445) and
 * the research multipliers (Division.ts 591-594, products 860-864; ResearchMap.ts 57, 142,
 * 182). An office with no production numbers yet answers 0: "not known".
 */
export function rawProduction(office, prodMult, factoriesLevel, benefit, researched, forProducts) {
  let byJob = {};
  if (office && office.employeeProductionByJob) {
    byJob = office.employeeProductionByJob;
  }
  const ops = positive(byJob[JOB_NAMES.operationsJob]);
  const eng = positive(byJob[JOB_NAMES.engineerJob]);
  const mgmt = positive(byJob[JOB_NAMES.managementJob]);
  const crew = ops + eng + mgmt;
  if (!(crew > 0)) {
    return 0;
  }
  let productFactor = 1;
  if (forProducts) {
    productFactor = 0.5;
  }
  const officeRate = 0.05 * (ops ** 0.4 + eng ** 0.3) * (1 + mgmt / (1.2 * crew)) * productFactor;
  const factories = 1 + numberOrZero(benefit) * positive(factoriesLevel);
  const done = valueOrIfFalsy(researched, {});
  // Not `research`: a leaf name, billed wherever it is read.
  let labMult = 1;
  if (done[STUDY_NAMES.dronesAssembly]) {
    labMult *= 1.2;
  }
  if (done[STUDY_NAMES.assemblers]) {
    labMult *= 1.1;
  }
  if (forProducts && done[STUDY_NAMES.fulcrum]) {
    labMult *= 1.05;
  }
  return officeRate * Math.max(1, numberOrIfFalsy(prodMult, 1)) * factories * labMult;
}

/**
 * Input units one city burns per ten-second cycle, by name. PRODUCTION takes coefficient x
 * units made (Division.ts 614-620 materials, 888-894 products); a product line runs in every
 * city, so it counts once per finished product.
 */
export function inputNeeds(industry, office, prodMult, factoriesLevel, benefit, researched, finishedProducts = 0) {
  const needs = {};
  if (!industry) {
    return needs;
  }
  let rate = 0;
  if (valueOrIfFalsy(industry.producedMaterials, []).length) {
    rate += rawProduction(
      office,
      prodMult,
      factoriesLevel,
      benefit,
      researched,
      false,
    );
  }
  if (industry.makesProducts) {
    rate += rawProduction(
      office,
      prodMult,
      factoriesLevel,
      benefit,
      researched,
      true,
    ) * positive(finishedProducts);
  }
  for (const [name, coefficient] of Object.entries(valueOrIfFalsy(industry.requiredMaterials, {}))) {
    needs[name] = 10 * rate * numberOrZero(coefficient);
  }
  return needs;
}

/**
 * Share of a full cycle (0..1) the warehouse has room for. PRODUCTION caps a material cycle
 * at free space / net unit size, where net = outputs less the inputs one unit eats
 * (Division.ts 600-611); a product weighs exactly its inputs (Product.ts 207-211), so its
 * net is 0 (Division.ts 879-886). Buying inputs past that steals the output's room and the
 * cycle shrinks, it never grows. Room counts the inputs already held as free (they are
 * what the cycle eats). Returns {scale, footprint, room}.
 */
export function inputFit(industry, materials, perCycle, warehouse, stored, margin = 1) {
  function unitSize(name) {
    if (!materials) {
      return 0;
    }
    if (!materials[name]) {
      return 0;
    }
    return numberOrZero(materials[name].size);
  }
  const wanted = Object.entries(valueOrIfFalsy(perCycle, {})).filter(([, count]) => numberOrZero(count) > 0);
  if (!industry || !wanted.length) {
    return { scale: 1, footprint: 0, room: 0 };
  }
  const recipe = valueOrIfFalsy(industry.requiredMaterials, {});
  const made = valueOrIfFalsy(industry.producedMaterials, []);
  let inSpace = 0;
  for (const [name, count] of wanted) {
    inSpace += numberOrZero(count) * unitSize(name);
  }
  let held = 0;
  for (const name of Object.keys(recipe)) {
    let storedUnits = 0;
    if (stored) {
      storedUnits = numberOrZero(stored[name]);
    }
    held += storedUnits * unitSize(name);
  }
  // Units in the cycle, read back off one input: need = units x coefficient.
  const [lead, leadNeed] = wanted[0];
  const units = numberOrZero(leadNeed) / numberOrIfFalsy(recipe[lead], 1);
  let outSpace = 0;
  for (const name of made) {
    outSpace += units * unitSize(name);
  }
  let net = 0;
  if (made.length) {
    net = Math.max(0, outSpace - inSpace);
  }
  const footprint = Math.max(1, numberOrIfFalsy(margin, 1)) * inSpace + net;
  let size = 0;
  let sizeUsed = 0;
  if (warehouse) {
    size = numberOrZero(warehouse.size);
    sizeUsed = numberOrZero(warehouse.sizeUsed);
  }
  const room = Math.max(0, size - Math.max(0, sizeUsed - held));
  let scale = 1;
  if (footprint > 0) {
    scale = Math.max(0, Math.min(1, room / footprint));
  }
  return { scale, footprint, room };
}

// ---------------------------------------------------------------------------------------
// marketTaPrice: Market-TA.II without the research
// ---------------------------------------------------------------------------------------
//
// SALE (Division.ts 336-446) with amount "MAX": the shelf offers stored / 10 a second
// (line 337), the market takes D * m (lines 422-433), D the hidden product of quality,
// demand, competition, business staff, adverts and sales bots, m = 1 up to mp + ml and
// (ml / (p - mp))^2 above (helpers.ts 133-153). Sold = min of the two; actualSellAmount
// is per second (line 444). Above the limit D * m = K / (p - mp)^2 with K = D * ml^2, and
// in the flat range D * m = D = K / ml^2. So K is the one number: the clearing price is
// mp + sqrt(K / offer), offer = stored / 10 + what reaches the shelf (production less exports) for the next sale.
//
// The estimator keeps K and a flag "sure": set from a sale that left stock (sold = demand,
// solved exactly), cleared by a blind guess. Cleared shelves only give K a floor:
//   blind (not sure)   K = floor x LEAP: the markup jumps x4 until stock is left
//   sure, on target    the cleared sale is the model working; after two in a row the
//                      markup creeps up (NUDGE) in case demand grew
//   sure, beat it      demand outran the estimate: K = floor x NUDGE
// A product's limit is hidden, so "sure" can lock on a false low reading, and the creep is a clock, not a market:
// x1.3 a minute at every real K. CLIMB creeps in a row with no stock left: the K was only a floor, back to blind.
// A full shelf that sold nothing: K shrinks (DROP). An empty shelf that sold nothing says
// nothing: state kept. The sale is read against the mp the price was set at (pricedAtMarket): the
// market moves at START (Division.ts 236), after the sale it priced.

const FIRST_ML = 3; // first material probe: mp + 3 x limit
const FIRST_X = 3; // first product probe: 3 x production cost
const LEAP = 16; // blind sell-out: markup x4
const NUDGE = 1.21; // drift probe: markup x1.1
const CLIMB = 3; // a product's creeps in a row that leave no stock: a true K leaves stock on the first one
const DROP = 0.25; // full shelf, no sale: markup halves
const TOL = 0.02; // "on target" band on a cleared reading
const LEFT = 0.01; // leftover under 1% of the cycle's sale counts as cleared

export function marketTaPrice(prev, obs) {
  const observed = valueOrIfFalsy(obs, {});
  const mp = positive(observed.referencePrice);
  const stored = positive(observed.stored);
  const actual = positive(observed.actual);
  const production = positive(observed.production);
  const ml = positive(observed.markupCap);
  let was = {};
  if (prev && typeof prev === "object") {
    was = prev;
  }
  const state = {
    demandScale: positive(was.demandScale),
    sure: was.sure === true,
    hits: positive(was.hits),
    climbs: positive(was.climbs),
    askPrice: positive(was.askPrice),
    pricedAtMarket: positive(was.pricedAtMarket),
    leftStored: stored,
  };
  if (was.at !== undefined) {
    state.at = was.at;
  }
  if (!(mp > 0)) {
    return { price: 0, state };
  }
  // No state and the game still charges a number over cost: a lobe restart (the keep leaves the price states out),
  // so we resume at the standing price instead of the first probe. "MP", an unset "" and a backlog price under cost
  // are no reading. K as if that price clears the offer; the sale it made corrects it below.
  const standing = positive(observed.standing);
  if (!(state.askPrice > 0) && !(state.demandScale > 0) && standing > mp) {
    const reach = Math.max(standing - mp, ml);
    state.askPrice = standing;
    state.pricedAtMarket = mp;
    state.demandScale = (stored / 10 + production) * reach * reach;
    state.sure = true;
  }

  // the market price the last price was set at
  let pricedAtMp = mp;
  if (state.pricedAtMarket > 0) {
    pricedAtMp = state.pricedAtMarket;
  }
  const over = state.askPrice - pricedAtMp;
  if (state.askPrice > 0 && over > 0) {
    const cleared = actual > 0 && stored <= LEFT * actual * 10;
    // Under the limit m is 1, so a known limit is the reach (flat range reads D exactly).
    const reach = Math.max(over, ml);
    const reading = actual * reach * reach;
    if (actual > 0 && !cleared) {
      state.demandScale = reading;
      state.sure = true;
      state.hits = 0;
      state.climbs = 0;
    } else if (cleared) {
      let creptOnClear = false;
      if (!state.sure) {
        state.demandScale = Math.max(state.demandScale, reading) * LEAP;
      } else if (reading > state.demandScale * (1 + TOL)) {
        state.demandScale = reading * NUDGE;
        state.hits = 0;
        creptOnClear = true;
      } else {
        state.hits += 1;
        if (state.hits >= 2) {
          state.demandScale *= NUDGE;
          state.hits = 0;
          creptOnClear = true;
        }
      }
      if (creptOnClear && !(ml > 0)) {
        state.climbs += 1;
        if (state.climbs >= CLIMB) {
          state.sure = false;
          state.climbs = 0;
        }
      }
    } else if (stored > 0) {
      state.demandScale *= DROP;
      state.sure = false;
      state.hits = 0;
      state.climbs = 0;
    }
  }

  // priced under mp to clear a backlog: stock left reads D exactly (sold = D x pricedAtMarket / p). A cleared shelf only floors D
  // (the backlog price clears it by construction): D creeps up, but the next price stops at the limit, where the
  // sale reads D exactly; a jump past it flipped the price 1.58x / 0.94x a pass (D 1100, production 1000)
  let crept = false;
  if (state.askPrice > 0 && over <= 0 && ml > 0 && state.sure && actual > 0) {
    if (stored > LEFT * actual * 10) {
      state.demandScale = actual * (state.askPrice / pricedAtMp) * ml * ml;
    } else {
      state.demandScale = state.demandScale * NUDGE;
      crept = true;
    }
  }
  // What reaches the shelf by the next sale: production less what EXPORT ships first (Division.ts:722-803). The
  // stock balance of the last cycle reads it: stored now = stored then + 10 x inflow - 10 x sold. The balance spans
  // one cycle only when one passed; after several the last measured inflow stands.
  let inflow = production;
  if (typeof was.inflow === "number") {
    inflow = Math.min(production, was.inflow);
  }
  const cyclesPassed = numberOrIfFalsy(observed.cycles, 1);
  if (typeof was.leftStored === "number" && cyclesPassed === 1) {
    const balance = (stored - was.leftStored) / 10 + actual;
    inflow = Math.min(production, Math.max(0, balance));
    state.inflow = inflow;
  } else if (typeof was.inflow === "number") {
    state.inflow = was.inflow;
  }
  const offer = stored / 10 + inflow;
  let firstOver = (FIRST_X - 1) * mp;
  if (ml > 0) {
    firstOver = FIRST_ML * ml;
  }
  if (!(state.demandScale > 0) && offer > 0) {
    state.demandScale = offer * firstOver * firstOver;
  }
  let price;
  if (state.demandScale > 0 && offer > 0) {
    price = mp + Math.sqrt(state.demandScale / offer);
  } else if (state.askPrice > 0) {
    price = state.askPrice;
  } else {
    price = mp + firstOver;
  }
  // Every price up to the limit sells the same D: never under it where it is known. Unless the limit cannot clear the
  // stock (production over D, or more stock than a cycle of D): under mp the sale grows as mp / p (helpers.ts 149-151),
  // revenue D x mp either way, so the backlog sells at mp x D / offer and frees the warehouse, never under the unit
  // input cost (obs.floor): such a sale loses on every unit
  let demand = 0;
  if (ml > 0 && state.sure) {
    demand = state.demandScale / (ml * ml);
  }
  const backlog = demand > 0 && (inflow > demand * (1 + TOL) || stored > 10 * demand);
  // it aims to leave 2 x LEFT on the shelf, so the next pass reads D exactly instead of creeping (0.20x / 0.14x at 6.8k)
  if (backlog) {
    price = Math.max((mp * demand) / (offer * (1 - 2 * LEFT)), positive(observed.floor));
  } else if (crept) {
    price = mp + ml;
  } else {
    price = Math.max(price, mp + ml, mp);
  }
  state.askPrice = price;
  state.pricedAtMarket = mp;
  return { price, state };
}

// ---------------------------------------------------------------------------------------
// C-supply: Smart Supply switch, the stand-in buyer, sell orders, TA.II, custom TA
// ---------------------------------------------------------------------------------------

/** True for a product that has finished development. */
function isFinished(product) {
  if (!product) {
    return false;
  }
  return numberOrZero(product.developmentProgress) >= 100;
}

/** A field of a table material, 0 when the material is not in the table. */
function materialField(table, name, field) {
  if (!table.materials[name]) {
    return 0;
  }
  return numberOrZero(table.materials[name][field]);
}

export function supplySection(ctx) {
  const {
    configuration: cfg,
    table,
    unlocks,
    levels,
    researched,
    lobeMemory: mem,
    now,
  } = ctx;
  if (!mem.customTaPrices || typeof mem.customTaPrices !== "object") {
    mem.customTaPrices = {};
  }
  for (const {
    want,
    divisionRead: div,
    city,
    warehouseData: warehouse,
  } of ctx.sites) {
    if (isLab(ctx, want.name)) {
      continue; // a research division makes nothing: no inputs, no sell orders (plan/corp/lab.js)
    }
    // Smart Supply on wherever it is off: the game enables it only in warehouses bought
    // after the unlock, and one with it off buys nothing. Default "leftovers" uses exports
    // first, so only the shortfall hits the market.
    const smartHere = unlocks[UNLOCK_NAMES.smartSupply] === true;
    if (smartHere && warehouse.smartSupplyEnabled === false) {
      ctx.add(
        "supply",
        "smartOn",
        [want.name, city, true],
        0,
        "smart supply buys exactly the inputs the next cycle needs",
      );
    }
    let mats = {};
    if (div.materials && div.materials[city]) {
      mats = div.materials[city];
    }
    // The stand-in until Smart Supply ($25b) is owned: without it nothing buys Water or
    // Chemicals and the division pays salaries for nothing. Sized off rawProduction like
    // the real one, plus input_margin; an office with no numbers yet takes
    // input_storage_fraction of the warehouse split by recipe.
    if (!smartHere) {
      const needs = Object.entries(valueOrIfFalsy(want.data.requiredMaterials, {}));
      let ratio = 0;
      for (const [, coefficient] of needs) {
        ratio = ratio + numberOrZero(coefficient);
      }
      const finishedHere = Object.values(valueOrIfFalsy(div.products, {})).filter(isFinished).length;
      const office = valueOrIfFalsy(div.offices, {})[city];
      const perCycle = inputNeeds(
        want.data,
        office,
        div.productionMult,
        levels[UPGRADE_NAMES.factories],
        ctx.factoriesBenefit,
        valueOrIfFalsy(researched[want.name], {}),
        finishedHere,
      );
      const margin = Math.max(1, numberOrIfFalsy(cfg.input_margin, 1.2));
      const storedNow = {};
      for (const [name] of needs) {
        storedNow[name] = numberOrZero(valueOrIfFalsy(mats[name], {}).stored);
      }
      const fits = inputFit(
        want.data,
        table.materials,
        perCycle,
        warehouse,
        storedNow,
        margin,
      ).scale;
      // Not `share`: a leaf name.
      const inputSpace = positive(cfg.input_storage_fraction) * numberOrZero(warehouse.size);
      // Same ceiling the boosts stop at, so neither buyer takes the output's room.
      const inputCeiling = (1 - outputFraction(cfg)) * numberOrZero(warehouse.size);
      let toBuy = [];
      if (ratio > 0) {
        toBuy = needs;
      }
      for (const [name, per] of toBuy) {
        const held = mats[name];
        let price = 0;
        if (held) {
          price = numberOrZero(held.marketPrice);
        }
        const unit = numberOrIfFalsy(materialField(table, name, "size"), 1);
        const need = numberOrZero(perCycle[name]) * fits;
        let target;
        if (need > 0) {
          target = Math.ceil(need * margin);
        }
        else {
          target = Math.floor((inputSpace * (numberOrZero(per) / ratio)) / unit);
        }
        const room = Math.max(0, Math.floor((inputCeiling - numberOrZero(warehouse.sizeUsed) - claimed(ctx, want.name, city)) / unit));
        let heldUnits = 0;
        if (held) {
          heldUnits = numberOrZero(held.stored);
        }
        const units = Math.min(target - heldUnits, room);
        const cost = units * price;
        // From funds, not the budget: inputs are cost of goods. Against budgetLeft the setup
        // hold zeroes them, profit stops, the hold lifts, repeat. The reserve still stands.
        if (units < 1 || !(price > 0) || ctx.funds - cost < ctx.reserve) {
          continue;
        }
        let why = `${name} feeds ${want.name} in ${city}, and its production is not known yet`;
        if (need > 0) {
          why = `${name} feeds ${want.name} in ${city}: ${Math.ceil(need)} a cycle by the production formula`;
        }
        ctx.add(
          "supply",
          "bulk",
          [want.name, city, name, units],
          cost,
          why,
        );
        ctx.inputBuys.push(ctx.out[ctx.out.length - 1]);
        ctx.spend(cost);
        claim(
          ctx,
          want.name,
          city,
          units * unit,
        );
      }
    }
    // Every produced material sells, everything the cycle makes.
    for (const name of valueOrIfFalsy(want.data.producedMaterials, [])) {
      const material = mats[name];
      if (!material) {
        continue;
      }
      if (textOrEmptyIfFalsy(material.desiredSellPrice) === "" || textOrEmptyIfFalsy(material.desiredSellAmount) === "") {
        ctx.add(
          "sell",
          "sellMat",
          [want.name, city, name, SELL_MAX, SELL_MARKET_PRICE],
          0,
          `${name} in ${city} had no sell order`,
        );
      }
      let ta2 = false;
      if (researched[want.name] && researched[want.name][STUDY_NAMES.marketTaTwo] === true) {
        ta2 = true;
      }
      const key = `${want.name}/${city}/${name}`;
      if (ta2 && marketTaSwitchDue(mem, key, now)) {
        ctx.add(
          "sell",
          "taMat",
          [want.name, city, name, true],
          0,
          "Market-TA.II sets the price the market bears",
        );
        mem.marketTaTwoSetAt = valueOrIfFalsy(mem.marketTaTwoSetAt, {});
        mem.marketTaTwoSetAt[key] = now;
      }
      // Our TA.II every pass until the research owns the job. A material's limit is
      // quality / baseMarkup (Material.ts 85-87), so it is known and floors the price.
      if (ctx.customTa && !ta2 && numberOrZero(material.marketPrice) > 0) {
        const baseMarkup = materialField(table, name, "baseMarkup");
        const outputs = Math.max(1, valueOrIfFalsy(want.data.producedMaterials, []).length); // one production unit makes one of each output
        let inputCost = 0;
        for (const [inputName, amount] of Object.entries(valueOrIfFalsy(want.data.requiredMaterials, {}))) {
          inputCost = inputCost + numberOrZero(amount) * numberOrZero(valueOrIfFalsy(mats[inputName], {}).marketPrice);
        }
        const floor = inputCost / outputs;
        let markupLimit = 0;
        if (baseMarkup > 0) {
          markupLimit = numberOrIfFalsy(material.quality, 1) / baseMarkup;
        }
        const answer = marketTaPrice(mem.customTaPrices[key], {
          stored: material.stored,
          actual: material.actualSellAmount,
          referencePrice: material.marketPrice,
          production: material.productionAmount,
          markupCap: markupLimit,
          floor,
          standing: material.desiredSellPrice,
          cycles: ctx.cycles,
        });
        answer.state.at = now;
        mem.customTaPrices[key] = answer.state;
        if (answer.price > 0) {
          const timesMarket = (answer.price / numberOrZero(material.marketPrice)).toFixed(2);
          ctx.add(
            "sell",
            "sellMat",
            [want.name, city, name, SELL_MAX, String(answer.price)],
            0,
            `${name} in ${city} at ${timesMarket}x market: the price Market-TA.II would set`,
          );
        }
      }
    }
  }
}

// ---------------------------------------------------------------------------------------
// E5: boost materials, largest shortfall first
// ---------------------------------------------------------------------------------------
// From funds, not the budget, like inputs. boost_fraction caps one pass; the reserve keeps salaries paid.

export function boostSection(ctx) {
  let purse = Math.max(0, ctx.funds - ctx.reserve) * numberOrIfFalsy(ctx.configuration.boost_fraction, 0.5);
  const gaps = [];
  // a division whose boosts filled once this round only tops up while no setup is owed
  for (const [division, boost] of Object.entries(valueOrIfFalsy(ctx.boostState, {}))) {
    if (boost.held && ctx.owed > 0) {
      continue;
    }
    for (const need of valueOrIfFalsy(boost.needs, [])) {
      gaps.push({ division, ...need });
    }
  }
  gaps.sort((one, other) => other.need / Math.max(1, other.target) - one.need / Math.max(1, one.target));
  let rest = 0;
  for (const gap of gaps) {
    let affordable = 0;
    if (gap.price > 0) {
      affordable = Math.floor(purse / gap.price);
    }
    // free/size from boostNeeds: the city's four boosts share one warehouse, so one material's room is not another's
    const size = numberOrIfFalsy(gap.size, 1);
    let room;
    if (gap.free === undefined) {
      room = numberOrZero(gap.room);
    }
    else {
      room = Math.max(0, Math.floor((numberOrZero(gap.free) - claimed(ctx, gap.division, gap.city)) / size));
    }
    let units = Math.min(gap.need, room, affordable);
    if (units >= 1 && ctx.funds - units * gap.price < ctx.reserve) {
      units = 0;
    }
    rest += Math.max(0, Math.min(gap.need, room) - Math.max(0, units)) * Math.max(0, numberOrZero(gap.price));
    if (units < 1) {
      continue;
    }
    const cost = units * gap.price;
    ctx.add(
      "supply",
      "bulk",
      [gap.division, gap.city, gap.name, units],
      cost,
      `${gap.division} ${gap.city} ${gap.name} ${numberOrZero(gap.stored).toFixed(0)} of ${gap.target}`,
    );
    ctx.spend(cost);
    claim(
      ctx,
      gap.division,
      gap.city,
      units * size,
    );
    purse -= cost;
  }
  // what the cap left unbought is setup owed like a city: husks and growth spend from budgetLeft, so they leave it
  // for the next pass
  if (rest > 0) {
    ctx.oweSetup(rest);
  }
}

// ---------------------------------------------------------------------------------------
// H: routes, from round 2. Every material a wanted division makes goes to every wanted
// division that eats it, product divisions first: the game serves routes in the order
// they were made, so a list out of order is torn down and laid again.
// ---------------------------------------------------------------------------------------

export function shipSection(ctx) {
  const { divisions, unlocks } = ctx;
  const wanted = ctx.wanted.filter((want) => !isLab(ctx, want.name)); // a research division neither makes nor eats
  if (!(ctx.round >= 2 && unlocks[UNLOCK_NAMES.export])) {
    return;
  }
  const routes = [];
  for (const source of wanted) {
    const sourceDivision = divisions[source.name];
    if (!sourceDivision) {
      continue;
    }
    for (const materialName of valueOrIfFalsy(source.data.producedMaterials, [])) {
      const takers = wanted.filter((taker) => {
        if (taker === source || !divisions[taker.name]) {
          return false;
        }
        return valueOrIfFalsy(taker.data.requiredMaterials, {})[materialName] > 0;
      });
      takers.sort((one, other) => Number(other.data.makesProducts) - Number(one.data.makesProducts));
      for (const city of valueOrIfFalsy(sourceDivision.cities, [])) {
        if (!sourceDivision.warehouses || !sourceDivision.warehouses[city]) {
          continue;
        }
        let material = null;
        if (sourceDivision.materials && sourceDivision.materials[city]) {
          material = sourceDivision.materials[city][materialName];
        }
        if (!material) {
          continue;
        }
        let lanes = [];
        if (Array.isArray(material.exports)) {
          lanes = material.exports;
        }
        const takersHere = takers.filter((taker) => valueOrIfFalsy(divisions[taker.name].warehouses, {})[city]);
        const desired = takersHere.map((taker) => taker.name);
        const have = lanes.map((lane) => String(lane.division));
        const inOrder = desired.every((name, i) => have[i] === name);
        if (inOrder && have.length === desired.length) {
          continue;
        }
        if (!inOrder) {
          for (const lane of lanes) {
            routes.push(["unroute", [source.name, city, String(lane.division), String(lane.city), materialName]]);
          }
        }
        for (const name of desired) {
          if (inOrder && have.includes(name)) {
            continue;
          }
          routes.push(["route", [source.name, city, name, city, materialName, EXPORT_FORMULA]]);
        }
      }
    }
  }
  for (const [op, args] of routes) {
    let why = `redo the ${args[4]} route order in ${args[1]}`;
    if (op === "route") {
      why = `${args[4]} from ${args[0]} to ${args[2]} in ${args[1]}`;
    }
    ctx.add(
      "ship",
      op,
      args,
      0,
      why,
    );
  }
}

// ---------------------------------------------------------------------------------------
// Standing buys: buyMaterial charges every cycle with no funds check (Division.ts:509-519). The lobe sets none of its
// own (inputs and boosts go by bulkPurchase); under Smart Supply the game writes a required material's buyAmount itself
// every PURCHASE (Division.ts:497-499, :578), so that one is neither ours to zero nor a standing buy to report.
// ---------------------------------------------------------------------------------------

/** A bulk buy or a standing buy over 0: the supply actions a pause or an unwatched pass drops. */
export function isBuyAction(action) {
  if (action.child !== "supply") {
    return false;
  }
  if (action.operationName === "bulk") {
    return true;
  }
  if (action.operationName !== "buy") {
    return false;
  }
  if (!action.args) {
    return false;
  }
  return positive(action.args[3]) > 0;
}

/** Is a buyAmount ours, not Smart Supply's own order? Without the table every buy counts. */
function ownBuy(division, city, materialName, table) {
  if (!table) {
    return true;
  }
  const warehouse = valueOrIfFalsy(valueOrIfFalsy(division.warehouses, {})[city], {});
  if (!warehouse.smartSupplyEnabled) {
    return true;
  }
  const industry = valueOrIfFalsy(valueOrIfFalsy(table.industries, {})[division.industry], {});
  return !valueOrIfFalsy(industry.requiredMaterials, {})[materialName];
}

/** Every standing buy of ours in the snapshot back to 0 (a stop, the brain away). -> supply actions. */
export function zeroStandingBuys(snap, table = null) {
  const ops = [];
  let divisions = {};
  if (snap && snap.divisions) {
    divisions = snap.divisions;
  }
  for (const [name, division] of Object.entries(divisions)) {
    for (const [city, mats] of Object.entries(valueOrIfFalsy(division.materials, {}))) {
      for (const [materialName, material] of Object.entries(valueOrIfFalsy(mats, {}))) {
        let buyAmount = 0;
        if (material) {
          buyAmount = positive(material.buyAmount);
        }
        if (buyAmount > 0 && ownBuy(
          division,
          city,
          materialName,
          table,
        )) {
          ops.push({
            child: "supply",
            operationName: "buy",
            args: [name, city, materialName, 0],
            cost: 0,
            why: `${materialName}: no standing buy`,
          });
        }
      }
    }
  }
  return ops;
}
