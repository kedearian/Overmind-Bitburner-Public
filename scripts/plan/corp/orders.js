// plan/corp/orders.js: the lobe's own orders for the decide pipeline: the round's accept, the
// listing, the dividend rate, the tribute pair, and the brain's bribe requests answered (answers.js) and
// turned into the pipeline's bribes. Read off the lobe's last report and its round
// memory, so a decision lands one pass after the samples it judges. Pure, 0 GB.
// Gotcha: no local named `grow` or `bribe` (an ns leaf name bills its RAM).

import { OFFER_QUIET_CYCLES, CORP_CYCLE_MS, listAfterRound } from "/plan/corp/data.js";
import { dividendRateFor } from "/plan/corp/children.js";
import { pricedDividendRate, tributeFromSoftcap, MAX_GROWTH_PER_HOUR } from "/plan/corp/payout.js";
import { corpSupply, answerRequest, bribeValuationFloor } from "/plan/corp/answers.js";
import { zeroStandingBuys, isBuyAction } from "/plan/corp/supply.js";
import { decide } from "/plan/corp/finance.js";
import { huskSites, offerWithoutHusks } from "/plan/corp/husk.js";
import { isFiniteNumber as isNumber, finiteNumberOr as numberOrZero } from "/core/helpers.js";

// numberOrZero of object[key]; a missing object is read as itself, as `object && object[key]` would
function fieldOrZero(object, key) {
  if (!object) {
    return numberOrZero(object);
  }
  return numberOrZero(object[key]);
}

// a money amount in billions with one decimal, like "$1.5b"
function formatBillions(amount) {
  return `$${(amount / 1e9).toFixed(1)}b`;
}

// a request row's id, or its kind when it has no id
function rowIdOf(row) {
  let rowId = row.id;
  if (!rowId) {
    rowId = row.kind;
  }
  return String(rowId);
}

const PAIR = ["Shady Accounting", "Government Partnership"];
const PAIR_LIFT = 0.15; // GAME Corporation.ts:393-398: the pair takes 0.05 and 0.10 off the tribute
const HEAVY_CUT = 0.35; // a node's tribute before the pair from which the pair owned prices the dividend (softcap 0.8 or less: BN9 0.40, BN12 0.35, BN13 0.75)

/** The offer's samples since `since` with an offer, oldest first. */
function offerSamplesSince(samples, since) {
  let sampleList = samples;
  if (!sampleList) {
    sampleList = [];
  }
  const usable = sampleList.filter((sample) => Array.isArray(sample) && sample[0] >= since && isNumber(sample[1]) && sample[1] > 0);
  return usable.sort((first, second) => first[0] - second[0]);
}

/** The offer's rise a patience from three-sample means, `since` to now, or null under six samples. */
function riseOf(samples, since, patienceMs) {
  const points = offerSamplesSince(samples, since);
  if (points.length < 6) {
    return null;
  }
  const last = points.length - 1;
  const startMean = (points[0][1] + points[1][1] + points[2][1]) / 3;
  const endMean = (points[last - 2][1] + points[last - 1][1] + points[last][1]) / 3;
  const span = points[last - 1][0] - points[1][0];
  if (span > 0) {
    return Math.pow(endMean / startMean, patienceMs / span) - 1;
  }
  return null;
}

/**
 * Take the investors' offer now? The round's rule: past the round's limit, yes
 * (cap). Setup not complete (and not stuck): no. Then taken first, the patience, and once past it
 * accept_on_ready, the offer stalled or the profit flat, each only at or over the floor. `offer` is the raw offer the
 * samples hold (the stall reads its growth); `bare` is the offer less the husks' lift, which every floor
 * reads (a husk makes a ready round pay more, never makes a round ready).
 * -> {accept, cap?, skipQuiet?, why}. `samples` [[ms, offer]].
 */
