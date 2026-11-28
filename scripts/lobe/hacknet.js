// lobe/hacknet.js: the hacknet lobe. Nodes make money, hash servers make hashes, and no script
// runs on one (ramUsed cuts the rate).
// Order: budget (dollars for upgrades), want {servers, invite, mults, horizonS} (node facts, invite: the Netburners
// fleet only, and the brain's payback horizon), requests[]: hashes {for} (an upgrade to buy lots of, such as Bladeburner
// rank; maxLevel: no lot at or past it), lastCall (sell every hash: an install zeroes them). The lobe owns which upgrade to buy next (best payback per dollar inside budget),
// which request to serve (hoursSaved, then the order's rank) and the store (a full one is the game's to sell off).
// Reports value ($/s made now, hashes at the sell floor), supply {money: $ that arrived over windowS, null before; hashes: made now},
// answers, doing, state.wants (the upgrades it would buy; the brain prices them, the grant returns as budget), state.secondsUp.
// RAM ~7.2 GB: 11 hacknet calls at 0.5, getServerMoneyAvailable 0.1, base 1.6. Runs on home: a hash server
// runs no script, and the fleet dies at every install anyway.

import { startLobe, budgetState, answerRequests } from "/lobe/kit.js";
import { DEFAULTS } from "/lobe/hacknet-cfg.js";
import {
  growFleet,
  paysEnough,
  unitRate,
  unitCost,
  stepCost,
  lotCost,
  cacheStep,
  upgradeRows,
  inviteWants,
  HASH_COST_PER_LEVEL,
  DOLLARS_PER_HASH,
} from "/plan/hacknet.js";
import { finiteOrFallback as finiteOr, isFiniteNumber } from "/core/helpers.js";

const SELL = "Sell for Money";
const NO_MULTS = {
  prod: 1,
  buy: 1,
  level: 1,
  ram: 1,
  core: 1,
};
const IDLE = {
  formatVersion: 1,
  fleet: null,
  wants: [],
  secondsUp: 0,
};
const MIN_RETURN = 1.5; // a step is bought when the horizon holds its payback this many times over
const INCOME_WINDOW_S = 60; // nodes pay every game cycle and a sale lands each pass (passMs 10 s)

/** The fleet as the game holds it: [{i, level, ram, cores, cache, production, made (totalProduction: $ paid, or hashes)}]. */
function readFleet(hn) {
  const out = [];
  const count = hn.numNodes();
  for (let i = 0; i < count; i++) {
    const stats = hn.getNodeStats(i);
    let cache = stats.cache;
    if (cache === undefined) {
      cache = null;
    }
    out.push({
      nodeIndex: i,
      level: stats.level,
      ram: stats["ram"],
      cores: stats.cores,
      cache: cache,
      production: stats.production,
      made: stats.totalProduction,
    });
  }
  return out;
}

// every buy row of a grown fleet, unit by unit
function rowsOfGrowth(growth) {
  return growth.units.flatMap((unit) => upgradeRows(unit.from, unit.to, unit.nodeIndex));
}

/**
 * What the fleet would buy: the fleet grown as one on the brain's horizon (only the steps passing MIN_RETURN, the bundle
 * under maxCost), and a new unit with the fleet grown beside it, best payback per dollar first; a cache step in front when a
 * wanted lot cannot fit the capacity. maxCost: what is left of the budget when the lobe buys (a bundle is the best steps
 * first, so one cut to the budget is still the best buy; a bundle sized on the horizon alone would wait for a budget as large
 * as all of it and buy nothing meanwhile); none for the report's wants.
 * -> [{what: "upgrade" | "cache", target, cost, gain ($/s added), buys}]
 */
