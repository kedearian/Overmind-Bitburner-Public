// plan/corp/setup.js: the corp's shape. The pass context every section shares (makePassContext), and the setup sections:
// APIs (A), divisions/cities/warehouses (C) and round unlocks (E1). Which divisions to hold lives in
// plan/corp/divisions.js and the products (F) in plan/corp/products.js; this file re-exports both. Pure, 0 GB.
// Gotcha: the config is never written back, so divisions this file opened are re-found by industry every pass.

import { isHusk } from "/plan/corp/husk.js";
import { CITIES, UNLOCK_NAMES, UPGRADE_NAMES, unlockPrice, clearOfferQuiet, officeOpenCost, warehouseOpenCost, maxDivisions } from "/plan/corp/data.js";
import { feederCap, cityTarget } from "/plan/corp/children.js";
import { cityFill } from "/plan/corp/storage.js";
import { labSection, isLab } from "/plan/corp/lab.js";
import { materialsOf, wantedDivisions, matchDivisionNames, productDivisions, extraFeederDivision, extraProductDivisions, productDivisionCap } from "/plan/corp/divisions.js";
import { productSection } from "/plan/corp/products.js";
import { numberOrIfFalsy } from "/core/helpers.js";

// the division choice and the products live in divisions.js and products.js; every reader keeps its import (not
// `export ... from`: the game leaves that path unresolved)
export {
  materialsOf,
  wantedDivisions,
  matchDivisionNames,
  productDivisions,
  extraFeederDivision,
  extraProductDivisions,
  productDivisionCap,
  productSection,
};

// a money amount as whole billions, like "$12b"
function formatBillions(amount) {
  return `$${(amount / 1e9).toFixed(0)}b`;
}

// Number(object[key]) when the object exists; the fallback when the object is missing or the number is 0 or NaN
function fieldNumberOrIfFalsy(object, key, fallback) {
  if (!object) {
    return fallback;
  }
  return numberOrIfFalsy(object[key], fallback);
}