export function offerVerdict({
  samples,
  now,
  readyAt,
  ready,
  offer,
  bare = offer,
  floor,
  patienceMs,
  growthFloor,
  maxMs,
  startedAt,
  stuck,
  onReady = false,
  readyWhy = "",
  profitGrowth = null,
  settleMs = 0,
}) {
  let started = now;
  if (isNumber(startedAt)) {
    started = startedAt;
  }
  if (isNumber(maxMs) && maxMs > 0 && now - started >= maxMs) {
    return { accept: true, cap: true, why: `round ran ${Math.round((now - started) / 3.6e6)}h, past its limit` };
  }
  if (!ready && !stuck) {
    if (readyWhy) {
      return { accept: false, why: `setup not complete: ${String(readyWhy).replace(/^waiting for /, "")}` };
    }
    return { accept: false, why: "setup not complete" };
  }
  let since = now;
  if (isNumber(readyAt)) {
    since = readyAt;
  }
  let low = true;
  if (isNumber(bare) && bare >= numberOrZero(floor)) {
    low = false;
  }
  // taken first: a round ready on its offer alone holds its setup until the accept (setup.js offerHush), so nothing of
  // ours drains the offer. One valuation average (settleMs) past ready it is taken, unless its three-sample mean still
  // rises faster than growthFloor a patience. Hushed since ready, the average is already clean: no quiet window
  let firstRise = null;
  if (ready && /^only \$/.test(String(readyWhy)) && settleMs > 0 && now - since >= settleMs) {
    firstRise = riseOf(samples, since, patienceMs);
  }
  if (firstRise !== null && firstRise <= growthFloor && !low) {
    return {
      accept: true,
      skipQuiet: true,
      why: `taken first: ready on its offer alone, rising ${(firstRise * 100).toFixed(1)}% a patience, its setup waits for the money`,
    };
  }
  if (now - since < patienceMs) {
    return { accept: false, why: `watching ${Math.ceil((patienceMs - (now - since)) / 60000)} more min` };
  }
  if (onReady && ready && !low) {
    return { accept: true, why: "ready and past the patience (accept_on_ready)" };
  }
  let sampleList = samples;
  if (!sampleList) {
    sampleList = [];
  }
  const oldEnough = sampleList.filter((sample) => sample[0] <= now - patienceMs);
  oldEnough.sort((first, second) => second[0] - first[0]);
  const oldSample = oldEnough[0];
  let growth = null;
  if (oldSample) {
    if (oldSample[1] > 0) {
      growth = offer / oldSample[1] - 1;
    } else {
      growth = 1;
    }
  }
  if (growth !== null && growth <= growthFloor) {
    if (low) {
      return { accept: false, why: `offer grew ${(growth * 100).toFixed(1)}%: stalled under its floor ${formatBillions(numberOrZero(floor))}, held for the cap` };
    }
    return { accept: true, why: `offer grew ${(growth * 100).toFixed(1)}%: stalled` };
  }
  // profit flat: the offer is (10e9 + funds/3 + profit x 315e3) x share x mult (Corporation.ts:213, :347), so a ready round
  // whose profit grows no more than growthFloor a patience has nothing to wait for. A round ready only because its
  // offer pays the setup left is flat BECAUSE the setup is unbuilt: it waits on the stall and the cap
  let rise = null;
  if (ready && !/^only \$/.test(String(readyWhy)) && isNumber(profitGrowth) && profitGrowth > 0) {
    rise = Math.pow(profitGrowth, patienceMs / 3.6e6) - 1;
  }
  if (rise !== null && rise <= growthFloor && !low) {
    return { accept: true, why: `profit flat (${(rise * 100).toFixed(1)}% a patience): the offer has nothing to wait for` };
  }
  if (growth === null) {
    return { accept: false, why: "no sample old enough" };
  }
  return { accept: false, why: `offer still growing ${(growth * 100).toFixed(1)}%` };
}

