// plan/corp/snipe.js: the warehouse-first spike (cfg switch `snipe`). A city's warehouse counts toward the recoupable value
// only once its office stands (Division.ts:139-148), so warehouses one cycle and their offices the next show +0.5e9 of
// assets a city in the office's cycle: +1.575e13 of cycle valuation (x315e3, Corporation.ts:216) that the ten-cycle mean
// (Constants.ts:73) carries into the offer. The lobe decides, the drone (worker/corp/snipe.js) times it: the round's
// division's other cities are held (ctx.snipeSkip), one {child: "snipe", operationName: "run"} carries the sequence. Modes: "off";
// "path" rounds 1 to list_after_round back to back, every other spend paused until the listing. A later strike adds
// Restaurant husks (their offices land in one cycle, the spikes add) and runs when it prices over PRICED x the offer: the
// warehouse cycle loses its profit term (an assetDelta under 0 counts nothing). The last round is never struck: it waits for
// the first product. A hold gives up after snipe_hold_minutes. Pure, 0 GB.

import { CITIES, DIVISION_NAMES, UNLOCK_NAMES, maxDivisions, listAfterRound, officeOpenCost, warehouseOpenCost } from "/plan/corp/data.js";
import { isHusk, HUSK_VALUATION_STEP } from "/plan/corp/husk.js";
import { isBuyAction } from "/plan/corp/supply.js";
import { numberOrIfFalsy, valueOrIfFalsy } from "/core/helpers.js";

const HOME = "Sector-12"; // a new division comes with its Sector-12 office and warehouse (Division.ts:92-100)
const SPIKED = 5; // round 1's accept needs this many times the offer read before the warehouses
const LATER = 1.25; // a later round's: the offer swings +-10% a cycle, a spike past this is no noise
const PRICED = 1.5; // a later strike runs when its priced offer clears this many times the offer now
const CITY_SPIKE = 0.5e9 / 10 * 315e3; // one city's office-cycle valuation: +0.5e9 assets over a 10 s cycle, x315e3, before the node's multiplier
const MODES = ["off", "path"];

/** The snipe mode; throws on one not built. */
function snipeMode(cfg) {
  let mode = "off";
  if (cfg && cfg.snipe !== undefined) {
    mode = cfg.snipe;
  }
  if (!MODES.includes(mode)) {
    throw new Error(`corp snipe "${mode}" is not built: ${MODES.join(", ")}`);
  }
  return mode;
}

/** Has this round's snipe finished? */
function isRoundDone(mem, round) {
  let doneRounds = [];
  if (mem && mem.snipeDone) {
    doneRounds = mem.snipeDone;
  }
  return doneRounds.includes(round);
}

/** The table's industry rows, or an empty object. */
function industriesOf(table) {
  if (table && table.industries) {
    return table.industries;
  }
  return {};
}

// A strike still open (the brain pads its GB). The round: the offer's or, if later, the keep's next (a failed pass reads none).
export function snipePending(cfg, mem, corp, offer) {
  const mode = snipeMode(cfg);
  let offerRound = 1;
  if (offer) {
    offerRound = numberOrIfFalsy(offer.round, 1);
  }
  const firstOpenRound = [1, 2, 3, 4, 5].find((roundNumber) => !isRoundDone(mem, roundNumber));
  const round = Math.max(offerRound, firstOpenRound);
  if (mode === "off") {
    return false;
  }
  if (corp && corp.public) {
    return false;
  }
  if (round > listAfterRound(cfg)) {
    return false;
  }
  if (isRoundDone(mem, round)) {
    return false;
  }
  if (round === 1) {
    return true;
  }
  // a miss is its round's: the next round strikes again
  if (mem && mem.snipeMiss === round) {
    return false;
  }
  return true;
}

/** When the strike round's hold gives up (ms), or null with no hold clock running (none started, or between rounds). */
export function snipeHoldEnd(cfg, mem) {
  if (mem && mem.snipeHold != null) {
    return mem.snipeHold + numberOrIfFalsy(cfg.snipe_hold_minutes, 10) * 60e3;
  }
  return null;
}