/** The pass context every section reads and mutates (the decide locals). */
export function makePassContext(input) {
  const {
    snap,
    table,
    lobeMemory: mem,
    now,
  } = input;
  let cfgInput = input.configuration;
  if (!cfgInput) {
    cfgInput = {};
  }
  const configCopy = { ...cfgInput };
  const cfg = matchDivisionNames(configCopy, snap.divisions);
  let corp = snap.corp;
  if (!corp) {
    corp = {};
  }

  let tableConstants = {};
  if (table && table.constants) {
    tableConstants = table.constants;
  }
  let order = input.order;
  if (!order) {
    order = {};
  }
  const cash = input.cash;
  const budget = numberOrIfFalsy(input.budget, 0);
  // the node's, from the order
  const hoursLeft = numberOrIfFalsy(input.hoursLeft, null);
  // the node's CorporationValuation (the brain's want)
  let wantInput = input.want;
  if (!wantInput) {
    wantInput = {};
  }
  let valuationMult = 1;
  if (Number(wantInput.valuationMult) > 0) {
    valuationMult = Number(input.want.valuationMult);
  }

  const ctx = {
    snap,
    corporationInfo: corp,
    configuration: cfg,
    table,
    corpConstants: tableConstants,
    lobeMemory: mem,
    now,
    order,
    cash,
    budget,
    hoursLeft,
    valuationMult,

    out: [],
    notes: [],
    inputBuys: [],
    missingSetup: [],
    sites: [],
    productsFinished: 0,
    phase: null,
  };

  // raise: paid-in once it lands (lobe/corp.js applyDone)
  ctx.add = (child, op, args, cost, why, raise = 0) => {
    const action = {
      child,
      operationName: op,
      args,
      cost: numberOrIfFalsy(cost, 0),
      why,
    };
    if (raise > 0) {
      action.raise = raise;
    }
    return ctx.out.push(action);
  };

  let shop = snap.shop;
  if (!shop) {
    shop = null;
  }
  let shopUnlocks = {};
  let shopUpgrades = {};
  let researched = {};
  if (shop) {
    if (shop.unlocks) {
      shopUnlocks = shop.unlocks;
    }
    if (shop.upgrades) {
      shopUpgrades = shop.upgrades;
    }
    if (shop.researched) {
      researched = shop.researched;
    }
  }
  let divisions = snap.divisions;
  if (!divisions) {
    divisions = {};
  }
  ctx.divisions = divisions;
  ctx.shop = shop;
  // copies: unlocks and levels mark this pass's buys, never the cached shop
  ctx.unlocks = { ...shopUnlocks };
  ctx.owned = { ...shopUnlocks };
  ctx.levels = { ...shopUpgrades };
  ctx.researched = researched;

  ctx.customTa = cfg.custom_ta2 !== false;
  // market cycles since the last pass: one, unless bonus time or a slow pass ran several
  ctx.cycles = numberOrIfFalsy(input.cycles, 1);
  let upgradeTable = {};
  if (table && table.upgrades) {
    upgradeTable = table.upgrades;
  }
  const factories = upgradeTable[UPGRADE_NAMES.factories];
  ctx.factoriesBenefit = fieldNumberOrIfFalsy(factories, "benefit", 0.03);

  let memTa = {};
  if (mem.customTaPrices && typeof mem.customTaPrices === "object") {
    memTa = mem.customTaPrices;
  }
  mem.customTaPrices = memTa;

  if (corp.public) {
    ctx.offerRound = 5;
  } else {
    let offer = snap.offer;
    if (!offer) {
      offer = {};
    }
    const offerRound = numberOrIfFalsy(offer.round, 1);
    ctx.offerRound = Math.max(1, Math.min(5, offerRound));
  }
  ctx.round = Math.min(ctx.offerRound, 4);

  const allWanted = wantedDivisions(cfg, table);
  ctx.wanted = allWanted.filter((division) => {
    if (division.round <= ctx.round) {
      return true;
    }
    if (corp.public && division.round <= 4) {
      return true;
    }
    return false;
  });

  if (CITIES.includes(cfg.main_city)) {
    ctx.mainCity = cfg.main_city;
  } else {
    ctx.mainCity = CITIES[0];
  }
  ctx.namedProducts = productDivisions(cfg, table);

  // reserve: a minute of expenses; the flat floor is capped at half the funds (a $1b floor zeroes a thin corp)
  const reserveFloor = Math.min(numberOrIfFalsy(cfg.reserve_min, 1e9), numberOrIfFalsy(corp.funds, 0) * 0.5);
  const reserveSeconds = Math.max(0, numberOrIfFalsy(cfg.reserve_seconds, 60));
  ctx.reserve = Math.max(reserveFloor, numberOrIfFalsy(corp.expenses, 0) * reserveSeconds);
  ctx.funds = numberOrIfFalsy(corp.funds, 0);
  // setup and saved-for steps this pass could not pay: held off every budget below
  ctx.owed = 0;
  ctx.budgetLeft = () => {
    return Math.max(0, ctx.funds - ctx.reserve - ctx.owed);
  };
  ctx.spend = (cost) => {
    ctx.funds -= cost;
  };
  ctx.profitPerSecond = Math.max(0, numberOrIfFalsy(corp.revenue, 0) - numberOrIfFalsy(corp.expenses, 0));

  // a lever is owed only when profit reaches it inside save_seconds; setup inside setup_save_seconds
  ctx.saveCap = ctx.profitPerSecond * Math.max(0, numberOrIfFalsy(cfg.save_seconds, 0));
  ctx.setupCap = ctx.profitPerSecond * Math.max(0, numberOrIfFalsy(cfg.setup_save_seconds, 0));
  ctx.setupHeld = false;
  // held money profit brings inside the round's limit: the offer waits for it
  ctx.setupReachable = false;
  ctx.citySaved = false;
  if (Array.isArray(cfg.round_max_hours)) {
    ctx.roundHours = numberOrIfFalsy(cfg.round_max_hours[ctx.round - 1], 0);
  } else {
    ctx.roundHours = 0;
  }
  ctx.roundHorizon = ctx.profitPerSecond * ctx.roundHours * 3600;

  ctx.oweSetup = (price) => {
    const amount = numberOrIfFalsy(price, 0);
    // in reach = the bank plus setup_save_seconds of profit
    if (!(amount > 0)) {
      return false;
    }
    if (amount > ctx.setupCap + ctx.budgetLeft()) {
      return false;
    }
    ctx.owed += amount;
    ctx.setupHeld = true;
    ctx.setupReachable = true;
    return true;
  };

  ctx.saved = "";
  ctx.savedPrice = 0;
  ctx.saveFor = (name, price) => {
    if (ctx.saved) {
      return false;
    }
    if (!(price > 0)) {
      return false;
    }
    if (price > ctx.saveCap) {
      return false;
    }
    ctx.owed += price;
    ctx.saved = name;
    ctx.savedPrice = price;
    return true;
  };

  // C-: divisions the game holds that the config does not name count against every cap
  const outside = [];
  for (const [name, division] of Object.entries(ctx.divisions)) {
    const alreadyWanted = ctx.wanted.some((other) => other.name === name);
    if (alreadyWanted) {
      continue;
    }
    // a husk is valuation only (plan/corp/husk.js)
    if (isHusk(name, cfg)) {
      continue;
    }
    let industryData = null;
    if (table.industries) {
      let industryName = division.industry;
      if (!industryName) {
        industryName = "";
      }
      industryData = table.industries[String(industryName)];
    }
    if (industryData) {
      outside.push({
        industry: String(division.industry),
        name,
        round: 1,
        support: !industryData.makesProducts,
        data: industryData,
      });
    }
  }
  outside.sort((first, second) => first.name.localeCompare(second.name));
  ctx.wanted.push(...outside);

  // the offer's quiet window: E1-E4 hold still so the ten-cycle valuation average sheds the spending
  if (mem.quietUntil != null) {
    if (corp.public || Number(mem.quietRound) !== ctx.round) {
      clearOfferQuiet(mem);
    }
  }
  // take first (finance.js takeFirst): a long-term buy lands in totalAssets, depreciates, and drains the offer's asset change
  let offerHush = false;
  if (!corp.public) {
    if (mem.quietUntil != null || Number(mem.takeFirst) === ctx.round) {
      offerHush = true;
    }
  }
  ctx.offerHush = offerHush;

  // the research divisions (plan/corp/lab.js); after listing one opens ahead of the fill
  const labHold = labSection(ctx);

  // C0/C1: one more product or feeder division when the gates agree; the setup below opens it
  let offerNow = snap.offer;
  if (!offerNow) {
    offerNow = {};
  }
  ctx.productList = extraProductDivisions({
    configuration: cfg,
    table,
    divisions: ctx.divisions,
    researched: ctx.researched,
    isPublic: corp.public === true,
    budget: ctx.budgetLeft(),
    notes: ctx.notes,
    round: ctx.offerRound,
    offer: numberOrIfFalsy(offerNow.funds, 0),
    labs: ctx.labs,
    hold: labHold,
  });
  const namedSet = new Set(ctx.namedProducts.map((product) => product.name));
  for (const want of ctx.productList) {
    if (namedSet.has(want.name)) {
      continue;
    }
    if (ctx.wanted.some((other) => other.name === want.name)) {
      continue;
    }
    ctx.wanted.push(want);
    if (!ctx.divisions[want.name]) {
      ctx.notes.push(`opening ${want.name}, a ${want.industry} division: every corporation upgrade already bought applies to it too`);
    }
  }

  // husk.js sells past it; a new feeder waits feeder_gap_min
  ctx.feederCap = (industry) => {
    if (industry === "Software") {
      return 1;
    }
    return feederCap(
      industry,
      ctx.wanted,
      table,
      numberOrIfFalsy(cfg.feeder_per_product, 2),
    );
  };

  let feederTooSoon = false;
  if (ctx.lobeMemory.feederAt != null) {
    let gapMinutes = cfg.feeder_gap_min;
    if (gapMinutes === null || gapMinutes === undefined) {
      gapMinutes = 10;
    }
    const gapMs = Number(gapMinutes) * 60e3;
    feederTooSoon = ctx.now - ctx.lobeMemory.feederAt < gapMs;
  }
  let feeder = null;
  if (!feederTooSoon) {
    feeder = extraFeederDivision({
      configuration: cfg,
      table,
      divisions: ctx.divisions,
      wanted: ctx.wanted,
      isPublic: corp.public === true,
      budget: ctx.budgetLeft(),
      notes: ctx.notes,
      labs: ctx.labs,
    });
  }
  if (feeder) {
    ctx.wanted.push(feeder);
    ctx.lobeMemory.feederAt = ctx.now;
    ctx.notes.push(`opening ${feeder.name}, a ${feeder.industry} division: the chain is buying ${feeder.why} on the market`);
  }

  // a research division makes no product
  ctx.openProducts = ctx.productList.filter((product) => {
    if (!ctx.divisions[product.name]) {
      return false;
    }
    return !isLab(ctx, product.name);
  });
  ctx.cityFloor = cityTarget(cfg);
  if (ctx.offerHush) {
    if (mem.quietUntil != null) {
      ctx.notes.push("the offer's quiet window: no adverts, seats, upgrades, storage or unlocks until the valuation average is clean");
    } else {
      ctx.notes.push(`round ${ctx.round} is taken first: its own money builds the setup after the accept`);
    }
  }
  return ctx;
}

