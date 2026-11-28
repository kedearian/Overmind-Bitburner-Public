// plan/corp/finance.js: the corp's money moves and the decide pipeline. Stall remedy (A-),
// then section I: the investors' round, the listing, dividends and bribes,
// each acting only when the lobe's order says so (plan/corp/orders.js: round "accept", listNow,
// dividendRate, swayTo); `decide` runs every section in a fixed order.
// Pure, 0 GB. Every spend here is corporation funds.

import {
  moneyInWords,
  startOfferQuiet,
  clearOfferQuiet,
  OFFER_QUIET_CYCLES,
  CORP_CYCLE_MS,
  CORP_CYCLE_SECONDS,
  countCycles,
  CLOSED_ROUND_SAMPLES,
  officeOpenCost,
  warehouseOpenCost,
} from "/plan/corp/data.js";
import { huskSection, HUSK_VALUATION_STEP } from "/plan/corp/husk.js";
import { dinerSection } from "/plan/corp/diner.js";
import { stallRemedy } from "/plan/corp/money.js";
import { roundReady, boostNeeds, profitGrowth, GROWTH_KEEP_MS } from "/plan/corp/children.js";
import { makePassContext, apisSection, citySection, unlockSection, productSection } from "/plan/corp/setup.js";
import { welfareSection, staffSection, growthSection, studySection } from "/plan/corp/office.js";
import { supplySection, boostSection, shipSection } from "/plan/corp/supply.js";
import { isLab } from "/plan/corp/lab.js";
import { snipeSection, snipeAfter } from "/plan/corp/snipe.js";
import { numberOrIfFalsy, numberOrZero, valueOrIfFalsy } from "/core/helpers.js";

// One sample a corp cycle of wall time, whatever the pass rate (in bonus time a pass comes about every second). Nine
// tenths of a cycle is enough, so a cycle that the lobe's poll reads a little short still samples.
function sampleDue(log, now) {
  if (!log.length) {
    return true;
  }
  const lastSampleAt = numberOrZero(log[log.length - 1][0]);
  return now - lastSampleAt >= 0.9 * CORP_CYCLE_MS;
}

function billions(amount) {
  return `$${(amount / 1e9).toFixed(1)}b`;
}

/** A-: selling a division is the one move that pays with no funds (stallRemedy says which). */
export function stallSection(ctx) {
  const { lobeMemory: mem, now } = ctx;
  const remedy = stallRemedy({
    snap: ctx.snap,
    configuration: ctx.configuration,
    table: ctx.table,
    lobeMemory: mem,
    now,
  });
  if (remedy && remedy.shed) {
    ctx.add(
      "shed",
      "shed",
      [remedy.shed],
      0,
      remedy.why,
    );
    mem.shedAt = now;
    mem.shopDirty = true;
  } else if (remedy && remedy.note) {
    ctx.notes.unshift(remedy.note);
  }
}

/** Closed rounds keep their times and their last CLOSED_ROUND_SAMPLES readings, the ones around the offer they took. */
export function pruneRounds(rounds, round) {
  for (const [key, closedRound] of Object.entries(valueOrIfFalsy(rounds, {}))) {
    if (String(key) === String(round)) {
      continue;
    }
    if (closedRound && Array.isArray(closedRound.samples) && closedRound.samples.length > CLOSED_ROUND_SAMPLES) {
      closedRound.samples = closedRound.samples.slice(-CLOSED_ROUND_SAMPLES);
    }
  }
  return rounds;
}

