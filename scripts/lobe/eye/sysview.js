// lobe/eye/sysview.js: the brain's plan-side system block (EYE_VIEW view.systems)
// plus each lobe's live report (its REPORT_<lobe> port) -> the block the system cards read
// (lobe/eye/systems.js). Pure, 0 GB.
// A lobe's headline figures come from the lobe's own port, one peek a second; the brain's side carries only what it
// decided. Field names match what the cards read; missing = null, never 0. A card draws when the brain planned the
// system or its lobe speaks.
// Gotchas: system names are read with brackets (ns.stock, ns.go... bill on a dot); `reports` is
// the Eye's map lobe -> {at, mode, why, state, supply, answers, value} (null: no port data).

import { isNumber, textOrDash } from "/lobe/eye/rows.js";

/** A number rounded to a whole, or null when it is not a number. */
function whole(value) {
  if (isNumber(value)) {
    return Math.round(value);
  }
  return null;
}

/** A number rounded to two decimals, or null when it is not a number. */
function twoPlaces(value) {
  if (isNumber(value)) {
    return Math.round(value * 100) / 100;
  }
  return null;
}

/** True for any object (arrays too), false for null and every other value. */
function isObject(value) {
  if (!value) {
    return false;
  }
  return typeof value === "object";
}

/** The value, or null when it is null or undefined. */
function nullIfMissing(value) {
  if (value === null || value === undefined) {
    return null;
  }
  return value;
}

/** The value, or null when it is empty (0, "", false, NaN, null, undefined). */
function nullIfEmpty(value) {
  if (value) {
    return value;
  }
  return null;
}

// Readers for one field of a lobe's state; a missing state (null) reads null.

/** The field, or null when the state or the field is missing. */
function fieldOf(state, key) {
  if (!state) {
    return null;
  }
  return nullIfMissing(state[key]);
}

/** The field when it is not empty, else null. */
function filledOf(state, key) {
  if (!state) {
    return null;
  }
  return nullIfEmpty(state[key]);
}

/** The field rounded to a whole. */
function wholeOf(state, key) {
  if (!state) {
    return null;
  }
  return whole(state[key]);
}

/** The field rounded to two decimals. */
function twoPlacesOf(state, key) {
  if (!state) {
    return null;
  }
  return twoPlaces(state[key]);
}

/** The field as true or false. */
function flagOf(state, key) {
  if (!state) {
    return null;
  }
  return Boolean(state[key]);
}

/** The field when it is a number, else null. */
function numberOf(state, key) {
  if (!state) {
    return null;
  }
  if (isNumber(state[key])) {
    return state[key];
  }
  return null;
}

/** The field's length when it is an array, else null. */
function countOf(state, key) {
  if (!state) {
    return null;
  }
  if (Array.isArray(state[key])) {
    return state[key].length;
  }
  return null;
}

/** A lobe's report as {mode, why, age}, or null with no report. */
function lobeInfo(report, now) {
  if (!report) {
    return null;
  }
  let age = null;
  if (isNumber(report.at)) {
    age = Math.max(0, whole(now - report.at));
  }
  return {
    mode: nullIfMissing(report.mode),
    why: nullIfMissing(report.why),
    age,
  };
}

/** A lobe's own state from its report, when it is an object; else null. */
function stateOfReport(report) {
  if (report && report.state && typeof report.state === "object") {
    return report.state;
  }
  return null;
}

/** The bonus column of a Go opponent row, 0 when it is empty. */
function bonusOrZero(row) {
  if (row[1]) {
    return row[1];
  }
  return 0;
}