/** A: the Warehouse and Office APIs first, at any cost. -> true when the pass must stop here. */
export function apisSection(ctx) {
  if (!ctx.shop) {
    return false;
  }
  for (const name of [UNLOCK_NAMES.warehouseApi, UNLOCK_NAMES.officeApi]) {
    if (ctx.unlocks[name]) {
      continue;
    }
    const price = unlockPrice(ctx.table, name);
    if (ctx.funds >= price) {
      ctx.add(
        "found",
        "unlock",
        [name],
        price,
        `${name} is what the lobe works through`,
      );
      ctx.spend(price);
      // builds nothing: off the paid-in capital
      ctx.lobeMemory.apiSpent = numberOrIfFalsy(ctx.lobeMemory.apiSpent, 0) + price;
    } else {
      ctx.notes.push(`${name} costs ${formatBillions(price)} and the corporation holds $${(ctx.funds / 1e9).toFixed(1)}b`);
    }
  }
  if (!ctx.unlocks[UNLOCK_NAMES.warehouseApi]) {
    return true;
  }
  if (!ctx.unlocks[UNLOCK_NAMES.officeApi]) {
    return true;
  }
  return false;
}

/**
 * C: divisions, cities and warehouses in wanted order. A city needs its office, warehouse and
 * working capital above the reserve; ONE city at a time is owed in full (six cities are 36x one
 * city's output), a half-built city's warehouse always is. Existing warehouses go to ctx.sites.
 */