// the rounds' time caps, hours (safety limit): lobe/corp-cfg.js round_max_hours is the one source
function roundCapsOf(cfg) {
  if (Array.isArray(cfg.round_max_hours)) {
    return cfg.round_max_hours;
  }
  return [];
}

/**
 * The rate the company pays on its own: 0 while the build runs; rich_dividend from rich_profit_per_s of profit; else the ladder's first band (the 0.1% floor), and the priced
 * rate or the growth ladder only while the brain says cash binds. ctx:
 * {hoursLeft, softcap, cash (the brain's want, brain/orders.js: false keeps the floor, true prices a ramp too), current (the last base rate, held
 * unless the price beats it past its margin, payout.js)}. On a node with a heavy cut the pair owned prices the rate too:
 * there the bribes size the rep target to the bank, so cash never reads as binding.
 */
export function dividendFor(rep, cfg, ctx = {}) {
  // no rate to set: the pipeline leaves it alone
  if (!rep || rep.public !== true) {
    return null;
  }
  if (rep.built !== true) {
    return 0;
  }
  // a rich corp pays most of its profit to us and grows on the rest
  if (isNumber(rep.profitPerS) && isNumber(cfg.rich_profit_per_s) && rep.profitPerS >= cfg.rich_profit_per_s) {
    return cfg.rich_dividend;
  }
  if (ctx.cash === false && !(rep.tributeFree === true && tributeFromSoftcap(ctx.softcap) >= HEAVY_CUT)) {
    return dividendRateFor(null, cfg.dividend_ladder, cfg.dividend_rate);
  }
  // profit unread (a fresh lobe life): the rate in force holds
  if (!isNumber(rep.profitPerS)) {
    if (isNumber(ctx.current)) {
      return ctx.current;
    }
    return null;
  }
  let ownedFraction = null;
  if (isNumber(rep.ownedShares) && rep.totalShares > 0) {
    ownedFraction = rep.ownedShares / rep.totalShares;
  }
  let growth = 1;
  if (isNumber(rep.growth)) {
    growth = rep.growth;
  }
  // the tribute: the report's game value (the pair's cuts in it, Corporation.ts:393-398), else the softcap's less the pair when owned
  let tribute;
  if (isNumber(rep.tributeModifier)) {
    tribute = rep.tributeModifier;
  } else {
    const softcapTribute = tributeFromSoftcap(ctx.softcap);
    let pairLift = 0;
    if (rep.tributeFree === true) {
      pairLift = PAIR_LIFT;
    }
    tribute = Math.max(0, softcapTribute - pairLift);
  }
  // a reading over the clamp is a young corp's ramp: it pays the ladder's 0.1% floor and keeps compounding, and it leaves
  // the floor only under a tenth of the clamp (just under it prices 1%, past the 5% hold, so noise would flip it). While
  // cash binds the player there is no ramp floor: the pricer reads any growth over the clamp as the clamp, so a ramp
  // prices one steady rate
  const floor = dividendRateFor(growth, cfg.dividend_ladder, cfg.dividend_rate);
  let ramp = false;
  if (ctx.cash !== true) {
    if (growth > MAX_GROWTH_PER_HOUR) {
      ramp = true;
    } else if (growth > MAX_GROWTH_PER_HOUR / 10 && ctx.current === floor) {
      ramp = true;
    }
  }
  let priced;
  if (ramp) {
    priced = floor;
  } else {
    priced = pricedDividendRate(
      rep.profitPerS,
      growth,
      ownedFraction,
      tribute,
      ctx.hoursLeft,
      undefined,
      ctx.current,
    );
  }
  // never past dividend_max (RATES reach 90%). A pass the pricer cannot price (a loss cycle) holds the rate in force:
  // falling to the ladder would flip it 0.1%/1% with every loss cycle
  let maxRate = 0.1;
  if (isNumber(cfg.dividend_max)) {
    maxRate = cfg.dividend_max;
  }
  let rate = priced;
  if (rate === null || rate === undefined) {
    if (isNumber(ctx.current)) {
      rate = ctx.current;
    } else {
      let readGrowth = null;
      if (isNumber(rep.growth)) {
        readGrowth = rep.growth;
      }
      rate = dividendRateFor(readGrowth, cfg.dividend_ladder, cfg.dividend_rate);
    }
  }
  return Math.min(maxRate, rate);
}