/**
 * A later round's strike: the held cities, then husks while slots, names and cash last (each lifts the offer 3x its
 * price), until `enough` x the offer prices. Path sells the spent husks first (half back, their slots free). -> plan | null
 */
function strikePlan(ctx, round, cash, enough = Infinity, keep = 0) {
  const { corporationInfo: corp, configuration: cfg, corpConstants: corpConstants, table, divisions } = ctx;
  const officePrice = officeOpenCost(corpConstants);
  const warehousePrice = warehouseOpenCost(corpConstants);
  // c.valuation holds the node's CorporationValuation (Corporation.ts:223); the spike and the lost profit term are priced before it
  const offerRead = valueOrIfFalsy(ctx.snap.offer, {});
  const offer = numberOrIfFalsy(offerRead.funds, 0);
  const valuation = numberOrIfFalsy(corp.valuation, 0) / valueOrIfFalsy(ctx.valuationMult, 1);
  const industry = String(valueOrIfFalsy(cfg.husk_industry, "Restaurant"));
  const data = industriesOf(table)[industry];
  if (!(offer > 0 && valuation > 0) || !data) {
    return null;
  }

  function isConfigName(name) {
    const entries = valueOrIfFalsy(cfg.divisions, []);
    return entries.some((entry) => entry.name === name);
  }

  function isFreshHusk(name) {
    const division = valueOrIfFalsy(divisions[name], {});
    const cities = valueOrIfFalsy(division.cities, [HOME]);
    return cities.length <= 1;
  }

  const want = ctx.wanted.find((wanted) => wanted.round === round && isConfigName(wanted.name));
  let opening = false;
  if (want && !divisions[want.name]) {
    if (ctx.out.some((action) => action.operationName === "industry" && action.args[1] === want.name)) {
      opening = true;
    }
  }
  let heldCities = [];
  if (want && (divisions[want.name] || opening)) {
    const wantDivision = valueOrIfFalsy(divisions[want.name], {});
    const builtCities = valueOrIfFalsy(wantDivision.cities, [HOME]);
    heldCities = CITIES.filter((city) => !builtCities.includes(city));
  }
  // a husk with offices past Sector-12 is spent and sold; one with Sector-12 alone (a run that landed no office) is struck again
  const pool = Object.keys(divisions).filter((name) => isHusk(name, cfg));
  const fresh = pool.filter(isFreshHusk);
  const recycle = pool.filter((name) => !fresh.includes(name));
  const configEntries = valueOrIfFalsy(cfg.divisions, []);
  const nextRoundWaits = configEntries.some((entry) => Number(entry.round) === round + 1 && !divisions[entry.name]);
  const start = numberOrIfFalsy(data.startingCost, Infinity);
  const sites = (CITIES.length - 1) * (officePrice + warehousePrice);

  function huskCost(name) {
    let openPrice = start;
    if (fresh.includes(name)) {
      openPrice = 0;
    }
    return openPrice + sites;
  }

  let left = cash - heldCities.length * (officePrice + warehousePrice);
  if (left < 0) {
    return null;
  }
  left -= keep; // the next division's price binds the husks only: the held cities are the strike itself
  let openingSlot = 0;
  if (opening) {
    openingSlot = 1;
  }
  let nextRoundSlot = 0;
  if (nextRoundWaits) {
    nextRoundSlot = 1;
  }
  // the next division's and one product one's: later earners claim husks
  const productSlot = Math.min(1, Math.max(0, numberOrIfFalsy(cfg.private_product_divisions_max, 0) - 1));
  let slots = maxDivisions(cfg) - (Object.keys(divisions).length - recycle.length) - openingSlot - nextRoundSlot - productSlot;
  const themeNames = valueOrIfFalsy(DIVISION_NAMES[industry], []);
  const unusedThemeNames = themeNames.filter((name) => !divisions[name] || recycle.includes(name));
  const names = [...fresh, ...unusedThemeNames];
  const huskLift = (CITIES.length - 1) * CITY_SPIKE / 10 * (offer / valuation); // the offer one husk lifts, before the site multiplier
  // the office cycle's spike against the warehouse cycle's lost profit term (the lesser of profit and the spend over
  // the cycle), both under the site multiplier, over the ten-cycle mean
  let kept = 0;
  for (const [divisionName, division] of Object.entries(divisions)) {
    if (recycle.includes(divisionName)) {
      continue;
    }
    const cityCount = valueOrIfFalsy(division.cities, []).length;
    const warehouseCount = Object.values(valueOrIfFalsy(division.warehouses, {})).filter(Boolean).length;
    kept = kept + cityCount + warehouseCount;
  }

  function priceFor(huskCount) {
    const opened = names.slice(0, huskCount).filter((name) => !fresh.includes(name)).length;
    const cities = heldCities.length + huskCount * (CITIES.length - 1);
    const lost = 315e3 * Math.min(ctx.profitPerSecond, (cities * warehousePrice + opened * start) / 10);
    const growth = Math.pow(HUSK_VALUATION_STEP, kept + 2 * cities + 2 * opened);
    return { cities, priced: offer * (1 + ((cities * CITY_SPIKE - lost) * growth) / 10 / valuation) };
  }

  const husks = [];
  while (true) {
    const huskName = names[husks.length];
    if (!huskName) {
      break;
    }
    if (!(slots > 0) && !fresh.includes(huskName)) {
      break;
    }
    const cost = huskCost(huskName);
    if (!(left >= cost)) {
      break;
    }
    if (!(huskLift >= 3 * cost)) {
      break;
    }
    if (!(priceFor(husks.length).priced < enough * offer)) {
      break;
    }
    husks.push(huskName);
    if (!fresh.includes(huskName)) {
      slots -= 1;
    }
    left -= cost;
  }
  const toOpen = husks.filter((name) => !fresh.includes(name));
  const totalCost = heldCities.length * (officePrice + warehousePrice) + husks.length * sites + toOpen.length * start;
  return {
    want,
    held: heldCities,
    husks,
    open: toOpen,
    recycle,
    ...priceFor(husks.length),
    offer,
    industry,
    start,
    cost: totalCost,
  };
}

