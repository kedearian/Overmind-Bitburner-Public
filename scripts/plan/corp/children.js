// plan/corp/children.js: the corp's small shared helpers and its child map. Boost needs,
// round readiness, profit growth, the dividend ladder, and which
// worker/corp child runs each kind of action (one API group each, so no file prices past
// 61.6 GB: the RAM design; the snipe drone's 71.6 is the one exception, padded only while pending). Pure, 0 GB.
// Gotcha: imports no section file (the game refuses circular imports); the decide pipeline
// that runs the sections lives in plan/corp/finance.js.

import { BOOST_MATERIALS, CITIES, UNLOCK_NAMES, boostQuantities, officeOpenCost, warehouseOpenCost } from "/plan/corp/data.js";
import { outputFraction } from "/plan/corp/money.js";
import { numberOrIfFalsy } from "/core/helpers.js";

// Number(object[key]) when the object exists; the fallback when the object is missing or the number is 0 or NaN
function fieldNumberOrIfFalsy(object, key, fallback) {
  if (!object) {
    return fallback;
  }
  return numberOrIfFalsy(object[key], fallback);
}

/**
 * What every warehouse still wants of the four boosts, per division: cities full (95% of the
 * optimizer's target), cities in all, and each shortfall with its price and room. The
 * configured share is a wish: the inputs' and the output's shares come off first.
 */
export function boostNeeds(wanted, divisions, table, cfg) {
  const result = {};
  for (const want of wanted) {
    const division = divisions[want.name];
    if (!division) {
      continue;
    }
    let wish;
    if (want.data.makesProducts) {
      wish = numberOrIfFalsy(cfg.boost_storage_fraction_product, 0.5);
    } else {
      wish = numberOrIfFalsy(cfg.boost_storage_fraction, 0.8);
    }
    const inputWish = Math.max(0, numberOrIfFalsy(cfg.input_storage_fraction, 0));
    const fraction = Math.max(0, Math.min(wish, 1 - outputFraction(cfg) - inputWish));
    const state = { done: 0, total: 0, needs: [] };
    let warehouses = division.warehouses;
    if (!warehouses) {
      warehouses = {};
    }
    for (const [city, warehouse] of Object.entries(warehouses)) {
      if (!warehouse) {
        continue;
      }
      state.total += 1;
      let materials = {};
      if (division.materials && division.materials[city]) {
        materials = division.materials[city];
      }
      const targets = boostQuantities(want.data, table.materials, warehouse.size * fraction);
      const ceiling = (1 - outputFraction(cfg)) * numberOrIfFalsy(warehouse.size, 0);
      let filled = true;
      for (const name of BOOST_MATERIALS) {
        let target = targets[name];
        if (!target) {
          target = 0;
        }
        const stored = fieldNumberOrIfFalsy(materials[name], "stored", 0);
        const size = fieldNumberOrIfFalsy(table.materials[name], "size", 1);
        const room = Math.max(0, Math.floor((ceiling - warehouse.sizeUsed) / size));
        // a short boost with no room to buy into is as full as the warehouse allows
        if (target > 0 && stored < target * 0.95 && room >= 1) {
          filled = false;
        }
        const need = target - stored;
        if (need < 1) {
          continue;
        }
        const price = fieldNumberOrIfFalsy(materials[name], "marketPrice", 0);
        const free = Math.max(0, ceiling - numberOrIfFalsy(warehouse.sizeUsed, 0));
        state.needs.push({
          city,
          name,
          target,
          stored,
          need,
          price,
          room,
          free,
          size,
        });
      }
      if (filled) {
        state.done += 1;
      }
    }
    result[want.name] = state;
  }
  return result;
}

// the market price of the boost room one shortfall can still use
function shortfallCost(total, shortfall) {
  const amount = Math.min(numberOrIfFalsy(shortfall.need, 0), numberOrIfFalsy(shortfall.room, 0));
  return total + amount * numberOrIfFalsy(shortfall.price, 0);
}

/**
 * Whether the round's setup is complete (it starts the offer clock): cities and warehouses to
 * the floor,
 * boosts; Export from round 2; products_before_offer finished from round 3.
 */