/** The round and the listing from the last report and the round's samples. -> {round, acceptRound, skipQuiet, listNow, why, guard}. */
export function roundOrder({
  rep,
  lobeMemory: mem,
  now,
  configuration: cfg,
  previousOrder: prev,
  want = {},
}) {
  const out = {
    round: "hold",
    acceptRound: null,
    skipQuiet: false,
    listNow: false,
    why: "",
    guard: null,
  };
  // a restart has no report for one pass: an accept in force holds for its round, so the quiet window survives it
  if (!rep && prev && prev.round === "accept" && isNumber(prev.acceptRound)) {
    return {
      ...out,
      round: "accept",
      acceptRound: prev.acceptRound,
      why: "accept held: no report yet",
    };
  }
  if (!rep || rep.public === true || !isNumber(rep.round)) {
    let why;
    if (!rep) {
      why = "noReport";
    } else if (rep.public === true) {
      why = "public";
    } else {
      why = "noRound";
    }
    return { ...out, why };
  }
  // list_after_round: the listing comes once that many rounds are taken (default 4)
  const listAfter = listAfterRound(cfg);
  const roundIndex = Math.max(0, Math.min(3, rep.round - 1));
  const bare = offerWithoutHusks(numberOrZero(rep.offer), huskSites(rep.divisions, cfg));
  // the floors scale with the node's valuation mult (Corporation.ts:223)
  let valuationMult = 1;
  if (isNumber(want.valuationMult) && want.valuationMult > 0) {
    valuationMult = want.valuationMult;
  }
  // a lost strike waits no patience: the next round goes back to back
  let patienceMs;
  if (mem.snipeMiss != null) {
    patienceMs = 0;
  } else {
    patienceMs = numberOrZero(cfg.offer_patience_minutes) * 60000;
  }
  let allRounds = mem.rounds;
  if (!allRounds) {
    allRounds = {};
  }
  let roundMemory = allRounds[rep.round];
  if (!roundMemory) {
    roundMemory = {};
  }
  let minOffers = cfg.round_min_offer;
  if (!minOffers) {
    minOffers = [];
  }
  let onReady = false;
  if (Array.isArray(cfg.accept_on_ready) && cfg.accept_on_ready.includes(rep.round)) {
    onReady = true;
  }
  let readyWhy = rep.readyWhy;
  if (!readyWhy) {
    readyWhy = "";
  }
  let reportGrowth = null;
  if (isNumber(rep.growth)) {
    reportGrowth = rep.growth;
  }
  const verdict = offerVerdict({
    samples: roundMemory.samples,
    now,
    readyAt: rep.roundReadyAt,
    ready: rep.ready === true,
    offer: numberOrZero(rep.offer),
    bare,
    floor: numberOrZero(minOffers[roundIndex]) * valuationMult,
    patienceMs,
    growthFloor: numberOrZero(cfg.offer_growth_floor),
    maxMs: numberOrZero(Number(roundCapsOf(cfg)[roundIndex])) * 3.6e6,
    startedAt: rep.roundStartedAt,
    stuck: rep.stuck === true,
    onReady,
    readyWhy,
    profitGrowth: reportGrowth,
    settleMs: OFFER_QUIET_CYCLES * CORP_CYCLE_MS,
  });
  let accept = verdict.accept === true;
  out.skipQuiet = verdict.skipQuiet === true;
  out.why = verdict.why;
  // an accept holds for its round: one noisy sample (the offer swings +-10% a cycle) must not close the quiet window
  if (!accept && prev && prev.round === "accept" && prev.acceptRound === rep.round && (rep.ready === true || rep.stuck === true)) {
    accept = true;
    out.why = `accept held: ${verdict.why}`;
  }
  // rule: no listing before list_after_round rounds are taken (an early listing is final)
  let listNow = rep.round > listAfter;
  // rule: past list_at_profit a round's cash has nothing left to buy and only costs our share of the dividends and the
  // stake, so no more rounds: list
  let rich = false;
  if (numberOrZero(cfg.list_at_profit) > 0 && numberOrZero(rep.profitPerS) >= numberOrZero(cfg.list_at_profit)) {
    rich = true;
  }
  if (rich) {
    accept = false;
    listNow = true;
    out.why = `profit $${(numberOrZero(rep.profitPerS) / 1e15).toFixed(2)}q/s past list_at_profit: list, no more rounds`;
  }
  let round = "hold";
  let acceptRound = null;
  let skipQuiet = false;
  if (accept) {
    round = "accept";
    acceptRound = rep.round;
    skipQuiet = out.skipQuiet;
  }
  return {
    ...out,
    round,
    acceptRound,
    skipQuiet,
    listNow,
  };
}