export function citySection(ctx) {
  const {
    configuration: cfg,
    divisions,
    reserve,
    corpConstants: corpConstants,
  } = ctx;
  const officePrice = officeOpenCost(corpConstants);
  const warehousePrice = warehouseOpenCost(corpConstants);
  const workingCapital = Math.max(0, numberOrIfFalsy(cfg.city_working_capital, 0));
  for (const want of ctx.wanted) {
    const division = divisions[want.name];
    if (!division) {
      // the game's division cap counts this pass's own opens: at it, the husk section frees a slot first
      const opensThisPass = ctx.out.filter((action) => action.operationName === "industry").length;
      if (Object.keys(divisions).length + opensThisPass >= maxDivisions(cfg)) {
        continue;
      }
      // a hushed offer buys no setup here; a snipe (snipe.js) opens its industry here, the drone the cities
      if (ctx.offerHush) {
        continue;
      }
      const price = numberOrIfFalsy(want.data.startingCost, Infinity);
      if (ctx.funds - (price + warehousePrice + workingCapital) >= reserve) {
        let why;
        if (want.why) {
          why = `${want.why} is bought on the market: one more ${want.industry} division feeds it`;
        } else {
          why = `round ${want.round} wants a ${want.industry} division`;
        }
        ctx.add(
          "expand",
          "industry",
          [want.industry, want.name],
          price,
          why,
        );
        ctx.spend(price);
      } else {
        ctx.missingSetup.push(`${want.industry} costs ${(price / 1e9).toFixed(0)}b`);
        // out of reach holds nothing under it
        if (!ctx.oweSetup(price)) {
          continue;
        }
      }
      // its cities, warehouses and boosts come next (Sector-12's office and warehouse come with it)
      ctx.oweSetup((ctx.cityFloor - 1) * (officePrice + warehousePrice) + ctx.cityFloor * cityFill(ctx, want));
      continue;
    }
    let cities = division.cities;
    if (!cities) {
      cities = [];
    }
    for (const city of CITIES) {
      const exists = cities.includes(city);
      let holdSetup = false;
      if (ctx.offerHush) {
        holdSetup = true;
      } else if (ctx.snipeSkip && ctx.snipeSkip.has(want.name)) {
        holdSetup = true;
      }
      if (holdSetup) {
        let warehouseStands = false;
        if (exists && division.warehouses && division.warehouses[city]) {
          warehouseStands = true;
        }
        if (!warehouseStands) {
          continue;
        }
      }
      if (!exists) {
        const cityNeed = officePrice + warehousePrice + workingCapital;
        if (ctx.funds - cityNeed < reserve) {
          ctx.missingSetup.push(`${want.name} ${city} costs $${((officePrice + warehousePrice) / 1e9).toFixed(0)}b, an office at ${formatBillions(officePrice)} and a warehouse at ${formatBillions(warehousePrice)}, and $${(workingCapital / 1e9).toFixed(1)}b has to stay behind to run it`);
          // saved for only while the corp earns
          if (!ctx.citySaved && ctx.profitPerSecond > 0) {
            ctx.owed += cityNeed;
            ctx.setupHeld = true;
            ctx.citySaved = true;
            const hoursAway = cityNeed / (ctx.profitPerSecond * 3600);
            let reach = false;
            if (!(ctx.roundHours > 0) || cityNeed <= ctx.roundHorizon) {
              reach = true;
            }
            if (reach) {
              ctx.setupReachable = true;
            }
            let ending = "";
            if (!reach) {
              ending = `, and at ${hoursAway.toFixed(0)} hours of profit away the offer does not wait for it`;
            }
            ctx.notes.push(`${want.name} is saving ${formatBillions(cityNeed)} for ${city}: six cities is thirty-six times the output of one${ending}`);
          } else {
            ctx.oweSetup(officePrice + warehousePrice);
          }
          continue;
        }
        ctx.add(
          "expand",
          "city",
          [want.name, city],
          officePrice,
          `${want.name} opens ${city}: six cities is six times the production multiplier`,
        );
        ctx.spend(officePrice);
      }
      if (!exists || !division.warehouses || !division.warehouses[city]) {
        if (ctx.funds - warehousePrice >= reserve) {
          ctx.add(
            "warehouse",
            "buyWarehouse",
            [want.name, city],
            warehousePrice,
            `${want.name} ${city} needs a warehouse before it can hold anything`,
          );
          ctx.spend(warehousePrice);
        } else {
          ctx.missingSetup.push(`${want.name} ${city} warehouse costs ${formatBillions(warehousePrice)}`);
          // an office with no warehouse pays salaries for nothing: owed in full, outside the horizon
          if (exists) {
            ctx.owed += warehousePrice;
            ctx.setupHeld = true;
            ctx.setupReachable = true;
          } else {
            ctx.oweSetup(warehousePrice);
          }
        }
        continue;
      }
      ctx.sites.push({
        want,
        divisionRead: division,
        city,
        warehouseData: division.warehouses[city],
      });
    }
  }
}

