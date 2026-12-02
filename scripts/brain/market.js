// brain/market.js: what a buy must earn. The stock market's access: what to buy next, when a buy pays back, when the
// trader and its 4S page reads are off. RAM: the cloud's next buy and when a RAM buy pays back. Pure, 0 GB, no ns.

import { isFiniteNumber, nodeMultiplier, lobeState, bitNodeFacts, cashOf, STOCK_ACCESS_PRICES, fourSCost, waitsOnLevel, hoursLeft, hasBitNodeSystem, incomeWindowFull } from "/brain/steps.js";
import { homeRamPrice } from "/core/formulas.js";
import { AUGS, PROGRAMS } from "/core/names.js";
import { incomeOf, bankTotal, isWantedAug, repIsMet, augRepCost, NEUROFLUX_LEVEL_MULTIPLIER } from "/brain/rules.js";
import { numberOrZero, valueOrIfFalsy, valueOrIfMissing } from "/core/helpers.js";

// the HGW lobe's state, or an empty object
function hgwStateOf(world) {
  return valueOrIfFalsy(lobeState(world, "hgw"), {});
}

// Fractions of cash - reserve (REF ram-manager, REF daemon 474)
export const SPEND_FRACTIONS = { hacknet: 0.01, sleeve: 0.1, gang: 0.1 };
export const IDLE_POOL_SLICES = { dnet: 0.05 }; // the dark net farm's fixed share of the idle pool
/** Each spender's fraction of cash - reserve (OPEN under 128 GB places none of them: orders.js lobeOff). The stock book
 * takes all of it, with the 4S API or without. */
export function spendFractions(world) {
  return { ...SPEND_FRACTIONS, stock: valueOrIfFalsy(bitNodeFacts(world).stock, 1) };
}

// What each access adds to the pot's growth an hour, over what runs without it: the trader on prices (plan/stock/trader.js)
// 100%, and the 4S page read 15 points more. The 4S API changes only the trader's input source (same trader, same share):
// 15 points over the trader on prices, 5 over the trader with page reads.
// The API's two rates are bars, not its true return: the test takes the bank of one moment as if it stayed, and an install
// drops it to $1,262. So the API is bought at a $192b bank, $525b while pages are read.
export const BOOK_RETURN_PER_HOUR = {
  tix: 1.0,
  page: 0.15,
  "4s": 0.15,
  "4s+page": 0.05,
};
const TRADER_OFF = 100e9; // other income a second past which the trader adds under 1%, with the 4S API or without

/** The income a second from all but the stock book. */
function otherIncome(world) {
  const stockState = valueOrIfFalsy(lobeState(world, "stock"), {});
  const stockIncome = Math.max(0, numberOrZero(stockState.netPerS));
  return incomeOf(world) - stockIncome;
}

/** The trader is off (orders.js; no TIX is bought). */
export function traderOff(world) {
  return otherIncome(world) > TRADER_OFF;
}

/** The 4S page is read, and its data bought (nextAccessBuy, by payback), on every node.
 * The Eye's PAGE switch (w.pageRead, set each pass by os-brain.js): "on" is a test (no payback test, no infiltration
 * hold: jobs.js), "off" reads on no node; "auto" (or unset) reads on every node. */
function pageNode(world) {
  return world.pageRead !== "off";
}
/** The 4S page is read (the stock lobe asks, the screen lobe reads: jobs.js): on a page node, with TIX and the page's
 * data held and the 4S API not (it gives the exact forecast). */
export function usesFourSPage(world, market) {
  if (market === undefined) {
    market = valueOrIfFalsy(world.market, {});
  }
  return pageNode(world) && market.tix === true && market.page === true && market.fourSApi !== true;
}

/** The stock book is cash a market tick away: outside BN8 all free cash rides it (spendFractions), and the stock lobe
 * sells for a purchase the brain names (orders.js raise), for about 1% of the sale. Only a lobe that reports: one that is
 * away sells nothing. */
