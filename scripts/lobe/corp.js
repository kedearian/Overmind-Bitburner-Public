// lobe/corp.js: the corporation lobe. Every megacorp started as a shell company; ours is Helpful Intelligence. Each corp
// cycle (START) it reads the books through four reader children, hands the snapshot, its last
// report and the brain's requests to plan/corp/orders.js decideLobe (its own rounds, listing,
// dividends and answers, then finance.js decide), and runs one action child per group, each on
// `want.childHost` (else here), answering on CORP_REPLY. Job: found. RAM 3.0 GB: base + exec + isRunning;
// hasCorporation, canCreateCorporation and nextUpdate bill 0, every costly call is a child's.
// Gotchas: reads data/os-corp.txt with ns.read (0 GB, frozen table); memory travels in keep.
// A standing buy (buyMaterial) is charged every cycle with no funds check, lobe or no lobe: every
// stop, and every pass while the brain is away (kit.safe), sets them back to 0.

import { startLobe, budgetState } from "/lobe/kit.js";
import { DEFAULTS } from "/lobe/corp-cfg.js";
import { PORT, drain, openEnvelope, waitForWrite } from "/core/ports.js";
import { UPGRADE_NAMES, UNLOCK_NAMES, STUDY_ORDER, STUDY_NAMES, CITIES, maxDivisions, nodeListingRound, isLab, CORP_CYCLE_MS, paidInMoney } from "/plan/corp/data.js";
import { studyGain, shelvesOf } from "/plan/corp/research.js";
import { materialsOf } from "/plan/corp/setup.js";
import { CHILDREN, READER_FILES, SNIPE_RAM_GB, groupByChild } from "/plan/corp/children.js";
import { decideLobe } from "/plan/corp/orders.js";
import { bribeValuationFloor } from "/plan/corp/answers.js";
import { zeroStandingBuys } from "/plan/corp/supply.js";
import { marketTa2PointsShort } from "/plan/corp/office.js";
import { snipePending, snipeHoldEnd } from "/plan/corp/snipe.js";
import { leadProduct, developmentMinutesLeft, developmentMinuteValue } from "/plan/corp/jobs.js";
import { finiteOrNull as finiteOr, objectOrEmptyIfFalsy, textOrEmptyIfFalsy, valueOrIfMissing } from "/core/helpers.js";

const TABLE_FILE = "data/os-corp.txt";
const SNIPE_TIMEOUT_MS = 120e3; // the snipe drone waits two to four corp cycles (40 s at most out of bonus time)
// a child's reply lands before its script exits and frees its RAM: the next exec waits for that exit, this long at most
const EXIT_WAIT_MS = 2000;
const NO_ROOM_ERR_MS = 120e3; // a granted pad full this long is an error; shorter is the install's refill (lobe main)

/** The value when it is truthy, else a new empty list. */
function listOrEmptyIfFalsy(value) {
  if (value) {
    return value;
  }
  return [];
}

/** owner[key] when the owner and the field are both truthy, else a new empty object. */
function fieldOrEmptyIfFalsy(owner, key) {
  if (owner && owner[key]) {
    return owner[key];
  }
  return {};
}

/** A number rounded to a whole number; anything not a finite number counts as 0. */
function wholeNumber(value) {
  return Math.round(finiteOr(value, 0));
}

/** A number in short exponent form, such as 1.23e+9; anything not a finite number counts as 0. */
function shortExp(value) {
  return finiteOr(value, 0).toExponential(2);
}

/** The sum of a list of numbers, added in order from the first. */
function sumOf(list) {
  let total = 0;
  for (const amount of list) {
    total = total + amount;
  }
  return total;
}

/** The highest round number kept in memory, 0 when there is none. */
function latestRound(mem) {
  const roundKeys = Object.keys(objectOrEmptyIfFalsy(mem.rounds));
  const roundNumbers = roundKeys.map(Number).filter(Number.isFinite);
  let highest = Math.max(0, ...roundNumbers);
  if (!highest) {
    highest = 0;
  }
  return highest;
}

/** Exec one child with its args and wait for its answer on CORP_REPLY. -> {ok, why, data}. */
export async function runChild(ns, kit, lobe, file, args, cfg, timeoutMs = cfg.childTimeoutMs) {
  lobe.requestCount += 1;
  const id = `${kit.pid}-${lobe.requestCount}`;
  let want = {};
  if (kit.order && kit.order.want) {
    want = kit.order.want;
  }
  const hosts = [...new Set([want.childHost, kit.host].filter(Boolean))];
  // the wait runs here, not after the reply, so the decide work overlaps the last child's exit
  const exitDeadline = Date.now() + EXIT_WAIT_MS;
  while (lobe.childPid && ns.isRunning(lobe.childPid) && Date.now() < exitDeadline) {
    await ns.asleep(5);
  }
  if (lobe.childPid && ns.isRunning(lobe.childPid)) {
    childFailed(
      kit,
      lobe,
      "exit",
      `pid ${lobe.childPid} still running after ${EXIT_WAIT_MS} ms`,
    );
  }
  let pid = 0;
  for (const host of hosts) {
    try {
      pid = ns.exec(
        file,
        host,
        { threads: 1, temporary: true },
        id,
        JSON.stringify(args),
      );
    } catch {
      pid = 0;
    }
    if (pid) {
      break;
    }
  }
  if (!pid) {
    return { ok: false, why: `noRoom file=${file} hosts=${hosts.join(",")}`, data: null };
  }
  lobe.childPid = pid;
  const replyDeadline = Date.now() + timeoutMs;
  for (;;) {
    for (const raw of drain(ns, PORT["CORP_REPLY"])) {
      const msg = openEnvelope(raw, { kinds: ["done"] });
      if (msg && msg.body.id === id) {
        return { ok: msg.body.ok === true, why: textOrEmptyIfFalsy(msg.body.why), data: msg.body.data };
      }
    }
    const left = replyDeadline - Date.now();
    if (left <= 0) {
      return { ok: false, why: `timeout file=${file}`, data: null };
    }
    await waitForWrite(ns, [PORT["CORP_REPLY"]], left);
  }
}

/** A reader whose failure fails the pass: nothing is decided on half a snapshot. */
async function readChild(ns, kit, lobe, file, args, cfg) {
  const answer = await runChild(
    ns,
    kit,
    lobe,
    file,
    args,
    cfg,
  );
  if (!answer.ok) {
    throw new Error(`${file.split("/").pop()}: ${answer.why}`);
  }
  return objectOrEmptyIfFalsy(answer.data);
}

/**
 * A corp replaced mid-node is a new company: forget the old one's rounds, raise, quiet window and logs. A new name
 * says so; so does the same name with no divisions while memory holds a past corp's money (Sell CEO position, then a
 * refound under the same name).
 * -> true when it forgot (mem is cleared in place, corpName kept).
 */
export function forgetOldCorp(mem, corpName, divisionCount) {
  let renamed = false;
  if (corpName && mem.corpName && mem.corpName !== corpName) {
    renamed = true;
  } else if (corpName && !mem.corpName && mem.rounds !== undefined) {
    renamed = true;
  }
  // ...or a snipe already done: a refound of a corp that never raised (before round 1) keeps no snipeDone, so
  // round 1's snipe runs again in the new corp
  let refounded = false;
  if (divisionCount === 0) {
    if (Number(mem.raised) > 0 || mem.publicH !== undefined || (Array.isArray(mem.snipeDone) && mem.snipeDone.length)) {
      refounded = true;
    }
  }
  if (!renamed && !refounded) {
    return false;
  }
  for (const key of Object.keys(mem)) {
    delete mem[key];
  }
  mem.shopDirty = true;
  return true;
}