export function buildWants(fleet, want, blocked, maxCost = Infinity) {
  const servers = want.servers === true;
  let mults = NO_MULTS;
  if (want.mults) {
    mults = want.mults;
  }
  if (want.invite === true) {
    return inviteWants(fleet, servers, mults);
  }
  const horizonS = finiteOr(want.horizonS, 0);
  const minReturn = MIN_RETURN;
  const out = [];
  if (horizonS > 0 && mults.prod > 0) {
    // the fleet grown as one (plan/hacknet.js growFleet), and a new unit with the fleet grown beside it under the rest of the cap
    const growth = growFleet(
      servers,
      fleet,
      mults,
      horizonS,
      minReturn,
      maxCost,
    );
    if (growth.units.length) {
      out.push({
        what: "upgrade",
        target: "up:fleet",
        cost: growth.cost,
        gain: growth.gain,
        buys: rowsOfGrowth(growth),
      });
    }
    const price = unitCost(servers, fleet.length, mults.buy);
    const bareUnit = {
      nodeIndex: "new",
      level: 1,
      ram: 1,
      cores: 1,
    };
    if (isFiniteNumber(price) && price <= maxCost) {
      const growthWithNew = growFleet(
        servers,
        [...fleet, bareUnit],
        mults,
        horizonS,
        minReturn,
        maxCost - price,
      );
      const cost = price + growthWithNew.cost;
      const gain = growthWithNew.gain + unitRate(servers, bareUnit, mults);
      if (gain > 0 && paysEnough(cost / gain, horizonS, minReturn)) {
        out.push({
          what: "upgrade",
          target: `new:${fleet.length}`,
          cost: cost,
          gain: gain,
          buys: [{ operationName: "node" }, ...rowsOfGrowth(growthWithNew)],
        });
      }
    }
    out.sort((first, second) => first.cost / first.gain - second.cost / second.gain);
  }
  let step = null;
  if (blocked && servers) {
    step = cacheStep(fleet);
  }
  if (step) {
    out.unshift({
      what: "cache",
      target: `cache:${step.nodeIndex}`,
      cost: step.cost,
      gain: 0,
      buys: [{ operationName: "cache", nodeIndex: step.nodeIndex, buyCount: 1 }],
    });
  }
  return out;
}

// the game call for one upgrade row; true when it bought
function upgradeOne(hn, op, index, count) {
  if (op === "level") {
    return hn.upgradeLevel(index, count);
  }
  if (op === "ram") {
    return hn.upgradeRam(index, count);
  }
  if (op === "core") {
    return hn.upgradeCore(index, count);
  }
  return hn.upgradeCache(index, count);
}

/** Press one want's rows in order; the first refusal stops it (the rows after were priced on it landing). */
function press(hn, wantItem, fleet, servers, mults) {
  const units = new Map(fleet.map((unit) => [unit.nodeIndex, { ...unit }]));
  let lastBought = -1;
  let spent = 0;
  let done = 0;
  for (const row of wantItem.buys) {
    if (row.operationName === "node") {
      const cost = unitCost(servers, units.size, mults.buy);
      lastBought = hn.purchaseNode();
      if (!(lastBought >= 0)) {
        break;
      }
      units.set(lastBought, {
        nodeIndex: lastBought,
        level: 1,
        ram: 1,
        cores: 1,
        cache: 1,
      });
      spent += cost;
      done += 1;
      continue;
    }
    let index = row.nodeIndex;
    if (row.nodeIndex === "new") {
      index = lastBought;
    }
    const unit = units.get(index);
    if (!unit) {
      break;
    }
    let key = row.operationName;
    if (row.operationName === "core") {
      key = "cores";
    }
    let fromValue = 1;
    if (unit[key]) {
      fromValue = unit[key];
    }
    let opMult = mults[row.operationName];
    if (opMult === undefined || opMult === null) {
      opMult = 1;
    }
    const cost = stepCost(
      servers,
      row.operationName,
      fromValue,
      row.buyCount,
      opMult,
    );
    const bought = upgradeOne(
      hn,
      row.operationName,
      index,
      row.buyCount,
    );
    if (bought !== true) {
      break;
    }
    let oldValue = 1;
    if (unit[key]) {
      oldValue = unit[key];
    }
    if (row.operationName === "ram") {
      unit[key] = oldValue * 2 ** row.buyCount;
    } else {
      unit[key] = oldValue + row.buyCount;
    }
    spent += cost;
    done += 1;
  }
  return { spent: spent, done: done, all: done === wantItem.buys.length };
}