export function roundReady({
  round,
  wanted,
  divisions,
  boostState,
  unlocks,
  productsFinished,
  configuration: cfg,
  missingSetup,
  cityGoal,
  offer = 0,
  funds = 0,
  officePrice = 4e9,
  warehousePrice = 5e9,
}) {
  const why = [];
  // the price of what is missing, when it is only divisions, cities and warehouses
  let short = 0;
  // anything missing that money alone does not buy at a known price
  let other = false;
  const cityFloor = Math.max(1, Math.min(CITIES.length, numberOrIfFalsy(cityGoal, CITIES.length)));
  if (missingSetup && missingSetup.length) {
    why.push(`funds for ${missingSetup[0]}`);
  }
  for (const want of wanted) {
    const division = divisions[want.name];
    if (!division) {
      why.push(`the ${want.industry} division`);
      // Sector-12's come with it
      short += numberOrIfFalsy(want.data.startingCost, Infinity) + (cityFloor - 1) * (warehousePrice + officePrice);
      continue;
    }
    const cityWant = cityFloor;
    let cityList = division.cities;
    if (!cityList) {
      cityList = [];
    }
    const cities = cityList.length;
    if (cities < cityWant) {
      why.push(`${want.name} in ${cities} of ${cityWant} cities`);
      short += (cityWant - cities) * officePrice;
    }
    let warehouses = division.warehouses;
    if (!warehouses) {
      warehouses = {};
    }
    const houses = Object.values(warehouses).filter(Boolean).length;
    if (houses < cityWant) {
      why.push(`${want.name} has ${houses} of ${cityWant} warehouses`);
      short += (cityWant - houses) * warehousePrice;
    }
    // seats and research are the allocator's (priced growth): they never gate the round
    const boosts = boostState[want.name];
    if (boosts && boosts.total && boosts.done < boosts.total && !want.data.makesProducts) {
      why.push(`${want.name} boost materials in ${boosts.done} of ${boosts.total} cities`);
      // boosts are bought with money: priced at market for the room each city has
      let shortfalls = boosts.needs;
      if (!shortfalls) {
        shortfalls = [];
      }
      const cost = shortfalls.reduce(shortfallCost, 0);
      if (cost > 0) {
        short += cost;
      } else {
        other = true;
      }
    }
  }
  if (round >= 2 && !unlocks[UNLOCK_NAMES.export]) {
    why.push("the Export unlock");
    other = true;
  }
  let need = 0;
  if (Array.isArray(cfg.products_before_offer)) {
    need = numberOrIfFalsy(cfg.products_before_offer[round], 0);
  }
  if (round >= 3 && productsFinished < need) {
    why.push(`${productsFinished} of ${need} products finished`);
    other = true;
  }
  // only money missing and the offer pays it many times over: the round is ready, its own money builds the rest.
  // Only when the funds can't: a private valuation counts 10e9 + funds / 3 (Corporation.ts:213), so a large seed in
  // funds would read the round ready at once and the offer would fall as setup spent it
  const multiple = numberOrIfFalsy(cfg.ready_offer_multiple, 0);
  if (why.length && !other && multiple > 0 && short > 0 && Number.isFinite(short) && offer >= multiple * short && !(numberOrIfFalsy(funds, 0) >= short)) {
    return { ready: true, why: `only $${(short / 1e9).toFixed(0)}b of setup left and the offer pays it ${Math.floor(offer / short)} times` };
  }
  let message;
  if (why.length) {
    message = `waiting for ${why.slice(0, 3).join(", ")}`;
  } else {
    message = "the round's setup is complete";
  }
  return { ready: why.length === 0, why: message };
}

/** The span a growth reading is taken over, and how much history is kept for it. */
const GROWTH_MIN_MS = 10 * 60 * 1000;
export const GROWTH_KEEP_MS = 45 * 60 * 1000;

/** The samples at each end of the log whose median profit a growth reading uses: a dip of up to 8 readings moves neither. */
const GROWTH_END_SAMPLES = 17;

/**
 * Profit growth per hour from [ms, profit] samples (oldest first). Leading samples without profit are skipped; then
 * the median profit of the oldest and of the newest GROWTH_END_SAMPLES (fewer in a short log) is read over the span
 * between their middle samples, which must be at least GROWTH_MIN_MS (a cycle moves profit by percents). A public
 * corp's profit drops by orders of magnitude for a few readings every few minutes, so one sample at either end must
 * not set the reading. Null without enough history or with no profit now: read as young.
 */