/** The round: samples for the offer rule (plan/corp/orders.js); the quiet window then the accept, only on round "accept". */
function offerSection(ctx, ready, stuck) {
  const {
    corporationInfo: corp,
    configuration: cfg,
    corpConstants: constants,
    lobeMemory: mem,
    now,
    order,
    round,
  } = ctx;
  const offer = numberOrZero(valueOrIfFalsy(ctx.snap.offer, {}).funds);
  mem.rounds = valueOrIfFalsy(mem.rounds, {});
  if (!mem.rounds[round]) {
    mem.rounds[round] = { startedAt: now, readyAt: null, samples: [] };
  }
  const roundState = mem.rounds[round];
  // a stuck round starts the patience clock too; a pass neither ready nor stuck stops it, or a flicker skips the patience
  if (!(ready.ready || stuck)) {
    roundState.readyAt = null;
  } else if (roundState.readyAt == null) {
    roundState.readyAt = now;
  }
  pruneRounds(mem.rounds, round);
  if (sampleDue(roundState.samples, now)) {
    roundState.samples.push([now, offer]);
  }
  // one and a half patiences kept
  const patienceMin = numberOrIfFalsy(cfg.offer_patience_minutes, 20);
  const keep = Math.max(30, Math.ceil((patienceMin * 60000 * 1.5) / 10000));
  if (roundState.samples.length > keep) {
    roundState.samples.splice(0, roundState.samples.length - keep);
  }
  // an accept for another round is a hold: the order of the pass before is still standing when the next round opens
  const forThis = order.acceptRound === undefined || order.acceptRound === null || Number(order.acceptRound) === Number(round);
  if (order.round !== "accept") {
    ctx.phase.offerWhy = "hold: the offer rule holds the round";
  } else if (forThis) {
    ctx.phase.offerWhy = "accept ordered";
  } else {
    ctx.phase.offerWhy = `hold: the accept was for round ${order.acceptRound}`;
  }
  if (order.listNow === true || ctx.offerRound > 4) {
    // the listing sells none of our shares
    ctx.add(
      "finance",
      "public",
      [0],
      0,
      "the company lists and dividends can reach the player",
    );
    return;
  }
  // a quiet window lives only under an accept order for this round; any other order clears it. A window left open
  // blocks seats, adverts and upgrades, so setup could never finish
  if (order.round !== "accept" || !forThis) {
    if (mem.quietUntil != null) {
      clearOfferQuiet(mem);
    }
    return;
  }
  // valuation averages ten cycles and seats/adverts are not assets: go quiet, then take it if it held
  let cut = NaN; // the game table's; no table, unknown
  if (Array.isArray(constants.fundingRoundShares)) {
    cut = Number(constants.fundingRoundShares[round - 1]);
  }
  let shares = "an unknown share";
  if (Number.isFinite(cut)) {
    shares = `${(cut * 100).toFixed(0)}% of the shares`;
  }
  function takeOffer(why) {
    ctx.add(
      "finance",
      "accept",
      [],
      0,
      `round ${round}: ${billions(offer)} for ${shares}, ${why}`,
      offer,
    );
    clearOfferQuiet(mem);
  }
  // taken first (the offer rule): hushed since ready, the valuation average is already clean, so no quiet window
  if (order.skipQuiet === true && Number(order.acceptRound) === Number(round) && offer > 0) {
    takeOffer("taken first, no quiet window: nothing was spent while it waited");
    return;
  }
  if (mem.quietUntil != null && offer > 0) {
    const before = numberOrZero(mem.quietOffer);
    if (now < Number(mem.quietUntil)) {
      ctx.phase.offerWhy = `quiet until the valuation average is clean: ${billions(offer)} now against ${billions(before)} before`;
    } else if (offer >= before || mem.quietRetried) {
      takeOffer(`after a quiet window (the offer was ${billions(before)} before it)`);
    } else {
      startOfferQuiet(
        mem,
        now,
        round,
        offer,
        true,
        valueOrIfFalsy(Number(mem.quietCycles), OFFER_QUIET_CYCLES),
      );
      ctx.phase.offerWhy = `the offer fell to ${billions(offer)} through the quiet window, so it runs one more`;
    }
  } else if (offer > 0) {
    let cycles = OFFER_QUIET_CYCLES;
    if (Number.isFinite(Number(cfg.offer_quiet_cycles))) {
      cycles = Math.max(0, Number(cfg.offer_quiet_cycles));
    }
    if (cycles > 0) {
      startOfferQuiet(
        mem,
        now,
        round,
        offer,
        false,
        cycles,
      );
      ctx.phase.offerWhy = `accept ordered; quiet for ${cycles} cycles first so the valuation average sheds the spending`;
    } else {
      takeOffer("accept ordered");
    }
  }
}