/** The Go block: the brain's side, the lobe, the game counts and the opponents by bonus. */
function goBlock(planBlock, report, now) {
  const goState = stateOfReport(report);
  let stats = {};
  if (goState && isObject(goState.stats)) {
    stats = goState.stats;
  }
  const played = Object.entries(stats).filter(([, record]) => record && (record.wins > 0 || record.losses > 0));
  const bonusRows = played.map(([opponent, record]) => [
    opponent,
    nullIfMissing(record.bonusPercent),
    nullIfMissing(record.wins),
    nullIfMissing(record.losses),
    nullIfMissing(record.winStreak),
  ]);
  bonusRows.sort((first, second) => bonusOrZero(second) - bonusOrZero(first));
  const bonus = bonusRows.slice(0, 7);
  let game = null;
  if (goState && goState.game) {
    game = `${textOrDash(goState.game.opponent)} ${textOrDash(goState.game.size)}x${textOrDash(goState.game.size)}`;
  }
  return {
    ...planBlock,
    lobe: lobeInfo(report, now),
    games: fieldOf(goState, "games"),
    wins: fieldOf(goState, "wins"),
    last: filledOf(goState, "last"),
    game,
    bonus,
  };
}

/** The stock block: the brain's side, the lobe, the book and what it realized. */
function stockBlock(planBlock, report, now) {
  const stockState = stateOfReport(report);
  let realized = null;
  if (stockState && stockState.realized) {
    realized = stockState.realized;
  }
  // the POSITIONS tab
  let rows = null;
  if (stockState) {
    rows = positionRows(stockState);
  }
  return {
    ...planBlock,
    lobe: lobeInfo(report, now),
    held: countOf(stockState, "positions"),
    value: wholeOf(stockState, "book"),
    realized: wholeOf(realized, "total"),
    realizedFilter: wholeOf(realized, "filter"),
    realizedNatural: wholeOf(realized, "natural"),
    netReset: wholeOf(realized, "net"),
    liquidated: flagOf(stockState, "liquidated"),
    pageReads: filledOf(stockState, "pageReads"),
    rows,
  };
}

/** The dark net's cache totals: opened, money, gift kinds and the first prizes. */
function cachesOf(found) {
  let gifts = found.gifts;
  if (!gifts) {
    gifts = {};
  }
  let prizes = found.prizes;
  if (!prizes) {
    prizes = [];
  }
  return {
    opened: nullIfMissing(found.opened),
    money: whole(found.money),
    gifts: Object.keys(gifts).length,
    prizes: prizes.slice(0, 4),
  };
}

/** The dig's progress: the row, the lab, its rate and ETA. */
function digOf(digState) {
  let lab = null;
  if (typeof digState.labyrinthHost === "string") {
    lab = digState.labyrinthHost;
  }
  return {
    row: whole(digState.row),
    labyrinthHost: lab,
    labRow: whole(digState.labRow),
    need: whole(digState.need),
    rowsPerMin: twoPlaces(digState.rowsPerMin),
    etaMin: whole(digState.etaMin),
  };
}

/** The blocked GB the scouts stand on, with the three worst hosts. */
function blockedOf(blockedState) {
  let topHosts = [];
  if (Array.isArray(blockedState.top)) {
    topHosts = blockedState.top;
  }
  const top = topHosts.slice(0, 3).map((entry) => `${entry.host} ${whole(entry.ramGigabytes)}/${whole(entry.maxGb)} GB d${whole(entry.difficulty)}`);
  return {
    hosts: whole(blockedState.hosts),
    ramGigabytes: whole(blockedState.ramGigabytes),
    top,
  };
}