/**
 * The horizon the corp grows and pays on: the order's hours, never under MIN_HORIZON_H; a dark clock (null: the first
 * passes after a brain restart) keeps the last one from mem. The clock reaches us to 0.25 h, so under 0.125 h it
 * reads 0: at 0 or null the allocator would buy nothing, tea and parties would stop and the base dividend would fall
 * from the priced rate to the growth ladder's 0.1%. A wrong-low clock must not shut the company. The listing is final and
 * reads the order's own hours (roundOrder), never this.
 */
const MIN_HORIZON_H = 0.25;
export function corpHorizon(hours, mem) {
  if (!isNumber(hours)) {
    if (isNumber(mem.horizonH)) {
      return mem.horizonH;
    }
    return null;
  }
  const horizon = Math.max(MIN_HORIZON_H, hours);
  mem.horizonH = horizon;
  return horizon;
}

/**
 * The whole order for decide, plus the supply and the answers for the report. orderInput: {rep (last report), mem, now, cfg,
 * want (the brain's), requests (the order's rows), previousOrder (last pass's order), corporationInfo (this pass's
 * snapshot corp), unlocks, corpConstants}.
 * -> {order, supply, answers, guard}.
 */
export function lobeOrder(orderInput) {
  const {
    rep,
    lobeMemory: mem,
    now,
    configuration: cfg,
    want,
    corporationInfo: corp,
  } = orderInput;
  let softcap = 1;
  if (isNumber(want.softcap)) {
    softcap = want.softcap;
  }
  const hoursLeft = numberOrZero(corpHorizon(want.horizonHours, mem));
  const roundPlan = roundOrder({
    rep,
    lobeMemory: mem,
    now,
    configuration: cfg,
    previousOrder: orderInput.previousOrder,
    want,
  });
  // the held rate is our last base, not the game's live one
  let heldRate = mem.dividendBase;
  if (heldRate === null || heldRate === undefined) {
    heldRate = null;
  }
  const baseRate = dividendFor(rep, cfg, {
    hoursLeft,
    softcap,
    cash: want.cash === true,
    current: heldRate,
  });
  mem.dividendBase = baseRate;
  let finished = 0;
  if (rep && Array.isArray(rep.divisions)) {
    finished = rep.divisions.reduce((total, division) => total + numberOrZero(division.finished), 0);
  }
  let unlocks = orderInput.unlocks;
  if (!unlocks) {
    unlocks = {};
  }
  let corpConstants = orderInput.corpConstants;
  if (!corpConstants) {
    corpConstants = {};
  }
  const answerContext = {
    corporationInfo: corp,
    reserve: fieldOrZero(rep, "reserve"),
    finished,
    rate: baseRate,
    unlocks,
    softcap,
    corpConstants: corpConstants,
  };
  const supply = corpSupply(answerContext);
  let requestRows = [];
  if (Array.isArray(orderInput.requests)) {
    requestRows = orderInput.requests.filter((request) => request && typeof request === "object" && typeof request.kind === "string");
  }
  // several bribes share one room: each is answered from what the ones before it left
  let swayLeft = 0;
  if (supply.sway) {
    swayLeft = supply.sway.amount;
  }
  // an ask is paid once: the order stands until the brain sends the next one (held for a whole install sequence), so each
  // pass pays only what the lobe has not yet paid toward the same ask (applyDone counts the landed bribes)
  let paid = mem.swayPaid;
  if (!paid) {
    paid = {};
  }
  mem.swayPaid = paid;
  let bribeConstants = orderInput.corpConstants;
  if (!bribeConstants) {
    bribeConstants = {};
  }
  let perRep = bribeConstants.bribeAmountPerReputation;
  if (!perRep) {
    perRep = 1e9;
  }
  const dollarsPerRep = numberOrZero(perRep);
  const answers = requestRows.map((request) => {
    if (request.kind !== "bribe" || !supply.sway) {
      return answerRequest(request, supply, answerContext);
    }
    // since: the install the ask is of (the keep outlives it: the same rep asked after it is a new ask)
    const askKey = `${request.since}:${request.repNeeded}`;
    if (!paid[request.faction] || paid[request.faction].ask !== askKey) {
      paid[request.faction] = { ask: askKey, dollarsPaid: 0 };
    }
    const owed = { ...request, repNeeded: numberOrZero(request.repNeeded) - paid[request.faction].dollarsPaid / dollarsPerRep };
    const roomLeft = { ...supply, sway: { ...supply.sway, amount: swayLeft } };
    const answer = answerRequest(owed, roomLeft, answerContext);
    if (answer.granted) {
      swayLeft -= answer.amount;
    }
    return answer;
  });
  // the tribute pair (Corporation.ts:54, :393-398: our power 1.15 - softcap, -0.05 Shady, -0.10 Government; BN10 0.75 to 0.90,
  // softcap 1 0.85 to 1) once the funds hold tribute_funds_multiple times what the pair still costs, on every node. The multiple
  // follows the node's cut: times the square of the share of the node's tribute the pair lifts, never under
  // 1. Softcap 1: all of it, 10x. BN9 (tribute 0.40, our power 0.60 to 0.75): 1.4x, where dividends pay little before the pair
  // what the pair still costs (lobe/corp.js summarize)
  const price = fieldOrZero(rep, "tributeCost");
  const rich = fieldOrZero(corp, "funds") >= Math.max(1, numberOrZero(cfg.tribute_funds_multiple) * (PAIR_LIFT / tributeFromSoftcap(softcap)) ** 2) * price;
  let tributePair = false;
  if (corp.public === true && price > 0 && PAIR.some((unlockName) => !answerContext.unlocks[unlockName]) && rich) {
    tributePair = true;
  }
  const grantedBribes = answers.filter((answer) => answer.kind === "bribe" && answer.granted);
  const matched = grantedBribes.map((answer) => {
    const request = requestRows.find((row) => rowIdOf(row) === answer.id);
    return { answerRow: answer, requestRow: request };
  });
  const sways = matched.filter((pair) => pair.requestRow && pair.requestRow.faction);
  let swayTo = null;
  if (sways.length) {
    swayTo = sways.map((pair) => ({ faction: pair.requestRow.faction, amount: pair.answerRow.amount }));
  }
  const order = {
    round: roundPlan.round,
    acceptRound: roundPlan.acceptRound,
    skipQuiet: roundPlan.skipQuiet,
    listNow: roundPlan.listNow,
    dividendRate: baseRate,
    swayTo,
    tributePair,
  };
  return {
    order,
    supply,
    answers,
    guard: roundPlan.guard,
    why: { round: roundPlan.why },
  };
}