export function bookRides(world, market) {
  if (market === undefined) {
    market = valueOrIfFalsy(world.market, {});
  }
  if (market.tix !== true) {
    return false;
  }
  if (bitNodeFacts(world).market) {
    return false;
  }
  const reports = valueOrIfFalsy(world.reports, {});
  return Boolean(reports["stock"]);
}
/** What a purchase may plan on past the reserve: the cash, and the book while it rides. BN8's bank is held whole for market
 * access (rules.js holds): the page's data is the first of it and plans on the bank (jobs.js runDrones). */
export function freeCash(world, reserve) {
  let money;
  if (bookRides(world)) {
    money = bankTotal(world);
  } else {
    money = cashOf(world);
  }
  return Math.max(0, money - reserve);
}
/** The cash in hand past the reserve that no purchase holds. due: the price the brain named for a purchase (S.due); the
 * cash in hand up to it is that purchase's (the stock lobe sold for it), not a fare's and not the cloud's. */
export function freeCashInHand(world, reserve, due) {
  return Math.max(0, cashOf(world) - reserve - numberOrZero(due));
}

/** GAME StockMarket.ts: the next access to buy, or null: none once the 4S API is held, or past TIX with 4S
 * disabled (the option blocks the page data and the API, not TIX). TIX first (it alone builds the market and starts
 * the stock lobe; free TIX, SF8's or the darknet's, is held already), then on a page node the page's data (the WSE
 * account and 4S Market Data: drone/buy-page.js) while it pays back, then the 4S TIX API:
 * a bank past the page's payback goes to the API, else no API is ever bought outside BN8. All outlive an install; a new
 * node resets them. need: what is left to pay. */
export function nextAccessBuy(world) {
  const market = valueOrIfFalsy(world.market, {});
  if (market.tix !== true) {
    return { buy: "tix", cost: STOCK_ACCESS_PRICES.tix, need: STOCK_ACCESS_PRICES.tix };
  }
  let nodeOptions = {};
  if (world.node && world.node.options) {
    nodeOptions = world.node.options;
  }
  if (market.fourSApi === true || nodeOptions.disable4SData === true) {
    return null;
  }
  const pageCost = STOCK_ACCESS_PRICES.wse + STOCK_ACCESS_PRICES.data4s * nodeMultiplier(world, "FourSigmaMarketDataCost");
  const apiCost = fourSCost(world);
  const pageRow = { buy: "page", cost: pageCost, need: pageCost };
  if (market.page !== true && pageNode(world) && accessPays(world, pageRow)) {
    return pageRow;
  }
  return { buy: "4s", cost: apiCost, need: apiCost };
}

/** Market access a pays back (the form of paysBack below): its cost over what it adds to the book's
 * return an hour (on the stock share of the bank left after the buy) is under the larger of an hour and the hours the
 * income past the book needs to earn the cost. No such income (BN8): it buys at once. An unmeasured income buys nothing.
 * No access while the trader is off: it opens nothing, so the access earns nothing. The page's data pays back before the trader on prices grows the bank to the 4S API's price: after the API
 * no page is read. From a $10b casino bank the data is bought at once; past about $18b the API comes first. */
export function accessPays(world, access) {
  if (access.buy === "page" && world.pageRead === "on") {
    return true; // PAGE ON is a test: the data is bought once the bank covers it
  }
  let returnKey = access.buy;
  if (access.buy === "4s" && usesFourSPage(world)) {
    returnKey = "4s+page";
  }
  const gainPerHour = BOOK_RETURN_PER_HOUR[returnKey] * spendFractions(world).stock * (bankTotal(world) - access.cost);
  // the API's rates are bars that already stand for the install, so its bank is the same at every income
  const hoursToApi = Math.log(fourSCost(world) / bankTotal(world)) / Math.log(1 + BOOK_RETURN_PER_HOUR.tix);
  let hours;
  if (access.buy === "4s") {
    hours = 1;
  } else if (access.buy === "page") {
    hours = hoursToApi;
  } else {
    hours = Math.max(1, access.cost / (otherIncome(world) * 3600));
  }
  if (incomeOf(world) === null || traderOff(world)) {
    return false;
  }
  return gainPerHour > 0 && access.cost / gainPerHour < hours;
}

// ---- RAM: the cloud's next buy, and when a RAM buy pays back --------------------------------------