/** The dark net block: the brain's side, the lobe, and what the lobe measured. */
function dnetBlock(planBlock, report, now) {
  const dnetState = stateOfReport(report);
  let held = null;
  if (dnetState && dnetState.book) {
    held = whole(dnetState.book.held);
  }
  let caches = null;
  if (dnetState && dnetState.caches) {
    caches = cachesOf(dnetState.caches);
  }
  // the measured side (lobe/dnet.js stateOf): the dig's rate and ETA, this window's cache rates, holds by reason,
  // blocked GB the scouts stand on, and what this node's installs cost the net
  let dig = null;
  if (dnetState && isObject(dnetState.dig)) {
    dig = digOf(dnetState.dig);
  }
  let rates = null;
  if (dnetState && isObject(dnetState.rates)) {
    const rateState = dnetState.rates;
    rates = {
      cachesPerH: whole(rateState.cachesPerH),
      moneyPerH: whole(rateState.moneyPerH),
      freedGbPerMin: twoPlaces(rateState.freedGbPerMin),
    };
  }
  let holds = null;
  if (dnetState && Array.isArray(dnetState.holds)) {
    const pairs = dnetState.holds.filter((hold) => Array.isArray(hold) && hold.length === 2);
    holds = pairs.slice(0, 3).map((hold) => [String(hold[0]), whole(hold[1])]);
  }
  let blocked = null;
  if (dnetState && isObject(dnetState.blocked)) {
    blocked = blockedOf(dnetState.blocked);
  }
  let digs = null;
  if (dnetState && isObject(dnetState.node)) {
    digs = { digCount: whole(dnetState.node.digs), rowsLost: whole(dnetState.node.rowsLost) };
  }
  let farm = null;
  if (dnetState && isObject(dnetState.farm)) {
    const farmState = dnetState.farm;
    farm = {
      expPerS: whole(farmState.expPerS),
      ramGigabytes: whole(farmState.ramGigabytes),
      procs: whole(farmState.procs),
    };
  }
  let charisma = null;
  if (dnetState && dnetState.goal && dnetState.goal.step === "charisma") {
    charisma = { have: whole(dnetState.goal.have), need: whole(dnetState.goal.need) };
  } else if (dnetState && isNumber(dnetState.mazeCharisma)) {
    charisma = { have: null, need: whole(dnetState.mazeCharisma) };
  }
  return {
    ...planBlock,
    lobe: lobeInfo(report, now),
    // the lobe's own aim (lobe/dnet.js stateOf goal: the maze step)
    goal: fieldOf(dnetState, "goal"),
    opened: fieldOf(dnetState, "opened"),
    deepest: fieldOf(dnetState, "deepest"),
    agents: fieldOf(dnetState, "agents"),
    held,
    caches,
    dig,
    rates,
    holds,
    blocked,
    digs,
    farm,
    charisma,
  };
}

/** The hacknet block: the brain's side, the lobe, the hash figures, the FLEET and UPGRADES pages. */
function hacknetBlock(planBlock, report, now) {
  const hacknetState = stateOfReport(report);
  let wants = null;
  if (hacknetState && Array.isArray(hacknetState.wants)) {
    wants = hacknetState.wants.slice(0, 4).map((want) => [want.what, want.target, whole(want.cost), twoPlaces(want.gain)]);
  }
  // the FLEET page: [i, level, ram, cores, cache, production]; the UPGRADES page: the hash upgrades bought, [name, level]
  let fleet = null;
  if (hacknetState && Array.isArray(hacknetState.fleet)) {
    fleet = hacknetState.fleet.slice(0, 30).map((unit) => [
      unit.nodeIndex,
      unit.level,
      unit["ram"],
      unit.cores,
      nullIfMissing(unit.cache),
      twoPlaces(unit.production),
    ]);
  }
  let levels = null;
  if (hacknetState && hacknetState.levels) {
    const bought = Object.entries(hacknetState.levels).filter(([, level]) => isNumber(level) && level > 0);
    levels = bought.map(([name, level]) => [name, level]);
  }
  return {
    ...planBlock,
    lobe: lobeInfo(report, now),
    servers: flagOf(hacknetState, "servers"),
    valuePerS: twoPlacesOf(hacknetState, "valuePerS"),
    hashesPerSecond: twoPlacesOf(hacknetState, "hashesPerSecond"),
    hashes: wholeOf(hacknetState, "hashes"),
    capacity: wholeOf(hacknetState, "capacity"),
    top: filledOf(hacknetState, "top"),
    blocked: filledOf(hacknetState, "blocked"),
    budget: wholeOf(hacknetState, "budget"),
    last: filledOf(hacknetState, "last"),
    wants,
    fleet,
    levels,
  };
}