/** Buy wants inside the budget, in their order; spent never passes it. -> true when the fleet moved. */
function buyWants(ns, kit, runState, wants, fleet, want, money) {
  // brain down: no new spend
  if (kit.safe || !(money.left > 0)) {
    return false;
  }
  const servers = want.servers === true;
  let mults = NO_MULTS;
  if (want.mults) {
    mults = want.mults;
  }
  let moved = false;
  for (const wantItem of wants) {
    if (!(wantItem.cost > 0) || runState.spent + wantItem.cost > money.budget) {
      continue;
    }
    const result = press(
      ns.hacknet,
      wantItem,
      fleet,
      servers,
      mults,
    );
    runState.spent += result.spent;
    if (result.done) {
      moved = true;
      runState.bought += 1;
      runState.last = `bought ${wantItem.target} for ${Math.round(result.spent)}`;
      const fields = {
        cost: Math.round(result.spent),
        gainPerS: Math.round(wantItem.gain),
        left: Math.round(money.budget - runState.spent),
      };
      kit.log({ box: "decisions", line: kit.line("hacknet", `buy ${wantItem.target}`, fields) });
    }
    break; // one want a pass: each was priced on this fleet, so the next pass builds them again from the fleet this one left
  }
  return moved;
}

/** Requests by hours per hash, ties by the order's rank (the ladder order): a hash rung's hoursSaved is one lot's (at its level). */
function rankRequests(order, levelOf) {
  let requests = [];
  if (Array.isArray(order.requests)) {
    requests = order.requests;
  }
  const validRequests = requests.filter((request) => request && typeof request.kind === "string");
  const scored = validRequests.map((request, i) => {
    let perLot = 1;
    if (request.kind === "hashes" && request.for in HASH_COST_PER_LEVEL && request.for !== SELL) {
      perLot = lotCost(request.for, levelOf(request.for), 1);
    }
    return { spendRequest: request, listPlace: i, rate: finiteOr(request.hoursSaved, 0) / Math.max(1, perLot) };
  });
  scored.sort((first, second) => {
    const byRate = second.rate - first.rate;
    if (byRate) {
      return byRate;
    }
    return first.listPlace - second.listPlace;
  });
  return scored.map((item) => item.spendRequest);
}

/**
 * Serve the requests with the hashes on hand. lastCall sells every hash and nothing else runs. Else each request in
 * rank: a lot run cut to the hashes (halving); the first that cannot pay stops the queue (nothing below jumps it,
 * the hashes accrue for it); a lot over the capacity is `blocked` (a cache want) and skipped, and so is a request at its
 * maxLevel (no lot at or past that level). Without a last call the
 * store fills and the game sells what overflows the cap.
 * -> {have, capacity, levels, spends: [{id, upgrade, n, cost}], blocked, top}
 */