export function profitGrowth(log) {
  if (!Array.isArray(log)) {
    return null;
  }
  const firstProfit = log.findIndex((sample) => Number(sample[1]) > 0);
  let kept = [];
  if (firstProfit >= 0) {
    kept = log.slice(firstProfit);
  }
  const endCount = Math.min(GROWTH_END_SAMPLES, Math.floor(kept.length / 2));
  if (endCount < 1) {
    return null;
  }
  const middle = Math.floor(endCount / 2);

  // the middle sample's time and the median profit of one end of the log
  function readEnd(part) {
    const at = numberOrIfFalsy(part[middle][0], 0);
    const profits = part.map((sample) => numberOrIfFalsy(sample[1], 0));
    profits.sort((first, second) => first - second);
    return { at, profit: profits[middle] };
  }

  const oldest = readEnd(kept.slice(0, endCount));
  const latest = readEnd(kept.slice(-endCount));
  if (latest.at - oldest.at < GROWTH_MIN_MS) {
    return null;
  }
  if (!(latest.profit > 0) || !(oldest.profit > 0)) {
    return null;
  }
  return Math.pow(latest.profit / oldest.profit, 3.6e6 / (latest.at - oldest.at));
}

/**
 * The dividend rate for a corp growing x`growth` an hour: first band it clears. What reaches
 * us is (ownership x rate x profit x 10)^(1 - tribute), so a young corp keeps its money; the
 * shipped ladder stops at 1% (a higher band locks itself in through lower growth). No reading = young.
 */
export function dividendRateFor(growth, ladder, fallback = 0.3) {
  let bands = [];
  if (Array.isArray(ladder)) {
    bands = ladder.filter((band) => Array.isArray(band) && band.length === 2);
  }
  if (!bands.length) {
    return fallback;
  }
  let readGrowth = Infinity;
  if (Number.isFinite(growth)) {
    readGrowth = growth;
  }
  for (const [at, rate] of bands) {
    if (readGrowth >= Number(at)) {
      return Math.max(0, Math.min(1, numberOrIfFalsy(rate, 0)));
    }
  }
  const lastBand = bands[bands.length - 1];
  return Math.max(0, Math.min(1, numberOrIfFalsy(lastBand[1], 0)));
}

/** The child that runs each kind of action. The ops are `sway`/`ship`, never the leaf names. */
export const CHILDREN = {
  found: "worker/corp/found.js",
  expand: "worker/corp/expand.js",
  warehouse: "worker/corp/warehouse.js",
  supply: "worker/corp/supply.js",
  office: "worker/corp/office.js",
  shed: "worker/corp/shed.js",
  grow: "worker/corp/grow.js",
  study: "worker/corp/study.js",
  sell: "worker/corp/sell.js",
  product: "worker/corp/product.js",
  sellProduct: "worker/corp/sell-product.js",
  ship: "worker/corp/ship.js",
  welfare: "worker/corp/welfare.js",
  finance: "worker/corp/finance.js",
  cash: "worker/corp/cash.js",
  snipe: "worker/corp/snipe.js",
};

/** The snipe drone's static RAM (worker/corp/snipe.js): the pad the brain holds while the snipe is pending. */
export const SNIPE_RAM_GB = 71.6;

/** The read children that turn the game into the snapshot (books carries the offices and warehouses too: one round trip fewer a pass). */
export const READER_FILES = { books: "worker/corp/read-books.js", stock: "worker/corp/read-stock.js", shop: "worker/corp/read-shop.js" };

/** Every child file, for the copy step and the RAM guard. */
export const CHILD_FILES = [...Object.values(READER_FILES), ...Object.values(CHILDREN)];

/**
 * Child run order in one pass: a city before its warehouse, a warehouse before its supply,
 * hires before jobs, investors after the pass's purchases raised their numbers, and the snipe
 * drone last: the pass waits on it, so nothing else spends in its office cycle. The bribe (cash) right after the sales:
 * the plan prices it first (finance.js bribeSection) on the funds the pass read, and the game refuses one past the funds
 * at pay time (Actions.ts:638), so it pays before the later children and corp cycles move the funds.
 */
export const CHILD_ORDER = [
  "found",
  "shed",
  "cash",
  "welfare",
  "expand",
  "warehouse",
  "supply",
  "office",
  "grow",
  "study",
  "sell",
  "product",
  "sellProduct",
  "ship",
  "finance",
  "snipe",
];