/** The gang block: the brain's side, the lobe, the gang figures and the CREW page. */
function gangBlock(planBlock, report, now) {
  const gangState = stateOfReport(report);
  let crew = null;
  if (gangState && Array.isArray(gangState.members)) {
    crew = gangState.members;
  }
  let members = null;
  // the CREW page: [name, task, str, def, dex, agi, asc mult, next ascension gain]
  let crewRows = null;
  if (crew) {
    members = crew.length;
    crewRows = crew.slice(0, 12).map((member) => [
      member.name,
      member.task,
      whole(member.str),
      whole(member.def),
      whole(member.dex),
      whole(member.agi),
      twoPlaces(member.ascensionMean),
      twoPlaces(member.ascendGain),
      whole(member.ascensionCount),
    ]);
  }
  return {
    ...planBlock,
    lobe: lobeInfo(report, now),
    faction: filledOf(gangState, "faction"),
    members,
    respect: wholeOf(gangState, "respect"),
    territory: numberOf(gangState, "territory"),
    moneyPerS: wholeOf(gangState, "moneyPerS"),
    mode: filledOf(gangState, "mode"),
    modeWhy: filledOf(gangState, "modeWhy"),
    respectPerS: twoPlacesOf(gangState, "respectPerS"),
    ascended: wholeOf(gangState, "ascended"),
    crew: crewRows,
  };
}

/** A sleeve's seven skills, rounded, in the BODIES page order. */
function skillsOf(sleeve) {
  const names = ["hacking", "strength", "defense", "dexterity", "agility", "charisma", "intelligence"];
  return names.map((skill) => {
    let value = sleeve.skills;
    if (sleeve.skills) {
      value = sleeve.skills[skill];
    }
    return whole(value);
  });
}

/** One BODIES row: [i, task, shock, sync, hack, str, def, dex, agi, cha, int, city, why]. */
function bodyRow(sleeveState, sleeve) {
  return [
    sleeve.bodyIndex,
    nullIfEmpty(sleeve.task),
    whole(sleeve.shock),
    whole(sleeve.sync),
    ...skillsOf(sleeve),
    nullIfEmpty(sleeve.city),
    planWhy(sleeveState, sleeve.bodyIndex),
  ];
}

/** The sleeve block: the brain's side, the lobe, the count and the BODIES page. */
function sleeveBlock(planBlock, report, now) {
  const sleeveState = stateOfReport(report);
  let refused = null;
  if (sleeveState && Array.isArray(sleeveState.refused)) {
    refused = sleeveState.refused.map((entry) => [entry.bodyIndex, entry.why]);
  }
  // the BODIES page (why: the lobe's plan for the body)
  let bodies = null;
  if (sleeveState && Array.isArray(sleeveState.sleeves)) {
    const present = sleeveState.sleeves.filter(Boolean);
    bodies = present.slice(0, 8).map((sleeve) => bodyRow(sleeveState, sleeve));
  }
  return {
    ...planBlock,
    lobe: lobeInfo(report, now),
    count: fieldOf(sleeveState, "count"),
    applied: countOf(sleeveState, "applied"),
    refused,
    bodies,
  };
}