function spendHashes(hn, order, cfg) {
  let have = hn.numHashes();
  const start = have;
  const capacity = hn.hashCapacity();
  const levels = {}; // every upgrade's level: the brain's priors read the class mults off the report
  for (const upgrade of Object.keys(HASH_COST_PER_LEVEL)) {
    if (upgrade !== SELL) {
      levels[upgrade] = hn.getHashUpgradeLevel(upgrade);
    }
  }
  function levelOf(upgrade) {
    if (levels[upgrade]) {
      return levels[upgrade];
    }
    return 0;
  }
  const spends = [];
  let blocked = null;
  let top = null; // the request the hashes go to (bought this pass or saved for)
  const requests = rankRequests(order, levelOf);
  const lastCall = requests.find((request) => request.kind === "lastCall");
  // an install zeroes the store (HashManager.ts:80-88 prestige): all of it in one call, no lot cap, no keep. A sale's price
  // is flat (HashUpgrade.ts:72-75); at maxLots a pass, a BN9 store of millions dies at the press
  if (lastCall) {
    top = lastCall;
    const lots = Math.floor(have / 4);
    if (lots >= 1 && hn.spendHashes(SELL, "", lots) === true) {
      have -= 4 * lots;
      spends.push({
        id: lastCall.id,
        upgrade: SELL,
        lotCount: lots,
        cost: 4 * lots,
      });
    }
  } else {
    for (const request of requests) {
      if (request.kind !== "hashes" || !(request.for in HASH_COST_PER_LEVEL) || request.for === SELL) {
        continue;
      }
      const level = levelOf(request.for);
      let lotsLeft = cfg.maxLots;
      if (isFiniteNumber(request.maxLevel)) {
        lotsLeft = Math.min(lotsLeft, request.maxLevel - level);
      }
      if (lotsLeft < 1) {
        continue;
      }
      if (lotCost(request.for, level, 1) > capacity) {
        if (!blocked) {
          blocked = request.for;
        }
        continue;
      }
      let lots = lotsLeft;
      if (!top) {
        top = request;
      }
      while (lots > 0 && lotCost(request.for, level, lots) > have) {
        lots = Math.floor(lots / 2);
      }
      if (lots < 1 || hn.spendHashes(request.for, "", lots) !== true) {
        break;
      }
      const cost = lotCost(request.for, level, lots);
      have -= cost;
      levels[request.for] = level + lots;
      spends.push({
        id: request.id,
        upgrade: request.for,
        lotCount: lots,
        cost: cost,
      });
    }
  }
  return {
    start: start,
    have: have,
    capacity: capacity,
    levels: levels,
    spends: spends,
    blocked: blocked,
    top: top,
  };
}

/** Money that arrived over the last INCOME_WINDOW_S of this lobe life's marks -> {perS, windowS}, null until it exists. A node's made
 *  is dollars paid; a server's hashes are money only sold, by us or the game past the capacity (made - spent - the store's change). */
function moneyWindow(marks, mark, servers) {
  marks.push(mark);
  while (marks.length > 1 && marks[1].at <= mark.at - INCOME_WINDOW_S * 1000) {
    marks.shift();
  }
  const oldest = marks[0];
  const seconds = (mark.at - oldest.at) / 1000;
  const made = mark.made - oldest.made;
  if (seconds < INCOME_WINDOW_S) {
    return { perS: null, windowS: null };
  }
  let money = made;
  if (servers) {
    money = (mark.sold - oldest.sold + made - (mark.used - oldest.used) - (mark.have - oldest.have)) * DOLLARS_PER_HASH;
  }
  return { perS: money / seconds, windowS: Math.round(seconds) };
}

/** Each request's answer: served (bought or saved for, hours to its next lot), blocked, or behind the one served. */
function answersOf(order, hashResult, hps) {
  const bought = new Map(hashResult.spends.map((spend) => [spend.id, spend]));
  function behindAnswer() {
    let why = "idle";
    if (hashResult.top) {
      why = `behind ${hashResult.top.id}`;
    }
    return { granted: false, why: why, hours: null };
  }
  function hoursToLot(request) {
    let level = 0;
    if (hashResult.levels[request.for]) {
      level = hashResult.levels[request.for];
    }
    const need = lotCost(request.for, level, 1) - hashResult.have;
    if (need <= 0) {
      return 0;
    }
    if (hps > 0) {
      return need / hps / 3600;
    }
    return null;
  }
  return answerRequests(order, {
    hashes: (request) => {
      const spend = bought.get(request.id);
      if (spend) {
        return {
          granted: true,
          amount: spend.lotCount,
          why: `${spend.lotCount} lots of ${request.for}`,
          hours: 0,
        };
      }
      if (hashResult.blocked === request.for) {
        return { granted: false, why: "lot over capacity: cache wanted", hours: null };
      }
      if (hashResult.top && hashResult.top.id === request.id) {
        return {
          granted: true,
          amount: 0,
          why: "saving for it",
          hours: hoursToLot(request),
        };
      }
      return behindAnswer();
    },
    lastCall: (request) => {
      let spend = bought.get(request.id);
      if (!spend) {
        spend = { lotCount: 0 };
      }
      // a refused sale leaves the store
      let why = "selling";
      if (hashResult.have < 4) {
        why = "every hash sold";
      }
      return {
        granted: true,
        amount: spend.lotCount * 1e6,
        why: why,
        hours: 0,
      };
    },
  });
}