/** The snapshot decide takes: books with offices/warehouses, shop (cached), materials/products. */
export async function readSnapshot(ns, kit, lobe, table, cfg, now) {
  const mem = lobe.lobeMemory;
  const books = await readChild(
    ns,
    kit,
    lobe,
    READER_FILES.books,
    [],
    cfg,
  );
  const divisionNames = Object.keys(objectOrEmptyIfFalsy(books.divisions));
  // a corp replaced mid-node (Sell CEO position) is a new company: no rounds, no unlocks, no raise
  let corpName = "";
  if (books.corp && books.corp.name) {
    corpName = String(books.corp.name);
  }
  let previousName = "none";
  if (mem.corpName) {
    previousName = mem.corpName;
  }
  if (forgetOldCorp(mem, corpName, divisionNames.length)) {
    kit.decide("corpName", "forget", { corp: corpName, was: previousName });
  }
  if (corpName) {
    mem.corpName = corpName;
  }
  if (!divisionNames.length) {
    delete mem.rounds;
    mem.shopDirty = true;
  }
  if (!lobe.shop || now - lobe.shopAt >= cfg.shopMs || mem.shopDirty) {
    const upgradeNames = Object.values(UPGRADE_NAMES);
    const unlockNames = Object.values(UNLOCK_NAMES);
    const studyLists = divisionNames.map((name) => [name, STUDY_ORDER.map((study) => study.name)]);
    lobe.shop = await readChild(
      ns,
      kit,
      lobe,
      READER_FILES.shop,
      [upgradeNames, unlockNames, studyLists],
      cfg,
    );
    lobe.shopAt = now;
    mem.shopDirty = false;
  }
  const sites = objectOrEmptyIfFalsy(books.sites);
  let stock = {};
  let mainCity = CITIES[0];
  if (CITIES.includes(cfg.main_city)) {
    mainCity = cfg.main_city;
  }
  if (divisionNames.length) {
    const stockArgs = divisionNames.map((name) => {
      const division = books.divisions[name];
      const materials = materialsOf(objectOrEmptyIfFalsy(table.industries[division.industry]));
      return [
        name,
        listOrEmptyIfFalsy(division.cities),
        materials,
        listOrEmptyIfFalsy(division.products),
        mainCity,
      ];
    });
    stock = await readChild(
      ns,
      kit,
      lobe,
      READER_FILES.stock,
      stockArgs,
      cfg,
    );
  }
  const divisions = {};
  for (const name of divisionNames) {
    divisions[name] = {
      ...books.divisions[name],
      offices: fieldOrEmptyIfFalsy(sites[name], "offices"),
      warehouses: fieldOrEmptyIfFalsy(sites[name], "warehouses"),
      materials: fieldOrEmptyIfFalsy(stock[name], "materials"),
      products: fieldOrEmptyIfFalsy(stock[name], "products"),
      productStock: fieldOrEmptyIfFalsy(stock[name], "productStock"),
    };
  }
  const corp = objectOrEmptyIfFalsy(books.corp);
  let offer = null;
  if (books.offer) {
    offer = books.offer;
  }
  return {
    corp,
    offer,
    divisions,
    shop: lobe.shop,
  };
}

/** Hours each closed round took, start to the next round's start: the measured round length (orders.js). */
export function roundHours(rounds) {
  const out = {};
  for (const [roundKey, round] of Object.entries(objectOrEmptyIfFalsy(rounds))) {
    const next = objectOrEmptyIfFalsy(rounds)[Number(roundKey) + 1];
    let startedAt = 0;
    if (round) {
      startedAt = finiteOr(round.startedAt, 0);
    }
    let nextStartedAt = 0;
    if (next) {
      nextStartedAt = finiteOr(next.startedAt, 0);
    }
    if (startedAt > 0 && nextStartedAt > startedAt) {
      out[roundKey] = (nextStartedAt - startedAt) / 3.6e6;
    }
  }
  return out;
}