/** The corporation block: the brain's side, the lobe, the corp figures and the INDUSTRY tab. */
function corpBlock(planBlock, report, now) {
  const corpState = stateOfReport(report);
  let answers = [];
  if (corpState && Array.isArray(corpState.answers)) {
    answers = corpState.answers.slice(0, 4);
  }
  let bribeOpen = null;
  if (corpState) {
    bribeOpen = corpState.bribeOpen === true;
  }
  let taken = [];
  if (corpState && Array.isArray(corpState.taken)) {
    taken = corpState.taken;
  }
  // the INDUSTRY tab, as the lobe summed it
  let divisions = null;
  if (corpState && Array.isArray(corpState.divisions)) {
    divisions = corpState.divisions;
  }
  return {
    ...planBlock,
    lobe: lobeInfo(report, now),
    name: filledOf(corpState, "name"),
    funds: wholeOf(corpState, "funds"),
    profitPerS: wholeOf(corpState, "profitCyclePerS"),
    valuation: wholeOf(corpState, "valuation"),
    supply: filledOf(corpState, "supply"),
    answers,
    round: fieldOf(corpState, "round"),
    public: flagOf(corpState, "public"),
    bribeOpen,
    offer: wholeOf(corpState, "offer"),
    taken,
    // our cut after tribute (lobe/corp.js)
    dividendPerS: wholeOf(corpState, "otherIncomePerS"),
    dividendRate: numberOf(corpState, "dividendRate"),
    divisions,
  };
}

/** The Bladeburner block: the brain's side, the lobe, rank, black ops and the SKILLS tab. */
function bladeBlock(planBlock, report, now) {
  const bladeState = stateOfReport(report);
  let action = null;
  if (bladeState && bladeState.action) {
    action = nullIfEmpty(bladeState.action.name);
  }
  let rankPerS = null;
  if (bladeState && isNumber(bladeState.rankPerS)) {
    rankPerS = Math.round(bladeState.rankPerS * 1e4) / 1e4;
  }
  let blackOps = null;
  if (bladeState && bladeState.blackOps) {
    const ops = bladeState.blackOps;
    blackOps = {
      done: nullIfMissing(ops.done),
      next: nullIfEmpty(ops.next),
      nextRank: nullIfMissing(ops.nextRank),
      chance: numberOf(ops, "chance"),
    };
  }
  // the SKILLS tab (lobe/blade/skills.js skillRows)
  let skills = null;
  if (bladeState && Array.isArray(bladeState.skills)) {
    skills = bladeState.skills;
  }
  return {
    ...planBlock,
    lobe: lobeInfo(report, now),
    joined: flagOf(bladeState, "joined"),
    rank: wholeOf(bladeState, "rank"),
    city: filledOf(bladeState, "city"),
    action,
    rankPerS,
    blackOps,
    skillPoints: wholeOf(bladeState, "skillPoints"),
    skills,
  };
}

/** The merged block: {go, stock, dnet, gang, sleeve, corp, blade, hacknet}; `plan` is the brain's side, or null. */
export function mergeSystems(plan, reports, now = Date.now()) {
  let brainPlan = {};
  if (plan && typeof plan === "object") {
    brainPlan = plan;
  }
  let lobeReports = {};
  if (reports && typeof reports === "object") {
    lobeReports = reports;
  }
  // the brain's block for a system, when it is an object
  function planOf(name) {
    if (brainPlan[name] && typeof brainPlan[name] === "object") {
      return brainPlan[name];
    }
    return null;
  }
  // the brain's block for a system, or an empty object
  function planOrEmpty(name) {
    const block = planOf(name);
    if (block) {
      return block;
    }
    return {};
  }
  const systems = {
    formatVersion: 1,
    go: goBlock(planOrEmpty("go"), lobeReports["go"], now),
    stock: stockBlock(planOrEmpty("stock"), lobeReports["stock"], now),
    dnet: dnetBlock(planOrEmpty("dnet"), lobeReports["dnet"], now),
    gang: null,
    sleeve: null,
    corp: null,
    blade: null,
    hacknet: null,
    // stanek: the brain's block alone, no lobe
    stanek: planOf("stanek"),
  };
  if (planOf("hacknet") || lobeReports["hacknet"]) {
    systems["hacknet"] = hacknetBlock(planOrEmpty("hacknet"), lobeReports["hacknet"], now);
  }
  if (planOf("gang") || lobeReports["gang"]) {
    systems["gang"] = gangBlock(planOrEmpty("gang"), lobeReports["gang"], now);
  }
  if (planOf("sleeve") || lobeReports["sleeve"]) {
    systems["sleeve"] = sleeveBlock(planOrEmpty("sleeve"), lobeReports["sleeve"], now);
  }
  if (planOf("corp") || lobeReports["corp"]) {
    systems["corp"] = corpBlock(planOrEmpty("corp"), lobeReports["corp"], now);
  }
  if (planOf("blade") || lobeReports["blade"]) {
    systems["blade"] = bladeBlock(planOrEmpty("blade"), lobeReports["blade"], now);
  }
  return systems;
}