/** Dividends at the order's rate; built/growth reported for the dividend rule. */
function dividendSection(ctx) {
  const {
    corporationInfo: corp,
    corpConstants: constants,
    lobeMemory: mem,
    now,
    order,
  } = ctx;
  const growth = profitGrowth(mem.profitLog);
  // built: the build waits on no money. A dividend is a share of profit (GAME Corporation.ts:162-169): it slows a build only
  // when the build is short of money (a feeder division opened and paid in one pass would read unbuilt and drop the rate to 0 for a pass)
  ctx.phase.built = ctx.missingSetup.length === 0;
  ctx.phase.unbuilt = valueOrIfFalsy(ctx.missingSetup[0], "");
  ctx.phase.growth = growth;
  let asked = null;
  if (Number.isFinite(Number(order.dividendRate)) && order.dividendRate !== null) {
    asked = Number(order.dividendRate);
  }
  if (asked === null) {
    return; // the order leaves the rate where it is
  }
  const rate = Math.max(0, Math.min(numberOrIfFalsy(constants.dividendMaxRate, 1), asked));
  ctx.phase.dividendRate = rate;
  if (Math.abs(numberOrZero(corp.dividendRate) - rate) > 1e-6) {
    ctx.add(
      "finance",
      "dividends",
      [rate],
      0,
      `dividends at ${(rate * 100).toFixed(1)}%: the order's rate`,
    );
  }
}

/**
 * A granted bribe (corp money, $1b a point, Actions.ts:633-675): the brain priced it in hours
 * (bribeRequest), the lobe granted it from funds over the reserve (answers.js). It goes before the allocator, so the
 * bribe on the clock's critical path is paid first, and takes no more than this pass's budget left.
 */
function bribeSection(ctx) {
  const { corporationInfo: corp, configuration: cfg, corpConstants: constants } = ctx;
  const requests = [].concat(valueOrIfFalsy(ctx.order.swayTo, []));
  const targets = requests.filter((target) => target && target.faction); // one {faction, amount} per granted bribe
  if (ctx.quietWindow || !targets.length) {
    return; // money out: none inside the quiet window
  }
  // under the bar a pass holds its budget only when one held cycle's own valuation reaches the bar; else growth spends and
  // the bribe waits for the valuation. The game's valuation is the mean of ten cycles, so it follows within about ten
  // held cycles. Each cycle's valuation is (funds + 85000 x the asset change a
  // second, less the dividend's share) x 1.00797^(offices + warehouses) x the node's mult (Corporation.ts:198-231); a held
  // cycle's asset change is its profit less what this pass already spent. Growth that spends every cycle's profit keeps
  // it on its floor
  const bar = numberOrIfFalsy(constants.bribeThreshold, 100e12);
  const valuation = numberOrZero(corp.valuation);
  const dividendRate = numberOrZero(corp.dividendRate);
  let sites = 0;
  for (const division of Object.values(ctx.divisions)) {
    sites = sites + Object.keys(valueOrIfFalsy(division.offices, {})).length + Object.values(valueOrIfFalsy(division.warehouses, {})).filter(Boolean).length;
  }
  const siteMult = Math.pow(HUSK_VALUATION_STEP, sites) * ctx.valuationMult;
  if (valuation < bar) {
    const change = ctx.profitPerSecond - (numberOrZero(corp.funds) - ctx.funds) / CORP_CYCLE_SECONDS;
    const held = (ctx.funds + ctx.profitPerSecond * CORP_CYCLE_SECONDS + change * (1 - dividendRate) * 85e3) * siteMult;
    if (corp.public !== true || held < bar) {
      return;
    }
    ctx.notes.push("a granted bribe waits on the game's valuation bar: this pass spends nothing more, so the next cycle's valuation clears it");
    ctx.spend(ctx.budgetLeft());
    return;
  }
  const perRep = numberOrIfFalsy(constants.bribeAmountPerReputation, 1e9);
  const saved = Math.min(ctx.budgetLeft(), numberOrZero(ctx.lobeMemory.growthSaved)); // what growth keeps for its saved step (office.js growthSection)
  // the bribes keep the valuation over the bar: M paid lowers every later cycle's valuation by M x S (funds) and the next
  // cycle's by 8500 (1 - d) M x S more (its asset change a second, Corporation.ts:200-210; never under 0); the mean of ten
  // cycles holds both at worst: V - M S - min(V, 8500 (1 - d) M S) / 10 >= bar
  const assetWeight = 8500 * (1 - dividendRate);
  const maxPaid = (valuation - bar) / (siteMult * (1 + assetWeight / 10));
  let room;
  if (assetWeight * maxPaid * siteMult <= valuation) {
    room = Math.max(0, maxPaid);
  }
  else {
    room = Math.max(0, (valuation - bar - valuation / 10) / siteMult);
  }
  for (const target of targets) {
    const amount = Math.floor(Math.min(ctx.budgetLeft() - saved, numberOrZero(target.amount), room));
    if (amount >= perRep) {
      ctx.add(
        "cash",
        "sway",
        [target.faction, amount],
        amount,
        `${(amount / perRep).toFixed(0)} reputation with ${target.faction} for $${(amount / 1e9).toFixed(0)}b`,
      );
      ctx.spend(amount);
      room -= amount;
    }
  }
}