/** One pass with an order. -> {state, why, answers, supply, value, doing}. */
export function runPass(ns, kit, runState, order, cfg, now) {
  let want = {};
  if (order.want && typeof order.want === "object") {
    want = order.want;
  }
  const money = budgetState(runState, order, kit.orderBoot);
  if (!runState.startedAt) {
    runState.startedAt = now;
  }
  const hn = ns.hacknet;
  const servers = want.servers === true;
  let mults = NO_MULTS;
  if (want.mults) {
    mults = want.mults;
  }
  let fleet = readFleet(hn);
  // hashes first: a blocked lot puts a cache want in front of the buys
  let hashResult;
  if (servers) {
    hashResult = spendHashes(hn, order, cfg);
  } else {
    hashResult = {
      start: null,
      have: null,
      capacity: null,
      levels: {},
      spends: [],
      blocked: null,
      top: null,
    };
  }
  // the mark: the fleet's totals and the store as read before this pass's spends, our spends counted up to them
  let usedSoFar = 0;
  if (runState.used) {
    usedSoFar = runState.used;
  }
  let soldSoFar = 0;
  if (runState.sold) {
    soldSoFar = runState.sold;
  }
  const mark = {
    at: now,
    made: fleet.reduce((total, unit) => total + unit.made, 0),
    have: hashResult.start,
    used: usedSoFar,
    sold: soldSoFar,
  };
  for (const spend of hashResult.spends) {
    let used = 0;
    if (runState.used) {
      used = runState.used;
    }
    runState.used = used + spend.cost;
    if (spend.upgrade === SELL) {
      let sold = 0;
      if (runState.sold) {
        sold = runState.sold;
      }
      runState.sold = sold + spend.cost;
    }
  }
  if (!runState.marks) {
    runState.marks = [];
  }
  const income = moneyWindow(runState.marks, mark, servers);
  let wants = buildWants(fleet, want, hashResult.blocked);
  money.cash = ns.getServerMoneyAvailable("home");
  // the buy is planned on what is left of the budget; the report's wants on the horizon alone
  const buyList = buildWants(
    fleet,
    want,
    hashResult.blocked,
    money.left,
  );
  if (buyWants(
    ns,
    kit,
    runState,
    buyList,
    fleet,
    want,
    money,
  )) {
    fleet = readFleet(hn);
    wants = buildWants(fleet, want, hashResult.blocked);
  }
  // $/s at the sell floor off the game's own production (NodeStats.production is the hash rate with ramUsed applied: a hash
  // server whose RAM is lent to the exp farm makes next to nothing), the formula only where the game gives none
  let value = 0;
  for (const unit of fleet) {
    let unitValue;
    if (isFiniteNumber(unit.production)) {
      if (servers) {
        unitValue = unit.production * DOLLARS_PER_HASH;
      } else {
        unitValue = unit.production;
      }
    } else {
      unitValue = unitRate(servers, unit, mults);
    }
    value = value + unitValue;
  }
  let hps = 0;
  if (servers) {
    hps = value / DOLLARS_PER_HASH;
  }
  for (const spend of hashResult.spends) {
    const fields = { lotCount: spend.lotCount, cost: spend.cost, for: spend.id };
    if (spend.upgrade === "Exchange for Bladeburner Rank") {
      fields.rank = 100 * spend.lotCount;
      fields.hashesPerSecond = Math.round(hps);
      fields.fleet = fleet.length;
    }
    kit.log({ box: "decisions", line: kit.line("hacknet", `spend ${spend.upgrade}`, fields) });
  }
  let topId = null;
  if (hashResult.top) {
    topId = hashResult.top.id;
  }
  const state = {
    formatVersion: 1,
    servers: servers,
    fleet: fleet,
    hashes: hashResult.have,
    capacity: hashResult.capacity,
    levels: hashResult.levels,
    valuePerS: value,
    hashesPerSecond: hps,
    blocked: hashResult.blocked,
    top: topId,
    spends: hashResult.spends.map((spend) => ({
      id: spend.id,
      upgrade: spend.upgrade,
      lotCount: spend.lotCount,
      cost: spend.cost,
    })),
    budget: money.budget,
    bought: runState.bought,
    last: runState.last,
    wants: wants.map(({ buys: _buys, ...otherFields }) => otherFields), // the brain prices them in hours; the grant returns as budget
    secondsUp: Math.round((now - runState.startedAt) / 1000),
  };
  let moneyPerH = null;
  if (income.perS !== null) {
    moneyPerH = income.perS * 3600;
  }
  const supply = { money: { perH: moneyPerH, windowS: income.windowS }, hashes: { perH: hps * 3600 } };
  let why = runState.last;
  if (!why) {
    let topText = "";
    if (hashResult.top) {
      topText = ` top=${hashResult.top.id}`;
    }
    why = `fleet=${fleet.length} wants=${wants.length}${topText}`;
  }
  let buying = null;
  if (wants[0]) {
    buying = wants[0].target;
  }
  return {
    state: state,
    why: why,
    answers: answersOf(order, hashResult, hps),
    supply: supply,
    value: value,
    doing: { buying: buying, spending: topId },
  };
}