/**
 * No buy runs unwatched: while the brain is away, every boost and input buy
 * leaves the pass and every standing buy goes back to 0 (buyMaterial charges with no funds check, Division.ts:509-519).
 */
function guardBuys(actions, snap, on, table = null) {
  if (!on) {
    return actions;
  }
  const otherActions = actions.filter((action) => !isBuyAction(action));
  return [...otherActions, ...zeroStandingBuys(snap, table)];
}

/**
 * One pass's plan: the lobe's order from its last report (lobeOrder), then the decide pipeline (finance.js). The
 * supply, the answers and a guard that bound ride on plan.phase for the report. input: decide's, plus {want (the
 * brain's), requests (the order's rows), rep (last report state), previousOrder (last order), safe (the brain away)}.
 * -> decide's result plus {order}.
 */
export function decideLobe(input) {
  const {
    snap,
    configuration: cfg,
    table,
    lobeMemory: mem,
    now,
    want = {},
    requests = [],
  } = input;
  let corp = snap.corp;
  if (!corp) {
    corp = {};
  }
  let lastReport = input.rep;
  if (!lastReport) {
    lastReport = null;
  }
  let lastOrder = input.previousOrder;
  if (!lastOrder) {
    lastOrder = null;
  }
  let shopRead = snap.shop;
  if (!shopRead) {
    shopRead = {};
  }
  let unlocks = shopRead.unlocks;
  if (!unlocks) {
    unlocks = {};
  }
  let corpConstants = {};
  if (table && table.constants) {
    corpConstants = table.constants;
  }
  const lobePlan = lobeOrder({
    rep: lastReport,
    lobeMemory: mem,
    now,
    configuration: cfg,
    want,
    requests,
    previousOrder: lastOrder,
    corporationInfo: corp,
    unlocks,
    corpConstants: corpConstants,
  });
  const plan = decide({ ...input, hoursLeft: corpHorizon(input.hoursLeft, mem), order: lobePlan.order });
  // a granted bribe answers what the pipeline paid: its buys came first and the bribe took what they left. Under the
  // game's bar on this cycle's valuation nothing is paid, and the ask stands: the brain sends it while the supply shows room
  let barConstants = table;
  if (table) {
    barConstants = table.constants;
  }
  const shut = numberOrZero(corp.valuation) < bribeValuationFloor(barConstants);
  const grantedBribes = lobePlan.answers.filter((answer) => answer.kind === "bribe" && answer.granted);
  for (const answer of grantedBribes) {
    let requestList = [];
    if (Array.isArray(requests)) {
      requestList = requests;
    }
    const request = requestList.find((row) => {
      if (!row) {
        return false;
      }
      return rowIdOf(row) === answer.id;
    });
    let paidAction = null;
    if (request) {
      paidAction = plan.actions.find((action) => action.operationName === "sway" && action.args[0] === request.faction);
    }
    if (paidAction) {
      answer.amount = paidAction.args[1];
    } else {
      let why;
      if (shut) {
        why = `the game's bribe gate is shut this cycle (valuation ${formatBillions(numberOrZero(corp.valuation))} under the bar): the ask stands until the valuation clears it`;
      } else {
        why = "this pass's buys took the spare";
      }
      Object.assign(answer, {
        granted: false,
        amount: null,
        why,
        hours: 0,
      });
    }
  }
  let previousPhase = plan.phase;
  if (!previousPhase) {
    previousPhase = {};
  }
  plan.phase = {
    ...previousPhase,
    supply: lobePlan.supply,
    answers: lobePlan.answers,
    guard: lobePlan.guard,
    roundWhy: lobePlan.why.round,
  };
  plan.actions = guardBuys(
    plan.actions,
    snap,
    input.safe === true,
    table,
  );
  plan.order = lobePlan.order;
  return plan;
}