/** I: the round or the public moves, the profit log, what is saved for. */
export function financeSection(ctx) {
  const { corporationInfo: corp, lobeMemory: mem, now } = ctx;
  if (ctx.missingSetup.length && !ctx.setupHeld) {
    ctx.notes.push(`the setup is not held back: $${(ctx.setupCap / 1e6).toFixed(0)}m of profit does not reach its next step, so the money goes to what raises profit`);
  }
  // stuck: short of something and not one missing thing within reach, so only the timer ends the wait
  const stuck = ctx.missingSetup.length > 0 && !ctx.setupReachable;
  // a division the snipe holds (plan/corp/snipe.js) waits for its strike, not for the round's readiness
  let wanted = ctx.wanted;
  if (ctx.snipeSkip) {
    wanted = ctx.wanted.filter((want) => !ctx.snipeSkip.has(want.name));
  }
  let funds = numberOrZero(ctx.funds);
  if (mem.takeFirst != null) {
    funds = 0;
  }
  const ready = roundReady({
    round: ctx.round,
    wanted,
    divisions: ctx.divisions,
    boostState: ctx.boostState,
    unlocks: ctx.unlocks,
    productsFinished: ctx.productsFinished,
    configuration: ctx.configuration,
    missingSetup: ctx.missingSetup,
    cityGoal: ctx.cityFloor,
    offer: numberOrZero(valueOrIfFalsy(ctx.snap.offer, {}).funds),
    funds,
    officePrice: officeOpenCost(ctx.corpConstants),
    warehousePrice: warehouseOpenCost(ctx.corpConstants),
  });
  // ready on its offer alone: the setup waits for the accept (setup.js offerHush), and the funds saved meanwhile stay unspent
  if (!corp.public && ready.ready && /^only \$/.test(ready.why)) {
    mem.takeFirst = ctx.round;
  } else {
    delete mem.takeFirst;
  }
  let label = `round ${ctx.round}`;
  if (corp.public) {
    label = "public";
  }
  ctx.phase = {
    round: ctx.round,
    label,
    ready: ready.ready,
    why: ready.why,
    stuck,
    offer: numberOrZero(valueOrIfFalsy(ctx.snap.offer, {}).funds),
    growth: profitGrowth(mem.profitLog),
  };
  if (!corp.public) {
    offerSection(ctx, ready, stuck);
  } else {
    pruneRounds(mem.rounds, null); // listed: every round is closed (the one open at the listing kept its 180 samples)
    dividendSection(ctx);
  }
  let profitLog = [];
  if (Array.isArray(mem.profitLog)) {
    profitLog = mem.profitLog;
  }
  if (sampleDue(profitLog, now)) {
    profitLog.push([now, Math.round(ctx.profitPerSecond)]); // whole dollars: 270 samples in the keep
  }
  mem.profitLog = profitLog.filter((sample) => Array.isArray(sample) && now - numberOrZero(sample[0]) <= GROWTH_KEEP_MS);
  // the corp's age in corp-cycle hours (countCycles) at its listing
  if (mem.foundAt == null) {
    mem.foundAt = now;
  }
  const ageHours = Math.round(((numberOrZero(mem.cycles) * CORP_CYCLE_MS) / 3.6e6) * 100) / 100;
  if (corp.public && mem.publicH == null) {
    mem.publicH = ageHours;
    mem.publicOwn = numberOrZero(corp.numShares) / numberOrIfFalsy(corp.totalShares, 1);
  }
  if (ctx.saved) {
    ctx.notes.push(`saving ${moneyInWords(ctx.savedPrice)} for ${ctx.saved}`);
  }
  if (ctx.missingSetup.length) {
    ctx.notes.push(`waiting for funds: ${ctx.missingSetup.slice(0, 3).join(", ")}`);
  }
}