/**
 * E1: Smart Supply the pass the bank can pay it (this pass's input buys come back as cash),
 * Export from round 2, and once public the tribute pair (Shady Accounting, Government
 * Partnership: the dividend stops being a power), one at a time, saved for within save_seconds.
 */
export function unlockSection(ctx) {
  const {
    configuration: cfg,
    shop,
    unlocks,
    table,
    divisions,
  } = ctx;
  if (ctx.offerHush) {
    return;
  }
  if (cfg.buy_smart_supply !== false && shop && !unlocks[UNLOCK_NAMES.smartSupply] && Object.keys(divisions).length) {
    const price = unlockPrice(table, UNLOCK_NAMES.smartSupply);
    const inputCost = ctx.inputBuys.reduce((sum, buy) => sum + buy.cost, 0);
    if (ctx.funds + inputCost - ctx.reserve - ctx.owed >= price) {
      // the input buys come back as cash: smart supply replaces them
      for (const buy of ctx.inputBuys) {
        ctx.out.splice(ctx.out.indexOf(buy), 1);
      }
      ctx.funds += inputCost;
      ctx.add(
        "found",
        "unlock",
        [UNLOCK_NAMES.smartSupply],
        price,
        "smart supply, now that the bank can pay for it: every warehouse buys what its production needs, and the input buyer stands aside",
      );
      ctx.spend(price);
      unlocks[UNLOCK_NAMES.smartSupply] = true;
      for (const [name, division] of Object.entries(divisions)) {
        let warehouses = {};
        if (division && division.warehouses) {
          warehouses = division.warehouses;
        }
        for (const [city, warehouse] of Object.entries(warehouses)) {
          if (warehouse && warehouse.smartSupplyEnabled !== true) {
            ctx.add(
              "supply",
              "smartOn",
              [name, city, true],
              0,
              "smart supply buys exactly the inputs the next cycle needs",
            );
          }
        }
      }
    }
  }
  if (ctx.round >= 2 && shop && !unlocks[UNLOCK_NAMES.export]) {
    const price = unlockPrice(table, UNLOCK_NAMES.export);
    if (ctx.funds - ctx.reserve >= price) {
      ctx.add(
        "found",
        "unlock",
        [UNLOCK_NAMES.export],
        price,
        "export, so Chemicals and Plants move between the divisions",
      );
      ctx.spend(price);
      unlocks[UNLOCK_NAMES.export] = true;
    } else {
      const held = ctx.oweSetup(price);
      let ending = "";
      if (!held) {
        ending = ", and no money is held for it: the profit does not reach it, so the budget goes to what raises profit";
      }
      ctx.notes.push(`${UNLOCK_NAMES.export} waits for ${formatBillions(price)}${ending}`);
    }
  }
  // the tribute pair only on the order: plan/corp/orders.js prices the pair against the hours left
  if (ctx.corporationInfo.public && ctx.order.tributePair === true) {
    for (const name of [UNLOCK_NAMES.shadyAccounting, UNLOCK_NAMES.government]) {
      if (unlocks[name]) {
        continue;
      }
      const price = unlockPrice(table, name);
      if (ctx.budgetLeft() >= price) {
        ctx.add(
          "found",
          "unlock",
          [name],
          price,
          `${name}: the dividend tribute falls, and every later dollar of profit reaches further`,
        );
        ctx.spend(price);
        unlocks[name] = true;
      } else {
        ctx.saveFor(name, price);
      }
      // cheapest first, so the bank fills for one thing
      break;
    }
  }
}