/** @param {NS} ns */
export async function main(ns) {
  const kit = startLobe(ns, { name: "hacknet", reportMs: DEFAULTS.reportMs });
  let cfg = { ...DEFAULTS };
  const runState = {
    key: "",
    spent: 0,
    startedAt: 0,
    bought: 0,
    last: "",
    lastErrorText: "",
    errorShownAt: 0,
  };
  for (;;) {
    await kit.tick(cfg.passMs);
    const order = kit.order;
    if (kit.stopping || (order && order.mode === "stop")) {
      let stopReason = "stop";
      if (kit.stopWhy) {
        stopReason = kit.stopWhy;
      }
      kit.bye(stopReason);
      return;
    }
    if (order) {
      let orderCfg = {};
      if (order.configuration) {
        orderCfg = order.configuration;
      }
      cfg = { ...DEFAULTS, ...orderCfg };
    }
    for (const job of kit.jobs) {
      kit.done(job.id, false, "unknownCmd");
    }
    if (!order || order.mode === "wait") {
      continue;
    }
    try {
      const result = runPass(
        ns,
        kit,
        runState,
        order,
        cfg,
        Date.now(),
      );
      kit.report(result.state, {
        mode: "run",
        why: result.why,
        spent: runState.spent,
        value: result.value,
        supply: result.supply,
        answers: result.answers,
        doing: result.doing,
        keep: { key: runState.key, spent: runState.spent },
      });
    } catch (err) {
      let errorValue = err;
      if (err && err.message) {
        errorValue = err.message;
      }
      const message = String(errorValue);
      // one a minute per message
      if (message !== runState.lastErrorText || Date.now() - runState.errorShownAt > 60000) {
        kit.error("pass", err);
      }
      runState.lastErrorText = message;
      runState.errorShownAt = Date.now();
      kit.report(IDLE, { mode: "error", why: "throw", spent: runState.spent });
    }
  }
}