const CLOUD_GB_PRICE = 55e3; // GAME: ServerConstants.BaseCostFor1GBOfRamServer
const CLOUD_MAX = 25; // GAME: ServerConstants.CloudServerLimit, x the node's CloudServerLimit
const CLOUD_MAX_GB = 2 ** 20; // GAME: ServerConstants.CloudServerMaxRam, x the node's CloudServerMaxRam

/** The next cloud buy within `budget`: a new server while under the limit, else the smallest one doubled. Price, count
 * and size follow the node (GAME ServerPurchases.ts: gb x base x CloudServerCost x CloudServerSoftcap^(log2 gb - 6);
 * limit round(25 x CloudServerLimit); max RAM the power of two under 2^20 x CloudServerMaxRam). room: the most GB a
 * new server may have. */
export function nextCloudBuy(world, budget, room = Infinity) {
  const mults = {
    CloudServerCost: 1,
    CloudServerSoftcap: 1,
    CloudServerLimit: 1,
    CloudServerMaxRam: 1,
    ...valueOrIfFalsy(world.node.mults, {}),
  };
  const limit = Math.round(CLOUD_MAX * mults.CloudServerLimit);
  const maxGb = 2 ** Math.floor(Math.log2(Math.round(CLOUD_MAX_GB * mults.CloudServerMaxRam)));
  const myServers = valueOrIfFalsy(world.net.hosts, []).filter((host) => String(host.name).startsWith("ganglion-"));
  function serverCost(gb) {
    return gb * CLOUD_GB_PRICE * mults.CloudServerCost * mults.CloudServerSoftcap ** Math.max(0, Math.log2(gb) - 6);
  }
  if (myServers.length < limit) {
    let gb = 8;
    while (serverCost(gb * 2) <= budget && gb * 2 <= Math.min(maxGb, room)) {
      gb *= 2;
    }
    if (serverCost(gb) <= budget) {
      return {
        operationName: "buy",
        ramGigabytes: gb,
        name: `ganglion-${myServers.length}`,
        cost: serverCost(gb),
      };
    }
    return null;
  }
  const smallest = myServers.sort((first, second) => first.maxGb - second.maxGb)[0];
  if (!smallest) {
    return null; // BN9: the limit is 0
  }
  const upgradeCost = serverCost(smallest.maxGb * 2) - serverCost(smallest.maxGb);
  if (smallest.maxGb * 2 <= maxGb && upgradeCost <= budget) {
    return {
      operationName: "upgrade",
      host: smallest.name,
      ramGigabytes: smallest.maxGb * 2,
      cost: upgradeCost,
    };
  }
  return null;
}

/** The cloud buy a payback test may price: one step, the pool again at most (an upgrade doubles the smallest server, so
 * it is under that). HGW's GB price is what the pool earns as it is today: a server many times the pool does not earn it. */
export function cloudStep(world, budget) {
  return nextCloudBuy(world, budget, numberOrZero(hgwStateOf(world).poolGb));
}

/** A cloud or home RAM buy {operationName, ramGigabytes, cost} past the reserve, or null: at HGW's GB price (its marginal income a GB-second,
 * alloc.js lambda, at most its average) it pays back before the income (rules.js incomeOf) fills what the bank (cash +
 * book) lacks of the reserve, so the held buy comes sooner than the reserve would release it. */