/**
 * Before the pipeline: hold the round's division's cities; round 1 orders its drone here, a later round in snipeAfter on
 * what the pipeline left. -> "hold" | "strike" | null.
 */
export function snipeSection(ctx) {
  const { corporationInfo: corp, configuration: cfg, lobeMemory: mem, corpConstants: corpConstants, now } = ctx;
  const mode = snipeMode(cfg);
  const round = ctx.offerRound;
  // one retry of a priced miss once the strike clears
  if (
    mode === "path"
    && mem.snipeMiss === round
    && round < listAfterRound(cfg)
    && !mem.snipeRetried
    && !corp.public
    && /no strike priced/.test(valueOrIfFalsy(mem.snipeWhy, ""))
  ) {
    const plan = strikePlan(
      ctx,
      round,
      Infinity,
      PRICED,
    );
    if (plan && plan.cities && plan.priced >= PRICED * plan.offer) {
      mem.snipeRetried = round;
      delete mem.snipeMiss;
    }
  }
  if (mode === "off") {
    return null;
  }
  if (corp.public) {
    return null;
  }
  if (round > listAfterRound(cfg)) {
    return null;
  }
  if (isRoundDone(mem, round)) {
    return null;
  }
  if (round > 1 && mem.snipeMiss === round) {
    return null;
  }
  const want = ctx.wanted.find((wanted) => wanted.round === round);
  if (round > 1) {
    // a Set even empty: plan/corp/husk.js builds no husk the strike would
    if (want) {
      ctx.snipeSkip = new Set([want.name]);
    } else {
      ctx.snipeSkip = new Set([]);
    }
    return "strike";
  }
  if (!want) {
    return null;
  }
  const division = ctx.divisions[want.name];

  function finishRoundOne(reason) {
    const doneRounds = [...valueOrIfFalsy(mem.snipeDone, []), 1];
    mem.snipeDone = doneRounds;
    mem.snipeWhy = reason;
    delete mem.snipeHold;
    ctx.notes.push(`snipe: ${reason}`);
    return null;
  }

  let builtCities;
  if (division) {
    builtCities = valueOrIfFalsy(division.cities, []);
  } else {
    builtCities = [HOME];
  }
  const cities = CITIES.filter((city) => !builtCities.includes(city));
  if (!cities.length) {
    return finishRoundOne(`nothing to spike: ${want.name} stands in every city`);
  }
  if (mem.snipeHold == null) {
    mem.snipeHold = now;
  }
  const holdMinutes = numberOrIfFalsy(cfg.snipe_hold_minutes, 10);
  if (now - mem.snipeHold >= holdMinutes * 60e3) {
    return finishRoundOne(`gave up after ${holdMinutes} min with no drone run: the normal build opens the cities`);
  }
  ctx.snipeSkip = new Set([want.name]);
  const cost = cities.length * (officeOpenCost(corpConstants) + warehouseOpenCost(corpConstants));
  // citySection opens it this pass and pays it
  let industryPrice = 0;
  if (!division) {
    industryPrice = numberOrIfFalsy(want.data.startingCost, Infinity);
  }
  if (ctx.budgetLeft() < cost + industryPrice) {
    ctx.notes.push(`snipe: holding ${want.name}'s cities for $${(cost / 1e9).toFixed(0)}b of warehouses and offices`);
    return "hold";
  }
  const order = {
    divisions: [{ name: want.name, cities }],
    minSpike: SPIKED,
    round: 1,
  };
  ctx.add(
    "snipe",
    "run",
    [order],
    cost,
    `${want.name}'s ${cities.length} cities warehouse-first: the snipe drone takes round 1 on the spike`,
  );
  ctx.spend(cost);
  return "hold";
}