/** A landed action's memory: a round counts its money as paid-in capital only once its child succeeds. */
export function applyDone(mem, action) {
  if (mem && action && action.operationName === "accept" && finiteOr(action.raise) > 0) {
    mem.raised = finiteOr(mem.raised, 0) + action.raise;
  }
  if (mem && action && action.operationName === "sway" && objectOrEmptyIfFalsy(mem.swayPaid)[action.args[0]]) {
    mem.swayPaid[action.args[0]].dollarsPaid += finiteOr(action.args[1], 0); // the ask it pays toward (plan/corp/orders.js)
  }
  // every round taken, for the Eye's CORP card: [round, dollars, ms of corp cycles since founding (countCycles), taken by the snipe]
  // ...and, unsniped, why in a few words: the round's miss or done note (plan/corp/snipe.js), else no strike was ordered
  if (mem && action && action.operationName === "accept" && finiteOr(action.raise) > 0) {
    const round = latestRound(mem);
    let ownStrike = false;
    if (mem.snipeMiss === round) {
      ownStrike = true;
    } else if (round === 1 && listOrEmptyIfFalsy(mem.snipeDone).includes(1)) {
      ownStrike = true;
    }
    const whyNotes = [];
    if (action.snipe !== true) {
      if (ownStrike) {
        const withoutRound = textOrEmptyIfFalsy(mem.snipeWhy).replace(/^round \d+:? /, "");
        const firstPart = withoutRound.split(/[:(]/)[0];
        whyNotes.push(firstPart.trim().slice(0, 48));
      } else {
        whyNotes.push("no strike ordered");
      }
    }
    if (!mem.taken) {
      mem.taken = [];
    }
    let cyclesMs = null;
    if (finiteOr(mem.cycles) !== null) {
      cyclesMs = mem.cycles * CORP_CYCLE_MS;
    }
    mem.taken.push([
      round,
      action.raise,
      cyclesMs,
      action.snipe === true,
      ...whyNotes,
    ]);
  }
  // the spend ledger: every paid child by round, kind (child.operationName) and target (a division or an upgrade), so a round's
  // money can be traced
  if (mem && action && finiteOr(action.cost, 0) > 0) {
    const round = latestRound(mem);
    if (!mem.spend) {
      mem.spend = {};
    }
    if (!mem.spend[round]) {
      mem.spend[round] = { kind: {}, at: {} };
    }
    const ledger = mem.spend[round];
    function addCost(totals, key) {
      totals[key] = Math.round(finiteOr(totals[key], 0) + action.cost);
    }
    addCost(ledger.kind, `${action.child}.${action.operationName}`);
    const firstArg = listOrEmptyIfFalsy(action.args)[0];
    let target;
    if (firstArg && typeof firstArg === "object") {
      // a snipe's payload: its first division
      const firstDivision = objectOrEmptyIfFalsy(listOrEmptyIfFalsy(firstArg.divisions)[0]);
      target = String(valueOrIfMissing(firstDivision.name, "?"));
    } else {
      target = String(valueOrIfMissing(firstArg, "?"));
    }
    addCost(ledger.at, target);
  }
}

/**
 * The snipe drone's answer (plan/corp/snipe.js): a run ends the snipe, a round it took is recorded like an accept
 * (paid-in capital, the Eye's taken list); a failed run, or one with no warehouse landed (its division's expand child
 * failed) or no office landed (short funds), keeps the hold, which gives up on its own clock.
 * -> the decisions line's fields, or null.
 */
export function snipeLanded(mem, result) {
  let outcome = null;
  if (result && result.ok) {
    outcome = objectOrEmptyIfFalsy(result.value);
  }
  if (!outcome) {
    return null;
  }
  const landedSites = finiteOr(outcome.houses, 0) > 0 && finiteOr(outcome.offices, 0) > 0;
  if (!landedSites && outcome.accepted !== true) {
    return { result: "retry", why: textOrEmptyIfFalsy(outcome.why).replace(/\s+/g, "_") };
  }
  const round = finiteOr(outcome.round, 1);
  const doneRounds = new Set([...listOrEmptyIfFalsy(mem.snipeDone), round]);
  mem.snipeDone = [...doneRounds];
  mem.snipeWhy = textOrEmptyIfFalsy(outcome.why);
  delete mem.snipeHold;
  let raised = 0;
  if (outcome.accepted === true) {
    raised = finiteOr(outcome.raised, 0);
  }
  if (!(raised > 0)) {
    mem.snipeMiss = round; // path stops striking this round: its own rule and the normal build take it
  }
  if (raised > 0) {
    applyDone(mem, {
      operationName: "accept",
      raise: raised,
      cost: 0,
      args: [],
      snipe: true,
    });
  }
  let offerList = [];
  if (Array.isArray(outcome.offers)) {
    offerList = outcome.offers;
  }
  const offers = offerList.map((offer) => Math.round(finiteOr(offer, 0) / 1e9)).join("/");
  let resultName = "noSpike";
  if (raised > 0) {
    resultName = "accepted";
  }
  let offersText = "none";
  if (offers) {
    offersText = offers;
  }
  return {
    result: resultName,
    round,
    raised: Math.round(raised),
    base: Math.round(finiteOr(outcome.base, 0)),
    offersB: offersText,
    cycles: finiteOr(outcome.cycles, 0),
    why: mem.snipeWhy.replace(/\s+/g, "_"),
  };
}

/** A failed action child or op, to state/os-errors.txt: once a minute per message, never silent. detail rides along, out of the key. */
function childFailed(kit, lobe, where, why, detail = "") {
  const key = `${where}:${why}`;
  if (!lobe.childErrAt) {
    lobe.childErrAt = {};
  }
  const errorTimes = lobe.childErrAt;
  let lastAt = 0;
  if (errorTimes[key]) {
    lastAt = errorTimes[key];
  }
  if (Date.now() - lastAt < 60e3) {
    return;
  }
  errorTimes[key] = Date.now();
  let message;
  if (detail) {
    message = `${why}; ${detail}`;
  } else {
    message = String(why);
  }
  kit.error(`child:${where}`, new Error(message));
}

/** What a failed op asked and what the pass read before it, so the game's refusal can be named: its args, the funds read,
 * the cost of the ops landed before it this pass, and its division's products against the limit. */
export function failDetail(snap, action, landed) {
  const division = objectOrEmptyIfFalsy(snap.divisions)[action.args[0]];
  // the cost of every landed op, added in order; landed must be a list
  const spent = landed.reduce((total, done) => total + finiteOr(done.cost, 0), 0);
  let shelf = "";
  if (division) {
    shelf = ` products=${Object.keys(objectOrEmptyIfFalsy(division.products)).length}/${division.maxProducts}`;
  }
  return `args=${JSON.stringify(action.args).slice(0, 300)} funds=${Math.round(finiteOr(snap.corp.funds, 0))} spent=${Math.round(spent)}${shelf}`;
}

// Our dividend income is the mean of this lobe life's last DIVIDEND_CYCLES cycle readings (one a pass, a pass a START). On any
// rising ramp a mean of 2 is at least half the newest, so it lags by under one doubling; it halves a one-cycle product lump.
// A 15 min mean reads a compounding public corp's dividend tens of times under the cycle the game pays.
export const DIVIDEND_CYCLES = 2;
// The corp's profit now is the mean of this lobe life's last PROFIT_CYCLES readings. A public corp's profit drops by up to
// six orders of magnitude for 4-8 readings every few minutes and climbs back; a mean of 6 rides most of the dip on the
// readings before it, and on a clean ramp it lags the newest reading by under one doubling 9 times in 10.
export const PROFIT_CYCLES = 6;

/** One city's row for the Eye: [city, employees, size, morale, energy, warehouse used, warehouse size]. */
function siteRow(division, city) {
  const office = objectOrEmptyIfFalsy(division.offices)[city];
  const warehouse = objectOrEmptyIfFalsy(division.warehouses)[city];
  const row = [city, null, null, null, null, null, null];
  if (office) {
    row[1] = wholeNumber(office.numEmployees);
    row[2] = wholeNumber(office.size);
    row[3] = wholeNumber(office.avgMorale);
    row[4] = wholeNumber(office.avgEnergy);
  }
  if (warehouse) {
    row[5] = wholeNumber(warehouse.sizeUsed);
    row[6] = wholeNumber(warehouse.size);
  }
  return row;
}

/**
 * paid: this lobe life's dividend readings, our cut $/s after tribute each (`dividendEarnings`, the game's last cycle);
 * profits: its profit readings, revenue - expenses $/s each (the game's last cycle).
 */
export function summarize(snap, plan, table, cfg, mem, paid = [], profits = []) {
  const corp = objectOrEmptyIfFalsy(snap.corp);
  const researched = fieldOrEmptyIfFalsy(snap.shop, "researched");
  const phase = objectOrEmptyIfFalsy(plan.phase);
  let round = objectOrEmptyIfFalsy(mem.rounds)[phase.round];
  if (!round) {
    round = null;
  }
  // whole numbers, so twenty divisions stay under the 16 KB report cap
  const divisions = [];
  for (const [name, division] of Object.entries(objectOrEmptyIfFalsy(snap.divisions))) {
    const products = Object.values(objectOrEmptyIfFalsy(division.products));
    const studied = objectOrEmptyIfFalsy(researched[name]);
    const finished = products.filter((product) => finiteOr(product.developmentProgress, 0) >= 100);
    divisions.push({
      name,
      industry: division.industry,
      cities: listOrEmptyIfFalsy(division.cities).length,
      profitPerS: wholeNumber(finiteOr(division.lastCycleRevenue, 0) - finiteOr(division.lastCycleExpenses, 0)),
      products: products.length,
      finished: finished.length,
      researchHeld: wholeNumber(division.researchPoints),
      marketTaTwoPointsShort: wholeNumber(marketTa2PointsShort(table, { researched: studied, researchHeld: finiteOr(division.researchPoints, 0) })),
      hasMarketTaTwo: objectOrEmptyIfFalsy(researched[name])[STUDY_NAMES.marketTaTwo] === true,
      // the Eye's INDUSTRY tab: rates, market standing, each product and each city's office and warehouse
      revenuePerS: wholeNumber(division.lastCycleRevenue),
      expensesPerS: wholeNumber(division.lastCycleExpenses),
      awareness: wholeNumber(division.awareness),
      popularity: wholeNumber(division.popularity),
      adverts: finiteOr(division.numAdVerts, 0),
      maxProducts: finiteOr(division.maxProducts, 0),
      boosted: Boolean(objectOrEmptyIfFalsy(objectOrEmptyIfFalsy(mem.boostFilled).divisionsFilled)[name]),
      productRows: products.map((product) => [
        product.name,
        wholeNumber(product.developmentProgress),
        wholeNumber(product.effectiveRating),
        wholeNumber(product.stored),
      ]),
      sites: listOrEmptyIfFalsy(division.cities).map((city) => siteRow(division, city)),
    });
  }
  // profit now: the mean of the last PROFIT_CYCLES readings, null until this lobe life has them; the last cycle alone for the Eye
  let profitPerS = null;
  if (profits.length >= PROFIT_CYCLES) {
    profitPerS = sumOf(profits.slice(-PROFIT_CYCLES)) / PROFIT_CYCLES;
  }
  let profitCyclePerS = null;
  if (corp.revenue !== undefined) {
    profitCyclePerS = finiteOr(corp.revenue, 0) - finiteOr(corp.expenses, 0);
  }
  let roundNow = null;
  if (!corp.public && phase.round) {
    roundNow = phase.round;
  }
  let offerFunds;
  let offerShares;
  if (snap.offer) {
    offerFunds = finiteOr(snap.offer.funds);
    offerShares = finiteOr(snap.offer.shares);
  } else {
    offerFunds = finiteOr(snap.offer);
    offerShares = finiteOr(snap.offer);
  }
  let readyWhy = "";
  if (phase.why) {
    readyWhy = phase.why;
  }
  let roundStartedAt = null;
  let roundReadyAt = null;
  if (round) {
    roundStartedAt = round.startedAt;
    roundReadyAt = round.readyAt;
  }
  const hoursPerRound = roundHours(mem.rounds);
  const paidInCapital = paidInMoney(mem);
  let taken = [];
  if (Array.isArray(mem.taken)) {
    taken = mem.taken;
  }
  const bribeOpen = finiteOr(corp.valuation, 0) >= bribeValuationFloor(objectOrEmptyIfFalsy(table).constants);
  // our dividend cut $/s over the last DIVIDEND_CYCLES readings; null until this lobe life has them, a private corp a measured 0
  let otherIncomePerS = null;
  if (paid.length >= DIVIDEND_CYCLES) {
    otherIncomePerS = sumOf(paid.slice(-DIVIDEND_CYCLES)) / DIVIDEND_CYCLES;
  }
  const unlocks = objectOrEmptyIfFalsy(objectOrEmptyIfFalsy(snap.shop).unlocks);
  // dividends reach us whole
  let tributeFree = false;
  if (unlocks[UNLOCK_NAMES.shadyAccounting] && unlocks[UNLOCK_NAMES.government]) {
    tributeFree = true;
  }
  // what the pair still costs
  let tributeCost = 0;
  for (const unlock of [UNLOCK_NAMES.shadyAccounting, UNLOCK_NAMES.government]) {
    if (!unlocks[unlock]) {
      tributeCost = tributeCost + finiteOr(objectOrEmptyIfFalsy(table.unlocks)[unlock], 0);
    }
  }
  let unbuilt = "";
  if (phase.unbuilt) {
    unbuilt = phase.unbuilt;
  }
  let supply = null;
  if (phase.supply) {
    supply = phase.supply;
  }
  let answers = [];
  if (Array.isArray(phase.answers)) {
    answers = phase.answers;
  }
  let reserve;
  if (plan.budget) {
    reserve = finiteOr(plan.budget.reserve);
  } else {
    reserve = finiteOr(plan.budget);
  }
  const padGb = snipePadGb(cfg, mem, snap);
  const strikeEndsAt = snipeHoldEnd(cfg, mem);
  let holdMinutes = Number(cfg.snipe_hold_minutes);
  if (!holdMinutes) {
    holdMinutes = 10;
  }
  return {
    profitPerS,
    profitCyclePerS,
    formatVersion: 1,
    name: textOrEmptyIfFalsy(corp.name),
    funds: finiteOr(corp.funds),
    revenuePerS: finiteOr(corp.revenue),
    round: roundNow,
    offer: offerFunds,
    offerShares,
    ready: phase.ready === true,
    stuck: phase.stuck === true,
    readyWhy,
    roundStartedAt,
    roundReadyAt,
    roundHours: hoursPerRound,
    paidIn: paidInCapital,
    taken,
    valuation: finiteOr(corp.valuation),
    bribeOpen,
    public: corp.public === true,
    ownedShares: finiteOr(corp.numShares),
    totalShares: finiteOr(corp.totalShares),
    dividendRate: finiteOr(corp.dividendRate),
    tributeModifier: finiteOr(corp.tributeModifier), // the game's tribute, the pair's cuts in it (Corporation.ts:393-398): the brain prices our cut on it
    otherIncomePerS,
    tributeFree,
    tributeCost,
    // keep these live: without them no dividend or payout is ordered
    growth: finiteOr(phase.growth),
    built: phase.built === true,
    unbuilt,
    divisions,
    // what the company can hand out and its answer to each request
    supply,
    answers,
    reserve,
    padGb, // the pad the next child needs past the standing one (plan/place.js corpPadGb)
    strikeEndsAt, // the strike round's last moment: a held install is ready then (brain/steps.js strikeLeftS)
    strikeHoldS: holdMinutes * 60, // a round's bound: the strike's time left between rounds, no clock running
  };
}

/** The snipe drone's GB while a strike is pending, else null; no snapshot (a restart) reads round 1 off the keep. */
export function snipePadGb(cfg, mem, snap) {
  let corp = snap;
  let offer = snap;
  if (snap) {
    corp = snap.corp;
    offer = snap.offer;
  }
  const pending = snipePending(
    cfg,
    mem,
    corp,
    offer,
  );
  if (pending) {
    return SNIPE_RAM_GB;
  }
  return null;
}

/**
 * Record-only lines for a node's review (the box keeps 400): divisions, study, offer, product, snipeWhy. Called last in
 * the pass, after it decided and acted: it reads the pass's own values and writes the log and st.reviewRecord (its clocks and
 * the products waiting for a line; not in the keep, read nowhere else). Clocks from cfg.shopMs (5 min): an unchanged
 * division list one line a shopMs; a changed list, an open offer, the products and a new snipe why one a fifth (60 s).
 * previousSnap: the pass before's snapshot; landed: this pass's landed actions; took: mem.taken's length before them.
 */
export function recordReviewLines(kit, lobe, { snap, previousSnap: prev, plan, landed, took, configuration: cfg, table, now }) {
  if (!lobe.reviewRecord) {
    lobe.reviewRecord = {};
  }
  const rec = lobe.reviewRecord;
  const mem = objectOrEmptyIfFalsy(lobe.lobeMemory);
  const corp = objectOrEmptyIfFalsy(snap.corp);
  const divisions = objectOrEmptyIfFalsy(snap.divisions);
  function say(kind, fields) {
    kit.log({ box: "decisions", line: kit.line("corp", kind, fields) });
  }
  const slowMs = cfg.shopMs;
  const fastMs = cfg.shopMs / 5;
  // true (and the clock restarts) when the clock's wait has passed
  function due(clockKey, waitMs) {
    let lastAt = 0;
    if (rec[clockKey]) {
      lastAt = rec[clockKey];
    }
    if (now - lastAt >= waitMs) {
      rec[clockKey] = now;
      return true;
    }
    return false;
  }
  const labs = { labs: mem.labs };
  const profit = shortExp(finiteOr(corp.revenue, 0) - finiteOr(corp.expenses, 0));
  // divisions: name:industry:role:products, then offices:seats:best finished rating, its effective rating and the mean
  // quality of the Plants and Chemicals it takes in (what sets a product's rating); the first part is the change key
  const rows = [];
  for (const [name, division] of Object.entries(divisions)) {
    const made = Object.values(objectOrEmptyIfFalsy(division.products));
    const offices = Object.values(objectOrEmptyIfFalsy(division.offices));
    let best = null;
    for (const product of made) {
      if (finiteOr(product.developmentProgress, 0) < 100) {
        continue;
      }
      if (finiteOr(product.rating, 0) > finiteOr(objectOrEmptyIfFalsy(best).rating, -1)) {
        best = product;
      }
    }
    const top = objectOrEmptyIfFalsy(best);
    const industryData = objectOrEmptyIfFalsy(objectOrEmptyIfFalsy(table.industries)[division.industry]);
    const required = objectOrEmptyIfFalsy(industryData.requiredMaterials);
    const qualities = [];
    for (const material of ["Plants", "Chemicals"]) {
      if (!(material in required)) {
        continue;
      }
      const readings = [];
      for (const cityStock of Object.values(objectOrEmptyIfFalsy(division.materials))) {
        const quality = finiteOr(objectOrEmptyIfFalsy(objectOrEmptyIfFalsy(cityStock)[material]).quality);
        if (quality !== null) {
          readings.push(quality);
        }
      }
      if (readings.length) {
        qualities.push(`${material[0]}${(sumOf(readings) / readings.length).toFixed(2)}`);
      }
    }
    let role = "earner";
    if (isLab(labs, name)) {
      role = "lab";
    }
    let seats = 0;
    for (const office of offices) {
      seats = seats + wholeNumber(office.size);
    }
    let qualityPart = "";
    if (qualities.length) {
      qualityPart = `:q${qualities.join("/")}`;
    }
    rows.push([
      `${name}:${division.industry}:${role}:${made.length}p`,
      `:${offices.length}o:${seats}s:r${wholeNumber(top.rating)}:e${wholeNumber(top.effectiveRating)}${qualityPart}`,
    ]);
  }
  const key = rows.map((row) => row[0]).join(",");
  let divisionWait = slowMs;
  if (key !== rec.divKey) {
    divisionWait = fastMs;
  }
  if (rows.length && due("divAt", divisionWait)) {
    rec.divKey = key;
    say("divisions", {
      n: rows.length,
      funds: shortExp(corp.funds),
      revenue: shortExp(corp.revenue),
      profit,
      valuation: shortExp(corp.valuation),
      public: corp.public === true,
      dividendRate: finiteOr(corp.dividendRate, 0),
      list: rows.map((row) => row.join("")).join(","),
    });
  }
  // study: every study this pass bought, its points and the share of the industry's revenue the plan prices it at
  const studies = [];
  for (const action of landed) {
    if (action.child !== "study" || action.operationName !== "study") {
      continue;
    }
    const [divisionName, studyName] = action.args;
    const industry = objectOrEmptyIfFalsy(divisions[divisionName]).industry;
    const data = objectOrEmptyIfFalsy(objectOrEmptyIfFalsy(table.industries)[industry]);
    const info = objectOrEmptyIfFalsy(objectOrEmptyIfFalsy(table.studies)[studyName]);
    const earners = Object.keys(divisions).filter((otherName) => divisions[otherName].industry === industry && !isLab(labs, otherName));
    const points = wholeNumber(info.cost);
    const gain = studyGain(
      studyName,
      info,
      Boolean(data.makesProducts),
      data,
      shelvesOf(divisions, earners),
    );
    studies.push(`${divisionName}:${studyName}:${points}pt:+${(100 * gain).toFixed(1)}%`);
  }
  if (studies.length) {
    say("study", { n: studies.length, list: studies.join(",") });
  }
  // offer: a round taken this pass (the funds and sites it was taken on), else the open offer
  const offer = objectOrEmptyIfFalsy(snap.offer);
  const taken = listOrEmptyIfFalsy(mem.taken).slice(took);
  let sites = 0;
  for (const division of Object.values(divisions)) {
    sites = sites + Object.keys(objectOrEmptyIfFalsy(division.offices)).length + Object.keys(objectOrEmptyIfFalsy(division.warehouses)).length;
  }
  for (const takenRow of taken) {
    const fields = {
      result: "accepted",
      round: takenRow[0],
      raised: shortExp(takenRow[1]),
      snipe: takenRow[3] === true,
    };
    if (takenRow[4]) {
      fields.noSnipe = takenRow[4].replace(/\s+/g, "_");
    }
    fields.funds = shortExp(corp.funds);
    fields.profit = profit;
    fields.sites = sites;
    say("offer", fields);
  }
  if (!taken.length && corp.public !== true && finiteOr(offer.funds, 0) > 0 && due("offerAt", fastMs)) {
    say("offer", {
      result: "open",
      round: finiteOr(offer.round),
      offer: shortExp(offer.funds),
      funds: shortExp(corp.funds),
      profit,
    });
  }
  let why = listOrEmptyIfFalsy(plan.notes).find((note) => /^snipe: /.test(note));
  if (!why) {
    if (mem.snipeWhy) {
      why = `snipe: ${mem.snipeWhy}`;
    } else {
      why = "";
    }
  }
  if (why && why !== rec.why && due("whyAt", fastMs)) {
    rec.why = why;
    say("snipeWhy", { why: why.slice(7, 167) });
  }
  // product: finished since the last pass, or dropped by this one; name:what:rating:design:marketing, twelve a line
  if (!rec.products) {
    rec.products = [];
  }
  const waiting = rec.products;
  function productLine(divisionName, productName, product, what) {
    return `${divisionName}/${productName}:${what}:r${wholeNumber(product.rating)}:d${shortExp(product.designInvestment)}:m${shortExp(product.advertisingInvestment)}`;
  }
  for (const [divisionName, division] of Object.entries(divisions)) {
    for (const [productName, product] of Object.entries(objectOrEmptyIfFalsy(division.products))) {
      const before = fieldOrEmptyIfFalsy(fieldOrEmptyIfFalsy(prev, "divisions")[divisionName], "products");
      let wasUnfinished = false;
      if (before[productName] && finiteOr(before[productName].developmentProgress, 0) < 100) {
        wasUnfinished = true;
      }
      if (wasUnfinished && finiteOr(product.developmentProgress, 0) >= 100) {
        waiting.push(productLine(
          divisionName,
          productName,
          product,
          "done",
        ));
      }
    }
  }
  for (const action of landed) {
    if (action.child === "product" && action.operationName === "drop") {
      const product = objectOrEmptyIfFalsy(objectOrEmptyIfFalsy(divisions[action.args[0]]).products)[action.args[1]];
      if (product) {
        waiting.push(productLine(
          action.args[0],
          action.args[1],
          product,
          "drop",
        ));
      }
    }
  }
  if (waiting.length && due("productAt", fastMs)) {
    const list = waiting.splice(0, 12);
    say("product", { n: list.length, list: list.join(",") });
  }
  // dev: the lead product's main office when it starts, a minute on (its dev buys landed) and at its finish, so the
  // next founding checks predMin against tookMin (plan/corp/jobs.js)
  let mainCity = CITIES[0];
  if (CITIES.includes(cfg.main_city)) {
    mainCity = cfg.main_city;
  }
  const lead = leadProduct({
    corporationInfo: corp,
    divisions,
    mainCity,
    lobeMemory: mem,
    shop: snap.shop,
  });
  function devLine(stage, devRecord, more = {}) {
    const division = objectOrEmptyIfFalsy(divisions[devRecord.ownerDivision]);
    const office = objectOrEmptyIfFalsy(objectOrEmptyIfFalsy(division.offices)[mainCity]);
    const jobs = objectOrEmptyIfFalsy(office.employeeJobs);
    const levels = objectOrEmptyIfFalsy(objectOrEmptyIfFalsy(snap.shop).upgrades);
    const progress = finiteOr(objectOrEmptyIfFalsy(objectOrEmptyIfFalsy(division.products)[devRecord.name]).developmentProgress, 0);
    const jobText = `o${wholeNumber(jobs.Operations)}/e${wholeNumber(jobs.Engineer)}/b${wholeNumber(jobs.Business)}`
      + `/m${wholeNumber(jobs.Management)}/r${wholeNumber(jobs["Research & Development"])}/i${wholeNumber(jobs.Intern)}`;
    say("dev", {
      at: stage,
      ownerDivision: devRecord.ownerDivision,
      product: devRecord.name,
      progressPercent: wholeNumber(progress),
      size: wholeNumber(office.size),
      employeeCount: wholeNumber(office.numEmployees),
      jobs: jobText,
      morale: finiteOr(office.avgMorale, 0).toFixed(1),
      energy: finiteOr(office.avgEnergy, 0).toFixed(1),
      neural: wholeNumber(levels[UPGRADE_NAMES.neural]),
      focus: wholeNumber(levels[UPGRADE_NAMES.focus]),
      speech: wholeNumber(levels[UPGRADE_NAMES.speech]),
      nootropicLevel: wholeNumber(levels[UPGRADE_NAMES.nootropic]),
      predMin: developmentMinutesLeft(objectOrEmptyIfFalsy(office.employeeProductionByJob), progress).toFixed(1),
      funds: shortExp(corp.funds),
      minuteValue: shortExp(developmentMinuteValue(paidInMoney(mem))),
      ...more,
    });
  }
  if (lead && !rec.leadDevelopment) {
    rec.leadDevelopment = { ownerDivision: lead.ownerDivision, name: lead.name, at: now };
    devLine("start", rec.leadDevelopment);
  } else if (lead && !rec.leadDevelopment.spent && now - rec.leadDevelopment.at >= 60e3) {
    rec.leadDevelopment.spent = true;
    devLine("spent", rec.leadDevelopment);
  }
  let leadProgress = 0;
  if (rec.leadDevelopment && !rec.leadDevelopment.done) {
    leadProgress = objectOrEmptyIfFalsy(objectOrEmptyIfFalsy(objectOrEmptyIfFalsy(divisions[rec.leadDevelopment.ownerDivision]).products)[rec.leadDevelopment.name]).developmentProgress;
  }
  if (finiteOr(leadProgress, 0) >= 100) {
    rec.leadDevelopment.done = true;
    devLine("done", rec.leadDevelopment, { tookMin: ((now - rec.leadDevelopment.at) / 60e3).toFixed(1) });
  }
}

/** One pass: read, decide, act. -> {state, why}. */
export async function runPass(ns, kit, lobe, order, cfg, table, now) {
  const want = objectOrEmptyIfFalsy(order.want);
  if (finiteOr(want.maxDivisions) > 0) {
    cfg = { ...cfg, max_divisions: Math.min(maxDivisions(cfg), want.maxDivisions) }; // the node's cap
  }
  const money = budgetState(lobe, order, kit.orderBoot);
  let cash = null;
  if (kit.world && kit.world.view && kit.world.view.money) {
    const moneyView = kit.world.view.money;
    if (finiteOr(moneyView.cash) !== null) {
      cash = moneyView.cash;
    }
  }
  const snap = await readSnapshot(
    ns,
    kit,
    lobe,
    table,
    cfg,
    now,
  );
  const snapCorp = objectOrEmptyIfFalsy(snap.corp);
  let profit = null;
  if (snapCorp.revenue !== undefined) {
    profit = finiteOr(snapCorp.revenue, 0) - finiteOr(snapCorp.expenses, 0);
  }
  if (profit !== null) {
    lobe.profits = [...listOrEmptyIfFalsy(lobe.profits), profit].slice(-PROFIT_CYCLES);
  }
  if (finiteOr(snapCorp.dividendEarnings) !== null) {
    lobe.paid = [...listOrEmptyIfFalsy(lobe.paid), snapCorp.dividendEarnings].slice(-DIVIDEND_CYCLES);
  }
  // brain down: no buy left running
  const sniped = listOrEmptyIfFalsy(lobe.lobeMemory.snipeDone).length;
  const took = listOrEmptyIfFalsy(lobe.lobeMemory.taken).length; // recordReviewLines'
  const prev = lobe.lastSnap; // recordReviewLines'
  let budget;
  if (kit.safe) {
    budget = 0;
  } else {
    budget = money.left;
  }
  let requests = [];
  if (Array.isArray(order.requests)) {
    requests = order.requests;
  }
  const plan = decideLobe({
    snap,
    configuration: cfg,
    table,
    lobeMemory: lobe.lobeMemory,
    now,
    cash,
    budget,
    hoursLeft: finiteOr(order.horizonHours),
    want: { ...want, horizonHours: finiteOr(order.horizonHours) },
    requests,
    rep: lobe.lastState,
    previousOrder: lobe.lobeMemory.lastOrder,
    safe: Boolean(kit.safe),
    cycles: lobe.cycles,
  });
  const { round, acceptRound } = plan.order; // the lobe's own order (not the brain's): an accept holds across a restart
  lobe.lobeMemory.lastOrder = { round, acceptRound };
  lobe.lastSnap = snap;
  // the hold gave up or found nothing to spike: say so (the drone's own outcome is logged where it lands)
  if (listOrEmptyIfFalsy(lobe.lobeMemory.snipeDone).length > sniped) {
    const fields = { result: "off", why: textOrEmptyIfFalsy(lobe.lobeMemory.snipeWhy).replace(/\s+/g, "_") };
    kit.log({ box: "decisions", line: kit.line("corp", "snipe", fields) });
  }
  if (plan.phase && plan.phase.guard) {
    const guard = String(plan.phase.guard);
    kit.decide("corpGuard", guard.split(":")[0], { why: guard.slice(0, 160).replace(/\s+/g, "_") });
  }
  const done = [];
  const landed = [];
  // a division sold this pass takes no more orders
  const shedActions = plan.actions.filter((action) => action.operationName === "shed");
  const shedNow = new Set(shedActions.map((action) => action.args[0]));
  const keptActions = plan.actions.filter((action) => action.operationName === "shed" || !shedNow.has(action.args[0]));
  for (const group of groupByChild(keptActions)) {
    let timeoutMs = cfg.childTimeoutMs;
    if (group.child === "snipe") {
      timeoutMs = SNIPE_TIMEOUT_MS;
    }
    const answer = await runChild(
      ns,
      kit,
      lobe,
      CHILDREN[group.child],
      group.operationCalls,
      cfg,
      timeoutMs,
    );
    // no room is a wait, as a reader's: main's catch keeps the STARTs, so the pass runs again next tick, no error line
    if (!answer.ok && /noRoom/.test(answer.why)) {
      throw new Error(`${group.child}: ${answer.why}`);
    }
    if (!answer.ok) {
      childFailed(
        kit,
        lobe,
        group.child,
        answer.why,
      );
      continue; // timeout: the next pass decides again
    }
    let results = [];
    if (answer.data && answer.data.results) {
      results = answer.data.results;
    }
    group.actions.forEach((action, i) => {
      const res = results[i];
      if (res && res.ok) {
        done.push(action.why);
        landed.push(action);
        applyDone(lobe.lobeMemory, action);
        if (["accept", "public", "dividends", "shed", "industry"].includes(action.operationName)) {
          const fields = { why: String(action.why).slice(0, 120).replace(/\s+/g, "_") };
          kit.log({ box: "decisions", line: kit.line("corp", action.operationName, fields) });
        }
        const mark = swayRow(action, kit.line);
        if (mark) {
          kit.log(mark);
        }
      } else {
        // the game's division cap (20 x CorporationDivisions) refused a new industry: next pass sells one Diner and the
        // expand retries
        let errorValue = res;
        if (res) {
          errorValue = res.error;
        }
        if (action.operationName === "industry" && /too many divisions/i.test(String(errorValue))) {
          lobe.lobeMemory.shedDiner = true;
        }
        let reason = "no answer";
        if (res) {
          reason = res.error;
        }
        childFailed(
          kit,
          lobe,
          `${group.child}.${action.operationName}`,
          reason,
          failDetail(snap, action, landed),
        );
      }
      if (action.child === "snipe") {
        const snipeFields = snipeLanded(lobe.lobeMemory, res);
        if (snipeFields) {
          kit.log({ box: "decisions", line: kit.line("corp", "snipe", snipeFields) });
        }
      }
    });
    // a new unlock, level, study or division makes the cached shop stale (a new division's research map is its industry's)
    if (["found", "grow", "study", "finance", "expand"].includes(group.child)) {
      lobe.lobeMemory.shopDirty = true;
    }
  }
  if (done.length) {
    lobe.last = done[done.length - 1];
  }
  lobe.lastState = summarize(
    snap,
    plan,
    table,
    cfg,
    lobe.lobeMemory,
    lobe.paid,
    lobe.profits,
  );
  // record-only: never fails a pass
  try {
    recordReviewLines(kit, lobe, {
      snap,
      previousSnap: prev,
      plan,
      landed,
      took,
      configuration: cfg,
      table,
      now,
    });
  } catch (err) {
    kit.error("record", err);
  }
  let why = "";
  if (lobe.last) {
    why = lobe.last;
  } else if (plan.phase && plan.phase.why) {
    why = plan.phase.why;
  }
  return { state: lobe.lastState, why };
}

/** A bribe the game took, as a log row, else null: its node-log line and `bribed` [faction, dollars], the fact the brain
 *  adds to the faction's rep as it files the row (brain/inbox.js fileLog; a log row is delivered once). It reads the landed
 *  action and writes nothing the lobe reads: no state, no memory. */
export function swayRow(action, line) {
  if (action.operationName !== "sway") {
    return null;
  }
  const fields = { faction: String(action.args[0]).replace(/\s+/g, "_"), dollarsPaid: Math.round(action.args[1]), log: "node" };
  return { box: "decisions", line: line("corp", "bribed", fields), bribed: [action.args[0], action.args[1]] };
}

// the TA price states stay out: they are large (23 of 32 KB with twenty divisions), so the brain drops the whole keep
// and a restart loses the measured rates with it; taPrice resumes each one from the price the game still charges.
// The TA.II switch times stay out too: a key per product and per city material (197 keys, 8 of 32 KB at 18 divisions;
// past the cap the brain drops every keep write); a missing time re-sends the
// idempotent switch once (data.js taSwitchDue), which is all it costs
export function keepToSave(lobe) {
  let mem = lobe.lobeMemory;
  if (lobe.lobeMemory) {
    mem = { ...lobe.lobeMemory, customTaPrices: undefined, marketTaTwoSetAt: undefined };
  }
  return { key: lobe.key, spent: lobe.spent, lobeMemory: mem };
}

/** Every standing buy back to 0 before the lobe leaves; a failed child is logged, never retried here. */
async function zeroOnStop(ns, kit, lobe, cfg) {
  const ops = zeroStandingBuys(lobe.lastSnap, lobe.table);
  if (!ops.length) {
    return;
  }
  const answer = await runChild(
    ns,
    kit,
    lobe,
    CHILDREN.supply,
    ops.map((buy) => ({ operationName: buy.operationName, args: buy.args })),
    cfg,
  );
  kit.log({ box: "decisions", line: kit.line("corp", "zeroBuys", { operationCalls: ops.length, ok: answer.ok }) });
}

/** Job `found {name, selfFund}`: re-checks the game first (a repeated id acts once). */
async function found(ns, kit, lobe, job, cfg) {
  const jobData = objectOrEmptyIfFalsy(job.data);
  let name = "Helpful Intelligence";
  if (jobData.name) {
    name = String(jobData.name);
  }
  const selfFund = jobData.selfFund === true;
  if (ns.corporation.hasCorporation()) {
    return kit.done(
      job.id,
      true,
      "already",
      { founded: false },
    );
  }
  const can = String(ns.corporation.canCreateCorporation(selfFund));
  if (can !== "Success") {
    return kit.done(
      job.id,
      false,
      `refused=${can}`,
      { founded: false },
    );
  }
  const answer = await runChild(
    ns,
    kit,
    lobe,
    CHILDREN.found,
    [{ operationName: "create", args: [name, selfFund] }],
    cfg,
  );
  let ok = false;
  if (answer.ok && answer.data && answer.data.results && answer.data.results[0] && answer.data.results[0].value === true) {
    ok = true;
  }
  // the founding reports at once, before the first pass: the empty body's padGb (the keep's snipePending) is what the
  // brain's install hold reads while round 1's strike waits
  if (ok) {
    kit.log({ box: "decisions", line: kit.line("corp", "found", { name, selfFund }) });
    const body = {
      formatVersion: 1,
      name: "",
      divisions: [],
      padGb: snipePadGb(cfg, lobe.lobeMemory, null),
    };
    kit.report(body, { mode: "wait", why: "founded", spent: lobe.spent });
  }
  let message = `failed ${answer.why}`;
  if (ok) {
    message = `founded name=${name}`;
  }
  return kit.done(
    job.id,
    ok,
    message,
    { founded: ok, selfFund },
  );
}

/** @param {NS} ns */
export async function main(ns) {
  const kit = startLobe(ns, { name: "corp", reportMs: DEFAULTS.reportMs });
  let cfg = { ...DEFAULTS };
  const lobe = {
    key: "",
    spent: 0,
    requestCount: 0,
    lobeMemory: null,
    shop: null,
    shopAt: 0,
    starts: 0,
    passStarts: 0,
    cycles: 0,
    nextUpdateWait: null,
    last: "",
    lastErrorText: "",
    errorShownAt: 0,
    table: null,
    lastState: null,
    lastSnap: null,
  };
  try {
    lobe.table = JSON.parse(ns.read(TABLE_FILE));
  } catch {
    lobe.table = null;
  }
  for (;;) {
    await kit.tick(cfg.passMs);
    const order = kit.order;
    if (kit.stopping) {
      try {
        await zeroOnStop(
          ns,
          kit,
          lobe,
          cfg,
        );
      } catch (err) {
        kit.error("zeroBuys", err);
      }
      let byeWhy = "stop";
      if (kit.stopWhy) {
        byeWhy = kit.stopWhy;
      }
      kit.bye(byeWhy);
      return;
    }
    if (order) {
      cfg = { ...DEFAULTS, ...objectOrEmptyIfFalsy(order.configuration) };
      cfg.list_after_round = nodeListingRound(cfg, finiteOr(objectOrEmptyIfFalsy(order.want).valuationMult)); // the node's valuation mult
    }
    if (order && !lobe.lobeMemory) {
      if (order.keep && order.keep.lobeMemory && typeof order.keep.lobeMemory === "object") {
        lobe.lobeMemory = order.keep.lobeMemory;
      } else {
        lobe.lobeMemory = {};
      }
    }
    for (const job of kit.jobs) {
      try {
        if (job.commandName === "found") {
          await found(
            ns,
            kit,
            lobe,
            job,
            cfg,
          );
        } else {
          kit.done(job.id, false, "unknownCmd");
        }
      } catch (err) {
        kit.error(`job:${job.commandName}`, err);
        kit.done(job.id, false, "noApi");
      }
    }
    if (!order || order.mode === "wait") {
      continue;
    }
    // padGb rides every report, the empty one too: the brain holds the snipe drone's 71.6 GB pad by it
    const empty = {
      formatVersion: 1,
      name: "",
      divisions: [],
      padGb: snipePadGb(cfg, lobe.lobeMemory, lobe.lastSnap),
    };
    if (!lobe.table || !lobe.table.industries) {
      kit.report(empty, { mode: "noData", why: `missing ${TABLE_FILE}` });
      continue;
    }
    let hasCorp;
    try {
      hasCorp = ns.corporation.hasCorporation();
    } catch {
      kit.report(empty, { mode: "noApi", why: "noApi" }); // no BN3/SF3: expected
      continue;
    }
    if (!hasCorp) {
      let can = "unknown";
      try {
        can = String(ns.corporation.canCreateCorporation(false));
      } catch {
        /* reason unknown */
      }
      kit.report({ ...empty, canCreate: can }, { mode: "noCorp", why: `no corporation canCreate=${can}`, spent: lobe.spent });
      continue;
    }
    // books settle at START: one pass per START seen (bonus time runs them ten times faster)
    if (!lobe.nextUpdateWait) {
      lobe.nextUpdateWait = ns.corporation.nextUpdate().then((step) => {
        lobe.nextUpdateWait = null;
        if (step === "START") {
          lobe.starts += 1;
        }
      });
    }
    if (lobe.starts === lobe.passStarts) {
      kit.flushReport();
      continue;
    }
    lobe.cycles = lobe.starts - lobe.passStarts; // STARTs since the last pass: the corp's own clock (finance.js countCycles)
    lobe.passStarts = lobe.starts;
    try {
      const passResult = await runPass(
        ns,
        kit,
        lobe,
        order,
        cfg,
        lobe.table,
        Date.now(),
      );
      if (lobe.waitPadAt) {
        const waitedS = Math.round((Date.now() - lobe.waitPadAt) / 1e3);
        kit.log({ box: "decisions", line: kit.line("corp", "waitPad", { waitedS }) });
      }
      lobe.waitPadAt = 0;
      lobe.noRoomSince = 0;
      const state = objectOrEmptyIfFalsy(passResult.state); // the generic fields ride beside the state the corp planner reads them from
      let doingRound = null;
      let doingDivisions = null;
      if (passResult.state) {
        doingRound = valueOrIfMissing(passResult.state.round, null);
      }
      if (passResult.state && Array.isArray(passResult.state.divisions)) {
        doingDivisions = passResult.state.divisions.length;
      }
      kit.report(passResult.state, {
        mode: "run",
        why: passResult.why,
        spent: lobe.spent,
        value: valueOrIfMissing(state.valuation, null),
        supply: valueOrIfMissing(state.supply, null),
        answers: state.answers,
        doing: { round: doingRound, divisions: doingDivisions },
        keep: keepToSave(lobe),
      });
    } catch (err) {
      let errorValue = err;
      if (err && err.message) {
        errorValue = err.message;
      }
      const msg = String(errorValue);
      // no pad granted yet (a boot, or a pool too small after an install): wait for one, no error line
      // ...nor a granted pad still full a while after an install (home can hold the opener's workers for one pass after
      // each install): an error only past noRoomErrMs
      // a reader's noRoom throws before any action: keep the unused STARTs, so the pass runs again next tick, not next START
      const noRoom = /noRoom/.test(msg);
      const granted = Boolean(objectOrEmptyIfFalsy(order.want).childHost);
      if (noRoom) {
        lobe.passStarts -= lobe.cycles;
      }
      // one line when a granted pad's wait starts (did the last child still hold the RAM?), one when it ends
      if (noRoom && granted && !lobe.waitPadAt) {
        lobe.waitPadAt = Date.now();
        let matchParts = msg.match(/file=(\S+) hosts=(\S+)/);
        if (!matchParts) {
          matchParts = [];
        }
        let file = "";
        if (matchParts[1] !== undefined) {
          file = matchParts[1];
        }
        let hosts = "";
        if (matchParts[2] !== undefined) {
          hosts = matchParts[2];
        }
        const home = fieldOrEmptyIfFalsy(kit.world, "home"); // the brain's figures (WORLD): home's free GB for a drone, the dnet farm's GB
        let lastRunning = false;
        if (lobe.childPid) {
          lastRunning = ns.isRunning(lobe.childPid);
        }
        const fields = {
          file,
          hosts,
          lastRunning,
          homeFree: valueOrIfMissing(home.freeGb, "-"),
          farmGb: valueOrIfMissing(home.farmGb, "-"),
        };
        kit.log({ box: "decisions", line: kit.line("corp", "waitPad", fields) });
      }
      if (noRoom) {
        if (!lobe.noRoomSince) {
          lobe.noRoomSince = Date.now();
        }
      } else {
        lobe.noRoomSince = 0;
      }
      if (noRoom && (!granted || Date.now() - lobe.noRoomSince < NO_ROOM_ERR_MS)) {
        kit.report(empty, {
          mode: "wait",
          why: "waitPad",
          spent: lobe.spent,
          keep: keepToSave(lobe),
        });
        continue;
      }
      if (msg !== lobe.lastErrorText || Date.now() - lobe.errorShownAt > 60000) {
        kit.error("pass", err);
      }
      lobe.lastErrorText = msg;
      lobe.errorShownAt = Date.now();
      kit.report(empty, {
        mode: "error",
        why: msg.slice(0, 80),
        spent: lobe.spent,
        keep: keepToSave(lobe),
      });
    }
  }
}