// a child's place in CHILD_ORDER; a child not on the list goes last
function orderOf(child) {
  const index = CHILD_ORDER.indexOf(child);
  if (index < 0) {
    return CHILD_ORDER.length;
  }
  return index;
}

/** A plan's actions grouped by child in CHILD_ORDER, each group keeping its actions to match answers. */
export function groupByChild(actions) {
  const byChild = new Map();
  for (const action of actions) {
    let group = byChild.get(action.child);
    if (!group) {
      group = { child: action.child, operationCalls: [], actions: [] };
      byChild.set(action.child, group);
    }
    group.operationCalls.push({ operationName: action.operationName, args: action.args });
    group.actions.push(action);
  }
  const groups = [...byChild.values()];
  return groups.sort((first, second) => orderOf(first.child) - orderOf(second.child));
}

/**
 * Required materials a division buys on the market (buyAmount > 0). Market stock is quality 1,
 * and a product sells on min(rating, avgQuality x sqrt(rating)): a starved feeder caps it.
 */
export function inputsBought(division, industryData) {
  const bought = new Set();
  let required = {};
  if (industryData && industryData.requiredMaterials) {
    required = industryData.requiredMaterials;
  }
  const needs = Object.keys(required);
  if (!needs.length) {
    return [];
  }
  let materialsByCity = {};
  if (division && division.materials) {
    materialsByCity = division.materials;
  }
  for (const city of Object.keys(materialsByCity)) {
    for (const name of needs) {
      const material = division.materials[city][name];
      if (material && Number(material.buyAmount) > 0) {
        bought.add(name);
      }
    }
  }
  return [...bought];
}
export function buyingInputs(division, industryData) {
  return inputsBought(division, industryData).length > 0;
}

/** The fewest cities a round calls itself done with: a floor, never a ceiling (a city is the best buy here). */
export function cityTarget(cfg) {
  let rounds;
  if (cfg) {
    rounds = Number(cfg["round_cities"]);
  } else {
    rounds = Number(cfg);
  }
  if (!Number.isFinite(rounds) || rounds < 1) {
    return CITIES.length;
  }
  return Math.max(1, Math.min(CITIES.length, Math.floor(rounds)));
}

/** Standing = six cities and a warehouse in each (existing is not enough: one opened per pass reached sixteen). */
export function isDivisionStanding(division) {
  if (!division) {
    return false;
  }
  let cities = division.cities;
  if (!cities) {
    cities = [];
  }
  if (cities.length < CITIES.length) {
    return false;
  }
  let warehouses = division.warehouses;
  if (!warehouses) {
    warehouses = {};
  }
  return Object.values(warehouses).filter(Boolean).length >= CITIES.length;
}

/** Divisions of one feeder industry the chain could use: Infinity when it feeds a product (the flat cap binds). */
export function feederCap(industry, wanted, table, perProduct = Infinity) {
  let industryData = null;
  if (table && table.industries) {
    industryData = table.industries[industry];
  }
  let makes = [];
  if (industryData && industryData.producedMaterials) {
    makes = industryData.producedMaterials;
  }
  // a product's feeder: perProduct a consuming product division (Infinity unless asked)
  for (const material of makes) {
    const consumerList = wanted.filter((other) => {
      if (!other.data.makesProducts) {
        return false;
      }
      let required = other.data.requiredMaterials;
      if (!required) {
        required = {};
      }
      return Number(required[material]) > 0;
    });
    const consumers = consumerList.length;
    if (consumers) {
      return Math.max(1, Math.ceil(perProduct * consumers));
    }
  }
  let need = 0;
  for (const material of makes) {
    let sum = 0;
    for (const want of wanted) {
      if (want.industry === industry) {
        continue;
      }
      let required = want.data.requiredMaterials;
      if (!required) {
        required = {};
      }
      const perUnit = numberOrIfFalsy(required[material], 0);
      if (perUnit > 0) {
        sum += perUnit;
      }
    }
    need = Math.max(need, sum);
  }
  return Math.max(1, Math.ceil(need));
}


/** A whole new division: the industry, five more offices, five more warehouses (Sector-12's come with it, Division.ts:92-100). */
export function divisionSetupCost(industryData, corpConstants) {
  const startingCost = fieldNumberOrIfFalsy(industryData, "startingCost", 0);
  return startingCost + (CITIES.length - 1) * (officeOpenCost(corpConstants) + warehouseOpenCost(corpConstants));
}