export function paysBack(world, reserve, buy) {
  if (incomeOf(world) > 0) {
    return paysIn(world, buy, (reserve - bankTotal(world)) / incomeOf(world));
  }
  return null;
}
/** A RAM buy {operationName, ramGigabytes, cost} that pays back within `s` seconds at HGW's GB price, or null. An upgrade doubles the server. */
export function paysIn(world, buy, seconds) {
  if (!buy) {
    return null;
  }
  let addedGb;
  if (buy.operationName === "buy") {
    addedGb = buy.ramGigabytes;
  } else {
    addedGb = buy.ramGigabytes / 2;
  }
  if (buy.cost / (addedGb * earningsPerGbSecond(world)) < seconds) {
    return buy;
  }
  return null;
}
/** What a GB earns HGW a second: its marginal price (alloc.js lambda), at most its average. The install line logs it (sequence.js). */
export function earningsPerGbSecond(world, hgwState) {
  if (hgwState === undefined) {
    hgwState = hgwStateOf(world);
  }
  const averagePerGb = numberOrZero(hgwState.incomePerS) / Math.max(1, numberOrZero(hgwState.poolGb));
  return Math.min(numberOrZero(hgwState.gbPricePerS), averagePerGb);
}
// A buy that outlives the install (home RAM above HOME_GB, market access) must pay back within the
// hour; a home step that pays back only before the node ends is bought from spare cash (homePaybackSeconds). Cloud does not outlive it: from held cash it pays back
// inside the hold's fill (paysBack), from the cash in hand no purchase holds (freeCashInHand) it is the cheap GB (22 times under home's at
// 256 GB in BN1) and is not tested, from the stock book within the hour (jobs.js runDrones). Cash short for the aug
// batch needs no cloud rule: once names have their rep the batch is the named purchase and the reserve holds it (rules.js holds).
export const PAYBACK_SECONDS = 3600;
/** The seconds a cloud buy has to pay back in, `s` at most: an install that is ready and waits only for a stop with a known end
 * (w.installReadySeconds: rules.js installRule, set each pass by os-brain.js) deletes the server then. No install time known (no batch over the
 * bar, a step that waits on a hacking level, a hold of hours): `s`, so the cash in hand buys untested. The bar's ease time
 * (view.js easeS) is not used as an install time. */
export function cloudPaybackSeconds(world, seconds = Infinity) {
  return Math.min(seconds, valueOrIfMissing(world.installReadySeconds, Infinity));
}
/** The cheap GB (jobs.js runDrones): the largest step the cash in hand covers, untested; with an install time known (cloudPaybackSeconds),
 * one step of the pool's size that pays back before it. */
export function cloudBuyFromHand(world, hand) {
  if (cloudPaybackSeconds(world) === Infinity) {
    return nextCloudBuy(world, hand);
  }
  return paysIn(world, cloudStep(world, hand), cloudPaybackSeconds(world));
}
/** The home step (it doubles home) pays back within `s` seconds at HGW's GB price. */
export function homePays(world, seconds = PAYBACK_SECONDS) {
  const homeStep = { operationName: "buy", ramGigabytes: world.net.homeGb, cost: homeRamPrice(world.net.homeGb, world.node.mults) };
  return paysIn(world, homeStep, seconds);
}
/** The seconds a home step bought from spare cash may take to pay back (home outlives the installs): the node's
 * time left (steps.js hoursLeft: 6 h less the hours played, a twentieth of them at least), the hour at least. The played time not read: the hour. */
export function homePaybackSeconds(world) {
  let played = world.time;
  if (world.time) {
    played = world.time.played;
  }
  let secondsLeft = 0;
  if (isFiniteNumber(played)) {
    secondsLeft = hoursLeft(world) * 3600;
  }
  return Math.max(PAYBACK_SECONDS, secondsLeft);
}

// no rule needs the program; a stretch of buys, then the drone's 100 ms pause (drone/sing/rebuy.js PAUSE_MS): at most 10
// stretches a second, REBUY_PER_S ($20.48b/s); a burst, short so a buy named meanwhile is in the next one's keep
const REBUY = "ServerProfiler.exe";
const REBUY_STRETCH = 4096;
const REBUY_MS = 10e3;
const REBUY_PER_S = PROGRAMS[REBUY].price * REBUY_STRETCH * 10;
/** The program rebuy's burst for drone/sing/rebuy.js, or null. GAME Singularity.ts:456: 0.0003
 * Int exp a buy, earned in BN5 or with SF5 (Person.ts:184); TOR held; not on a market node (its cash is the book's). Half the income
 * of a full window (steps.js incomeWindowFull), at most the drone's REBUY_PER_S, must pay one stretch of buys a second (4096 x $500k:
 * about 4.4k exp/h), the cash over `keep` one stretch, and cash must not move the next install: no wanted aug with its
 * rep met is left out of the batch, nor the next NeuroFlux level (the brain waits on a gate). The drone spends
 * at most that rate and never the cash under `keep`; maxCost is what it may spend, so the batch and the install do not count it (sequence.js spoken). */