/** Order a later round's strike from the funds the kept actions leave (path keeps the next division's price). -> ordered? */
function strikeOrder(ctx, round) {
  const { corporationInfo: corp, configuration: cfg, lobeMemory: mem, corpConstants: corpConstants, table, now } = ctx;
  const holdMinutes = numberOrIfFalsy(cfg.snipe_hold_minutes, 10);
  if (mem.snipeHold == null) {
    mem.snipeHold = now;
  }

  function missRound(reason) {
    mem.snipeMiss = round;
    mem.snipeWhy = reason;
    delete mem.snipeHold;
    ctx.notes.push(`snipe: ${reason}`);
    return false;
  }

  // the miss ends the pause and the round's own rule takes it once a product is finished
  if (round === listAfterRound(cfg)) {
    return missRound(`round ${round} waits for the first product`);
  }
  if (now - mem.snipeHold >= holdMinutes * 60e3) {
    return missRound(`round ${round}: gave up after ${holdMinutes} min with no drone run`);
  }
  const configEntries = valueOrIfFalsy(cfg.divisions, []);
  const nextEntry = configEntries.find((entry) => Number(entry.round) === round + 1 && !ctx.divisions[entry.name]);
  let nextData = null;
  if (nextEntry) {
    nextData = industriesOf(table)[nextEntry.industry];
  }
  let keep = 0;
  if (nextData) {
    const sitePrice = (CITIES.length - 1) * (officeOpenCost(corpConstants) + warehouseOpenCost(corpConstants));
    keep = numberOrIfFalsy(nextData.startingCost, 0) + sitePrice;
  }
  const funds = numberOrIfFalsy(corp.funds, 0);
  const reserve = ctx.reserve;
  let alreadyOrdered = 0;
  for (const action of ctx.out) {
    alreadyOrdered = alreadyOrdered + numberOrIfFalsy(action.cost, 0);
  }
  const plan = strikePlan(
    ctx,
    round,
    funds - reserve - alreadyOrdered,
    Infinity,
    keep,
  );
  if (!plan || !plan.cities) {
    ctx.notes.push(`snipe: round ${round}'s strike waits for funds`);
    return false;
  }
  // path waits for nothing more (its paused corp earns nothing): the round's own rule takes it from here
  const pricedText = `$${(plan.priced / 1e12).toFixed(1)}t on $${(plan.offer / 1e12).toFixed(1)}t`;
  if (plan.priced < PRICED * plan.offer) {
    return missRound(`round ${round}: no strike priced (${pricedText})`);
  }
  for (const name of plan.recycle) {
    ctx.add(
      "shed",
      "shed",
      [name],
      0,
      `${name} is sold for its slot: a spent husk spikes no more, a fresh one does`,
    );
  }
  for (const name of plan.open) {
    ctx.add(
      "expand",
      "industry",
      [plan.industry, name],
      plan.start,
      `${name}, a husk for round ${round}'s strike`,
    );
  }
  const targets = [];
  if (plan.held.length) {
    targets.push({ name: plan.want.name, cities: plan.held });
  }
  for (const name of plan.husks) {
    targets.push({ name, cities: CITIES.filter((city) => city !== HOME) });
  }
  ctx.add(
    "snipe",
    "run",
    [{ divisions: targets, minSpike: LATER, round }],
    plan.cost - plan.open.length * plan.start,
    `round ${round} on ${plan.cities} cities warehouse-first (${plan.husks.length} husks): priced ${pricedText}`,
  );
  return true;
}