// per leg (GAME StockMarket/data/Constants.ts:12); an import would add a file to the Eye's closure
const COMMISSION = 100e3;
// the source a held symbol was first bought on (lobe/stock/core.js firstKind, kept across a restart). None of ours: a
// long at average price 0 is a dark net gift (GAME DarkNet/effects/cacheFiles.ts:115 adds shares, never the price;
// a buy always sets it), anything else unknown (a manual buy)
const SOURCE = { filter: "bayes", natural: "4s", push: "push" };

function sourceOf(stockState, position) {
  let firstKinds = stockState.firstKind;
  if (!firstKinds) {
    firstKinds = {};
  }
  const source = SOURCE[firstKinds[position.stockSymbol]];
  if (source) {
    return source;
  }
  if (position.long > 0 && position.longAvg === 0) {
    return "dnet";
  }
  return "?";
}

/** The gain column of a position row, the lowest number when it is missing. */
function gainOrLowest(row) {
  if (row[4] === null || row[4] === undefined) {
    return -Infinity;
  }
  return row[4];
}

/**
 * The POSITIONS tab: one row a held side, [sym, side, chance to rise, source, gain], the largest gain first. The chance is
 * the trader's belief now (filter.rows bullChance: Bayes before the 4S API, the forecast with it); the gain is value now less
 * cost and a commission each way, the rule realized.net counts open sides by.
 */
function positionRows(stockState) {
  const rows = [];
  let positions = [];
  if (Array.isArray(stockState.positions)) {
    positions = stockState.positions;
  }
  for (const position of positions) {
    let quotes = stockState.quotes;
    if (!quotes) {
      quotes = {};
    }
    const quote = quotes[position.stockSymbol];
    let beliefRow = null;
    if (stockState.filter && stockState.filter.rows) {
      beliefRow = stockState.filter.rows[position.stockSymbol];
    }
    let chance = null;
    if (beliefRow && isNumber(beliefRow.bullChance)) {
      chance = beliefRow.bullChance;
    }
    const source = sourceOf(stockState, position);
    if (position.long > 0) {
      let gain = null;
      if (quote) {
        gain = whole(position.long * (quote.bid - position.longAvg) - 2 * COMMISSION);
      }
      rows.push([position.stockSymbol, "long", chance, source, gain]);
    }
    if (position.short > 0) {
      let gain = null;
      if (quote) {
        gain = whole(position.short * (position.shortAvg - quote.ask) - 2 * COMMISSION);
      }
      rows.push([position.stockSymbol, "short", chance, source, gain]);
    }
  }
  return rows.sort((first, second) => gainOrLowest(second) - gainOrLowest(first));
}

/** The sleeve lobe's reason for body i's plan (state.plans), or null. */
function planWhy(sleeveState, index) {
  let plans = [];
  if (Array.isArray(sleeveState.plans)) {
    plans = sleeveState.plans;
  }
  const found = plans.find((entry) => entry && entry.bodyIndex === index);
  if (!found) {
    return null;
  }
  return nullIfEmpty(found.why);
}

/** The Eye's view: the brain's view with the live systems block laid over it. */
export function liveView(view, reports, now = Date.now()) {
  let brainView = {};
  if (view && typeof view === "object") {
    brainView = view;
  }
  return { ...brainView, systems: mergeSystems(brainView["systems"], reports, now) };
}