export function rebuyJob(world, keep, step, table, batch) {
  const rate = Math.min(numberOrZero(incomeOf(world)) / 2, REBUY_PER_S);
  const programPrice = PROGRAMS[REBUY].price;
  const stretch = REBUY_STRETCH;
  const isOn = hasBitNodeSystem(world, 5)
    && world.net.tor === true
    && !bitNodeFacts(world).market
    && incomeWindowFull(world)
    && rate >= programPrice * stretch
    && cashOf(world) - keep >= programPrice * stretch
    && !cashCutsBatch(world, step, table, batch);
  if (!isOn) {
    return null;
  }
  return {
    program: REBUY,
    price: programPrice,
    stretch,
    keep,
    ms: REBUY_MS,
    maxCost: (rate * REBUY_MS) / 1000,
  };
}
/** The wanted augs (NeuroFlux aside) neither installed nor in the batch, each true when its rep is met (rules.js repIsMet: held,
 * or a public corp's bribe pays it now): a true is an aug the cash left out (sequence.js install line: cut=cash). */
export function leftOutRepMet(world, step, table, batch) {
  const names = leftOutNames(world, step, table, batch);
  return names.map((augName) => {
    const rep = augRepCost(world, augName, table[augName]);
    return repIsMet(world, table[augName], augName, rep);
  });
}
/** The wanted names (NeuroFlux aside) neither installed nor in the batch: leftOutRepMet's names. */
export function leftOutNames(world, step, table, batch) {
  let installed = [];
  if (world.augs && world.augs.installed) {
    installed = world.augs.installed;
  }
  let batchItems = [];
  if (batch && batch.items) {
    batchItems = batch.items;
  }
  const batchNames = batchItems.map((item) => item.name);
  const held = new Set([...installed, ...batchNames]);
  const augNames = Object.keys(valueOrIfFalsy(table, {}));
  return augNames.filter((augName) => {
    if (augName === AUGS.NEUROFLUX || held.has(augName)) {
      return false;
    }
    return isWantedAug(table[augName], augName, step, world);
  });
}
/** The NeuroFlux level after the batch's own has its rep met (rules.js buyNfg: rep x 1.14^level; repIsMet): only cash left it out. */
function nfgLeftOut(world, table, batch) {
  const row = valueOrIfFalsy(table, {})[AUGS.NEUROFLUX];
  let batchItems = [];
  if (batch && batch.items) {
    batchItems = batch.items;
  }
  const levelsInBatch = batchItems.filter((item) => item.name === AUGS.NEUROFLUX).length;
  let nfgLevel = world.augs;
  if (world.augs) {
    nfgLevel = world.augs.neurofluxLevel;
  }
  const level = numberOrZero(nfgLevel) + levelsInBatch;
  if (!row) {
    return false;
  }
  return repIsMet(world, row, AUGS.NEUROFLUX, augRepCost(world, AUGS.NEUROFLUX, row) * NEUROFLUX_LEVEL_MULTIPLIER ** level);
}
/** Cash cuts the batch: an aug or a NeuroFlux level with its rep met is left out (the rebuy and the corp's dividend read it). */
export function cashCutsBatch(world, step, table, batch) {
  if (leftOutRepMet(world, step, table, batch).includes(true)) {
    return true;
  }
  return nfgLeftOut(world, table, batch);
}

/** HGW earns and reports RAM it cannot use (GB price 0, idle GB lent to exp): more RAM earns nothing. Not on a step that waits on a hacking level (steps.js waitsOnLevel):
 * there the exp farm takes every GB and exp is what binds, so RAM is bought as on a step where money binds (no exp price
 * per dollar is stated). Before hack money lands (the first prep of a save or an install: no target is ready, so the price
 * is 0) it is no reading. step absent: no level step. */
export function ramIsIdle(world, step) {
  const hgwState = hgwStateOf(world);
  let onLevelStep = false;
  if (step) {
    onLevelStep = Boolean(waitsOnLevel(step, world));
  }
  return !onLevelStep && hgwState.gbPricePerS === 0 && numberOrZero(hgwState.idleGb) > 0 && hgwState.incomePerS > 0;
}