/** Paused: free ops, a bribe, the snipe, named openings; no free op whose unlock the pause dropped (setSmartSupply, exports throw). */
export function pausedActions(ctx) {
  function isConfigName(name) {
    const entries = valueOrIfFalsy(ctx.configuration.divisions, []);
    return entries.some((entry) => entry.name === name);
  }

  function keepWhilePaused(action) {
    if (action.child === "snipe") {
      return true;
    }
    if (action.operationName === "sway") {
      return true;
    }
    if (action.operationName === "industry") {
      return isConfigName(action.args[1]);
    }
    if (Number(action.cost) > 0) {
      return false;
    }
    return !isBuyAction(action);
  }

  const kept = ctx.out.filter(keepWhilePaused);
  const unlockActions = kept.filter((action) => action.operationName === "unlock");
  const bought = new Set(unlockActions.map((action) => action.args[0]));

  function ownsUnlock(unlockName) {
    const owned = valueOrIfFalsy(ctx.owned, {});
    if (owned[unlockName] === true) {
      return true;
    }
    return bought.has(unlockName);
  }

  function unlockReady(action) {
    if (action.child === "supply" && action.operationName === "smartOn") {
      return ownsUnlock(UNLOCK_NAMES.smartSupply);
    }
    if (action.child !== "ship") {
      return true;
    }
    return ownsUnlock(UNLOCK_NAMES.export);
  }

  return kept.filter(unlockReady);
}

/** After the pipeline: a holding pass sells no round and lists nothing; path pauses, and a later round's strike is ordered. */
export function snipeAfter(ctx, how) {
  if (how) {
    ctx.out = ctx.out.filter((action) => action.operationName !== "accept" && action.operationName !== "public");
  }
  const round = ctx.offerRound;
  const mem = ctx.lobeMemory;
  if (ctx.corporationInfo.public) {
    return;
  }
  if (snipeMode(ctx.configuration) === "off") {
    return;
  }
  // never on round 1 once its snipe is done: no drone took it, paused inputs make nothing
  let pause = false;
  if (round <= listAfterRound(ctx.configuration) && mem.snipeMiss !== round) {
    if (!(round === 1 && isRoundDone(mem, 1))) {
      pause = true;
    }
  }
  let strike = false;
  if (round >= 2 && round <= listAfterRound(ctx.configuration) && !isRoundDone(mem, round) && how === "strike") {
    strike = true;
  }
  if (!pause && !strike) {
    return;
  }
  let kept = pausedActions(ctx);
  if (strike) {
    kept = kept.filter((action) => action.operationName !== "accept");
  }
  ctx.out = kept;
  if (strike) {
    strikeOrder(ctx, round);
  }
}