/**
 * One pass of decisions: the snapshot + order -> ordered actions {child, op, args, cost, why}.
 * Money is a running budget: every purchase takes from funds, the reserve pays salaries, and
 * nothing unaffordable is asked for (the game throws or silently refuses).
 */
export function decide(input) {
  const ctx = makePassContext(input);
  if (input.lobeMemory) {
    countCycles(input.lobeMemory, input.cycles);
  }
  ctx.quietWindow = !ctx.corporationInfo.public && ctx.lobeMemory.quietUntil != null; // no k > 0 spend; boosts at market go on
  function buildResult() {
    let saving = null;
    if (ctx.saved) {
      saving = { name: ctx.saved, price: ctx.savedPrice };
    }
    return {
      actions: ctx.out,
      phase: ctx.phase,
      notes: ctx.notes,
      saving,
      budget: { funds: ctx.funds, reserve: ctx.reserve, owed: ctx.owed },
      boost: valueOrIfFalsy(ctx.boostState, null),
      productsFinished: ctx.productsFinished,
    };
  }
  if (apisSection(ctx)) {
    ctx.phase = {
      round: ctx.offerRound,
      label: "apis",
      ready: false,
      why: "buying the Warehouse and Office APIs",
    };
    return buildResult();
  }
  const snipe = snipeSection(ctx); // the warehouse-first spike's hold and its drone (plan/corp/snipe.js)
  for (const section of [stallSection, welfareSection, citySection, supplySection, staffSection, unlockSection]) {
    section(ctx);
  }
  const {
    configuration: cfg,
    wanted,
    divisions,
    table,
  } = ctx;
  // boosts measured before storage (a level raises the target), none in a research division; filled once this round,
  // they stay filled for the ready check, the needs kept so they still top up
  const boostWanted = wanted.filter((want) => !isLab(ctx, want.name));
  ctx.boostState = boostNeeds(
    boostWanted,
    divisions,
    table,
    cfg,
  );
  const mem = valueOrIfFalsy(ctx.lobeMemory, {});
  if (!(mem.boostFilled && mem.boostFilled.round === ctx.round)) {
    mem.boostFilled = { round: ctx.round, divisionsFilled: {} };
  }
  const filled = mem.boostFilled;
  for (const [name, boost] of Object.entries(ctx.boostState)) {
    if (boost.total && boost.done >= boost.total) {
      filled.divisionsFilled[name] = true;
    } else if (filled.divisionsFilled[name]) {
      ctx.boostState[name] = { ...boost, done: boost.total, held: true };
    }
  }
  ctx.boostsFull = Object.values(ctx.boostState).every((boost) => boost.done >= boost.total);
  boostSection(ctx);
  productSection(ctx);
  huskSection(ctx); // last of the buys: empty valuation divisions from what the round's setup left (plan/corp/husk.js)
  dinerSection(ctx); // public: a Diner sold when its sale grows the products more than it earns (plan/corp/diner.js)
  studySection(ctx);
  shipSection(ctx);
  // a granted bribe before the allocator: growth spends what the priced needs and orders leave. A pass that starts a
  // product runs growth first: design and marketing are bought once, at the start (allocate.js designLevers), and a bribe
  // paid first would leave them on their $1b floor; the bribe is paid the pass after
  let lastSections = [bribeSection, growthSection];
  if (valueOrIfFalsy(ctx.pendingMakes, []).length) {
    lastSections = [growthSection, bribeSection];
  }
  for (const section of lastSections) {
    section(ctx);
  }
  financeSection(ctx);
  snipeAfter(ctx, snipe);
  return buildResult();
}
