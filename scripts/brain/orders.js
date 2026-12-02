// brain/orders.js: the lobes wanted now and each one's standing order. Pure, 0 GB.
// One shape for all: {mode, budget, want, requests}. `budget` is dollars: the lobe's fraction of cash - reserve.
// `want` carries mechanical fields only, as each lobe reads them; priced fields are left to the lobe's defaults.
// Field reads that match an ns leaf bill RAM: x["stock"], never a dotted read of it.

import { MANIFEST, ROW_BY_NAME, LOBES_KEPT_ON_HOLD, CORP_PAD_GB, rowGb } from "/plan/place.js";
import { SNIPE_RAM_GB } from "/plan/corp/children.js";
import { currentLabName, labAugReward, labPaysPill, LAB_TABLE } from "/plan/dnet/data.js";
import { FARE_FLOAT } from "/plan/infil/targets.js";
import { COMMISSION } from "/plan/stock/no4s.js";
import {
  systemsOf, dollarsPerRep, hasBitNodeSystem, lobeState, bitNodeFacts, stanekAction, bankHeldFor4S, installedCount, installedNames, queuedNames, daedalusAugsNeeded,
  DAEDALUS, OPEN_HOME_GB, NODE_HOURS, hoursLeft, nodeHours, waitsOnLevel, climbNumbers, daedalusLevelMet, goBonusScale,
} from "/brain/steps.js";
import {
  repTarget, repTargets, gangFaction, namedPurchase, casinoDue, shopList, shouldFoundCorp, corpBribe, bribeToAsk, cashPaysGap,
  BRIBE_PER_REP, bankTotal, fareFloat, augBatch, factionSells, augRepCost, neurofluxTarget, repToUnlockDonations, incomeOf,
} from "/brain/rules.js";
import { covenantWait, covenantBuysCost, COVENANT_STAT_BAR, CLIMB_LEGS, climbStep } from "/brain/covenant.js";
import { donationToGive, jobKey, contractKey, slumSnakesNeeds, ramBuyTakesHeld, sellsWantedAug, cloudFromBook, jobHoldsCash, BLADE_JOIN_COMBAT } from "/brain/jobs.js";
import { traderOff, usesFourSPage, bookRides, freeCash, spendFractions, cashCutsBatch, IDLE_POOL_SLICES } from "/brain/market.js";
import { COMBAT_SKILLS, GO_DAEMON, AUGS, isBribable } from "/core/names.js";
import { favorNeededToDonate, authTimeFactor } from "/core/formulas.js";
import { finiteNumberOr, valueOrIfFalsy, valueOrIfMissing } from "/core/helpers.js";
import { DOLLARS_PER_HASH, lotCost } from "/plan/hacknet.js";

// a lobe's state, or an empty object
function lobeStateOrEmpty(world, name) {
  return valueOrIfFalsy(lobeState(world, name), {});
}

// the Bladeburner system's row, or an empty object
function bladeSystemOf(world) {
  return valueOrIfFalsy(world.systems.blade, {});
}

// the Netburners faction's row, or an empty object
function netburnersRowOf(world) {
  const factions = valueOrIfFalsy(world.factions, {});
  return valueOrIfFalsy(factions.Netburners, {});
}

const HORIZON_S = 3600; // the hacknet payback horizon; absent, the lobe buys nothing (hacknet.js 51-55)

// the blade route with hash servers and the division: the fleet's hashes buy rank (GAME HacknetHelpers.tsx:
// 539-545, +100 a lot; rank outlives an install), so the fleet is bought on a horizon that passes every step
function rankFleet(step, world) {
  return step.route === "blade" && hasBitNodeSystem(world, 9) && bladeSystemOf(world).present === true;
}
const RANK_HORIZON_S = 1e12;

const CORP_LOT_DOLLARS = 1e9; // a corporation funds lot (GAME HashUpgradesMetadata.tsx:26-38)
const CLASS_LOT_GAIN = 0.2; // a class lot adds 0.2 to the class exp mult (GAME HashManager.ts getMult)
const MAX_LOT_LEVEL = 1000;

/** The bodies in a class of this kind ("gym" or "class"): the player's work slot and each sleeve's task. */
function trainingBodies(world, workKey, kind) {
  let count = 0;
  if (typeof workKey === "string" && workKey.startsWith("class:")) {
    let playerKind = "class";
    if (workKey.includes("Gym")) {
      playerKind = "gym";
    }
    if (playerKind === kind) {
      count += 1;
    }
  }
  let sleeves = lobeStateOrEmpty(world, "sleeve").sleeves;
  if (!Array.isArray(sleeves)) {
    sleeves = [];
  }
  for (const body of sleeves) {
    if (body && body.task && body.task.kind === kind) {
      count += 1;
    }
  }
  return count;
}

/** The first lot level whose worth in dollars no longer beats selling the lot's hashes. */
function levelsThatBeatSale(upgrade, worthOfLot) {
  let level = 0;
  while (level < MAX_LOT_LEVEL && worthOfLot(level) > lotCost(upgrade, level, 1) * DOLLARS_PER_HASH) {
    level += 1;
  }
  return level;
}

/** Hash lots worth more than a sale, as hacknet requests with maxLevel (the lobe buys no lot at or past it): corporation
 * funds while a corporation exists, Improve Studying and Improve Gym Training while a body trains. A class lot is worth
 * the training seconds it saves over the horizon at the income: at mult m it saves horizon x 0.2 / (m + 0.2) a body.
 * Only hash servers make hashes: with none there is no ask. A level at or past its cap drops the request. */
function hashAsks(world, workKey) {
  if (!hasBitNodeSystem(world, 9)) {
    return [];
  }
  const hashServers = valueOrIfFalsy(world.net.hosts, []).filter((host) => host.isHashServer === true);
  if (hashServers.length === 0) {
    return [];
  }
  let levels = lobeStateOrEmpty(world, "hacknet").levels;
  if (!levels) {
    levels = {};
  }
  const asks = [];
  function addAsk(id, upgrade, maxLevel) {
    if (finiteNumberOr(levels[upgrade]) < maxLevel) {
      asks.push({ kind: "hashes", id: id, for: upgrade, maxLevel: maxLevel });
    }
  }
  let incomePerS = finiteNumberOr(incomeOf(world));
  if (incomePerS < 0) {
    incomePerS = 0;
  }
  const classes = [
    { id: "class:study", upgrade: "Improve Studying", kind: "class" },
    { id: "class:gym", upgrade: "Improve Gym Training", kind: "gym" },
  ];
  for (const course of classes) {
    const bodies = trainingBodies(world, workKey, course.kind);
    if (bodies > 0) {
      const maxLevel = levelsThatBeatSale(course.upgrade, (level) => {
        const mult = 1 + CLASS_LOT_GAIN * level;
        return bodies * HORIZON_S * (CLASS_LOT_GAIN / (mult + CLASS_LOT_GAIN)) * incomePerS;
      });
      addAsk(course.id, course.upgrade, maxLevel);
    }
  }
  let systems = world.systems;
  if (!systems) {
    systems = {};
  }
  if (systems.corp && systems.corp.present === true) {
    addAsk("corp:funds", "Sell for Corporation Funds", levelsThatBeatSale("Sell for Corporation Funds", () => CORP_LOT_DOLLARS));
  }
  return asks;
}

// else hacknet buys the Netburners invite and nothing more, in BN9 too: while Netburners is not joined and
// sells an aug we want (GAME FactionInfo.tsx:671-677 the invite's fleet totals; the lobe buys them, plan/hacknet.js INVITE)
function inviteWanted(step, world, table) {
  const netburners = netburnersRowOf(world);
  if (netburners.joined) {
    return false;
  }
  return sellsWantedAug(step, world, table, "Netburners");
}

// the lobe runs for the rank fleet, the invite, or a hash lot worth more than a sale
function hacknetOn(step, world, table, workKey) {
  if (rankFleet(step, world)) {
    return true;
  }
  if (inviteWanted(step, world, table)) {
    return true;
  }
  return hashAsks(world, workKey).length > 0;
}

// IPvGO's opponents per route, {name: weight}: the lobe plays the most weighted bonus a second (plan/go/subnet.js). GAME
// Go/effects/effect.ts: Illuminati is hacking speed (x8 on 5x5), The Black Hand hacking money, Daedalus rep, Tetrads combat
const GO_ROUTE = {
  factions: { Illuminati: 2, "The Black Hand": 1, Daedalus: 1 }, // the maze route plays this list too
  blade: { Tetrads: 1, Illuminati: 1, "The Black Hand": 1 },
};

/** IPvGO's bonus requests. With The Red Pill installed (the daemon plays only then, netscriptGoImplementation.ts:359): the daemon
 * only, its bonus is the hacking level LEVEL waits on (effect.ts:95-96), and each step before LEVEL builds it too. PILL: the
 * rep target once joined, as each second win of a streak adds favor at once (Go/boardAnalysis/scoring.ts:66-79; a name that
 * is no Go opponent is answered "unknown" and the route's list plays). */
function goAsk(step, world, target) {
  let pillBonus = {};
  if (step.name === "PILL" && target && valueOrIfFalsy(world.player.joinedFactions, []).includes(target.faction)) {
    pillBonus = { [target.faction]: 1e3 };
  }
  let opponents;
  if (installedNames(world).includes(AUGS.RED_PILL)) {
    opponents = { [GO_DAEMON]: 1 };
  } else {
    opponents = { ...valueOrIfFalsy(GO_ROUTE[step.route], GO_ROUTE.factions), ...pillBonus };
  }
  return Object.entries(opponents).map(([faction, weight]) => ({
    kind: "bonus",
    id: `bonus:${faction}`,
    bonus: faction,
    weight,
  }));
}

const NODE_KEYS = ["ScriptHackMoney", "ScriptHackMoneyGain", "ServerGrowthRate", "ServerWeakenRate", "HackExpGain", "ServerMaxMoney",
  "HackingLevelMultiplier"];

/** The stock lobe may short: BN8, or Source-File 8 level 2 (GAME NetscriptFunctions/StockMarket.ts:151-153, 163-165). */
function canShort(world) {
  return bitNodeFacts(world).market === true || finiteNumberOr(valueOrIfFalsy(world.node.ownedSourceFiles, {})[8]) >= 2;
}

/** The stock lobe may place orders: BN8, or Source-File 8 level 3 (GAME NetscriptFunctions/StockMarket.ts:178, 192, 203). */
function canOrder(world) {
  return bitNodeFacts(world).market === true || finiteNumberOr(valueOrIfFalsy(world.node.ownedSourceFiles, {})[8]) >= 3;
}

/** The stock the dark net lobe promotes now, by its report: the symbol it holds drones on, once their calls land. */
function promotedSym(world) {
  const dnetState = lobeStateOrEmpty(world, "dnet");
  const promoteStats = valueOrIfFalsy(dnetState.promoteStats, {});
  if (promoteStats.calls > 0) {
    return dnetState.promote;
  }
  return null;
}

const WARN_TICKS = 60; // a planned install this many market ticks out or nearer is named to the stock lobe (its open horizon) and the hacknet lobe

const LOBES = MANIFEST.filter((row) => row.kind === "lobe").map((row) => row.name);

/**
 * Every lobe, with why it is off on this step in plain words; a wanted lobe has null. The Eye's off tab shows the
 * reason (brain/view.js systemsView). OPEN below 128 GB keeps the three; a lobe the node never runs keeps that reason
 * through it.
 */
export function lobeOffReasons(step, world, table = {}, workKey = null) {
  const off = lobeWhy(step, world, table, workKey);
  const small = `the opening runs only hgw, screen and eye below ${OPEN_HOME_GB} GB of home RAM`;
  if (step.name === "OPEN" && !(finiteNumberOr(world.net.homeGb) >= OPEN_HOME_GB)) {
    for (const name of LOBES) {
      if (!off[name] && !LOBES_KEPT_ON_HOLD.includes(name)) {
        off[name] = small;
      }
    }
  }
  return off;
}

function lobeWhy(step, world, table, workKey) {
  const systems = systemsOf(world);
  function systemOn(name) {
    return Boolean(world.systems[name] && world.systems[name].present === true);
  }
  const netburnersJoined = Boolean(netburnersRowOf(world).joined);
  const market = valueOrIfFalsy(world.market, {});
  let corpOff = "no corporation here: it needs BitNode 3 or Source-File 3";
  if (hasBitNodeSystem(world, 3)) {
    corpOff = "a corporation cannot pay us on this node";
  }

  let hacknetWhy = null;
  if (!hacknetOn(step, world, table, workKey)) {
    if (netburnersJoined) {
      hacknetWhy = "Netburners joined: the invite is done";
    }
    else {
      hacknetWhy = "Netburners sells no augmentation we want";
    }
  }

  // the stock lobe runs from TIX on every node (TIX is free in BN8 and with SF8, Prestige.ts:162-165; else bought by payback, market.js accessPays)
  let stockWhy = "no TIX access yet";
  if (market.fourSApi === true || market.tix === true) {
    stockWhy = null;
  }

  let corpWhy;
  if (!systems.corp) {
    corpWhy = corpOff;
  }
  else if (systemOn("corp") || shouldFoundCorp(step, world)) {
    corpWhy = null;
  }
  else {
    corpWhy = "not founded yet";
  }

  let gangWhy = "no gang here: it runs only in BitNode 2";
  if (systems.gang) {
    gangWhy = null;
  }

  let bladeWhy;
  if (step.route !== "blade") {
    bladeWhy = "no Bladeburner division: only the Eye's ROUTE force plays the blade route";
  }
  else if (systemOn("blade")) {
    bladeWhy = null;
  }
  else {
    bladeWhy = "the Bladeburner division is not joined yet";
  }

  let sleeveWhy = "no sleeves here: they need BitNode 10 or Source-File 10";
  if (hasBitNodeSystem(world, 10)) {
    sleeveWhy = null;
  }

  return {
    hgw: null,
    screen: null,
    eye: null,
    faction: null,
    hacknet: hacknetWhy,
    dnet: null,
    go: null,
    "stock": stockWhy,
    corp: corpWhy,
    gang: gangWhy,
    blade: bladeWhy,
    sleeve: sleeveWhy,
  };
}

/** Placement rows for place.js: name, file, GB at this SF4 level, pin, priority (the three first). */
export function placementRows(names, world) {
  const sf4 = finiteNumberOr(valueOrIfFalsy(world.node.ownedSourceFiles, {})[4]);
  const rows = MANIFEST.filter((row) => row.kind === "lobe" && names.includes(row.name) && finiteNumberOr(world.net.homeGb) >= row.minHomeGb);
  return rows.map((row) => {
    // the stock lobe's entry binds the names its trader may call: with the 4S API lobe/stock-4s.js (the two reads and the
    // short names), else lobe/stock-short.js where the game allows shorts, else lobe/stock.js. place.js swaps a running
    // entry for the wanted file
    let entry;
    if (world.market.fourSApi === true) {
      entry = "stock-4s";
    }
    else if (canShort(world)) {
      entry = "stock-short";
    }
    else {
      entry = null;
    }
    let variant = null;
    if (row.name === "stock") {
      variant = entry;
    }
    let file = row.file;
    if (variant) {
      file = `lobe/${variant}.js`;
    }
    const gb = rowGb(row, sf4, world.node.bitNodeNumber, variant);
    let priority = 1;
    if (LOBES_KEPT_ON_HOLD.includes(row.name)) {
      priority = 0;
    }
    return {
      name: row.name,
      file,
      ramGigabytes: gb,
      pin: row.pin,
      priority,
    };
  });
}

/** The idle pool's one word: exp while the step waits on a hacking level, share while faction work earns the step's rep
 * (a target off the blade route and not the gang's faction: jobs.js slotJob), on every rep step, beside infiltration too
 * (share multiplies faction work only, GAME PersonObjects/formulas/reputation.ts:22-48, and the slot works the target
 * while infiltration trades), else exp. */
export function idlePoolUse(step, world, target) {
  if (!waitsOnLevel(step, world) && target && target.faction !== gangFaction(world) && step.route !== "blade") {
    return "share";
  }
  return "exp";
}

const FARM_X = 5; // half the pool on the farm multiplies the exp rate at least this: a farm GB earns 9 to 50 batch GBs' exp (plan/hgw/exp.js)
/** The exp farm's lend on a step that waits on a hacking level (steps.js waitsOnLevel); on every other step exp gets idle RAM
 * only. Half the pool: with a share s on the farm the exp rate goes as s and the hack money as 1 - s, and their product
 * peaks at a half. The money still buys the step's purchase and the augs that multiply the level. The lend starts once the
 * farm can close the gap in no more than the time the install cycle has run: exp within 1 + FARM_X of the gate's, which is
 * 32 ln(1 + FARM_X) skill points x the level multiplier (GAME skill.ts: level = mult x (32 ln(exp + 534.6) - 200)). Before
 * that an install comes first and wipes the exp, so the pool earns the money for its batch. Landed hack money is not tested.
 * The lobe may farm with hack loops, and does where they pay more in all than its other farms (plan/hgw/hackloop.js
 * expPlan: about 1.5 to 3 times the grow loop from the mid levels). Where a hack pays nothing (ScriptHackMoneyGain 0, BN8)
 * the farm takes the whole pool but the push slice, at any gap. */
function expLend(step, world, pool, pushGb = 0) {
  if (!waitsOnLevel(step, world)) {
    return { ramGigabytes: 0 };
  }
  const nodeMults = valueOrIfFalsy(world.node.mults, {});
  if (finiteNumberOr(nodeMults.ScriptHackMoneyGain, 1) === 0) {
    return { ramGigabytes: Math.floor(Math.max(0, pool - pushGb)) };
  }
  const player = valueOrIfFalsy(world.player, {});
  const gap = finiteNumberOr(climbNumbers(step, world).gateLevel, Infinity) - finiteNumberOr(valueOrIfFalsy(player.skills, {}).hacking);
  const playerHackMult = finiteNumberOr(valueOrIfFalsy(player.mults, {}).hacking, 1);
  const mult = playerHackMult * finiteNumberOr(valueOrIfFalsy(world.node.mults, {}).HackingLevelMultiplier, 1);
  let part = 0;
  if (gap <= 32 * Math.log(1 + FARM_X) * mult) {
    part = 0.5;
  }
  return { ramGigabytes: Math.floor(part * pool) };
}

/** HGW's want: the pool comes from place.js after this; the idle pool goes to one word. */
export function hgwWant(world, idleWord, charge = { ramGigabytes: 0, cells: [] }, push = { legs: [], ramGigabytes: 0 }, exp = { ramGigabytes: 0 }) {
  const player = valueOrIfFalsy(world.player, {});
  function multOf(key) {
    return finiteNumberOr(valueOrIfFalsy(player.mults, {})[key], 1);
  }
  const nodeMultTable = valueOrIfFalsy(world.node.mults, {});
  const rootedHosts = valueOrIfFalsy(world.net.hosts, []).filter((host) => host.rooted === true && !host.isHashServer && host.name !== "home");
  const targets = rootedHosts.map((host) => host.name);
  const mults = {
    hacking: multOf("hacking"),
    hackingMoney: multOf("hacking_money"),
    hackingGrow: multOf("hacking_grow"),
    hackingExp: multOf("hacking_exp"),
    hackingChance: multOf("hacking_chance"),
  };
  // the share lend stays 0: the idle pool goes where idlePoolUse says; exp: expLend
  // the push slice (BN8): one wave a push host (stockPushWant)
  const lend = {
    exp: { ...exp, verb: "auto", target: null },
    "share": { ramGigabytes: 0 },
    charge,
    push: { ramGigabytes: push.ramGigabytes },
  };
  const programs = valueOrIfFalsy(world.net.programs, []);
  const lastReset = valueOrIfMissing(valueOrIfFalsy(world.time, {}).lastAugReset, null);
  return {
    formatVersion: 1,
    pool: [],
    targets,
    cores: { home: finiteNumberOr(world.net.homeCores, 1) },
    formulas: programs.includes("Formulas.exe"),
    mults,
    nodeMults: Object.fromEntries(NODE_KEYS.map((key) => [key, finiteNumberOr(nodeMultTable[key], 1)])),
    intelligence: finiteNumberOr(valueOrIfFalsy(player.skills, {}).intelligence),
    lend,
    idleTo: idleWord,
    push: push.legs,
    harvestByAt: null,
    installAt: lastReset, // the income window never reaches behind it
  };
}

/** Stanek's charge: a share of the pool HGW reports that follows the node's Stanek power p, p / (p + 16) (5.9% at p 1,
 * 11% in BN13, 3% at p 0.5) over the board's cells (jobs.js folds them from the place drone); HGW runs one charger a host, largest first (lobe/hgw/spare.js).
 * On a step that waits on a hacking level the board's Hacking fragments multiply the level that binds (the board there is
 * the hacking set, plan/stanek/board.js), so the lend is the largest host when that is more. GAME CotMG/formulas/effect.ts:
 * effect - 1 = ln(record + 1) / 60 x ((count + 1) / 5)^0.07 x power x boost x p, p the node's Stanek power. The record is
 * one call's threads, one process on one host: up to the largest host a doubled lend adds ln 2 / ln(record), about a tenth
 * of the effect; past it only the count grows, 2^0.07, a twentieth. At most p / (p + 4) of the pool (a fifth; a third in
 * BN13): at the same share a charge GB lifts the level about p / 2 times what an exp GB does (32 ln 2 skill points a
 * doubling, GAME skill.ts), and the exp farm and the batches split the rest (expLend). */
function chargeLend(step, world) {
  let cells = [];
  if (stanekAction(world, step.route) === "charge") {
    cells = world.feats.stanek.map((cell) => ({ x: cell.x, y: cell.y })); // cell positions only, without the read's figures
  }
  const pool = finiteNumberOr(lobeStateOrEmpty(world, "hgw").poolGb);
  const stanekPower = finiteNumberOr(valueOrIfFalsy(world.node.mults, {}).StaneksGiftPowerMultiplier, 1);
  const hostSizes = valueOrIfFalsy(world.net.hosts, []).filter((host) => host.rooted === true && !host.isHashServer).map((host) => finiteNumberOr(host.maxGb));
  const largestHost = Math.max(0, ...hostSizes);
  const base = stanekPower / (stanekPower + 16);
  let part = base;
  if (waitsOnLevel(step, world) && pool > 0) {
    part = Math.min(stanekPower / (stanekPower + 4), Math.max(base, largestHost / pool));
  }
  let gb = 0;
  if (cells.length) {
    gb = Math.floor(part * pool);
  }
  return { ramGigabytes: gb, cells };
}

const PUSH_4S = ["JGN", "SGC", "FNS", "OMGA"]; // the stocks of joesguns, sigma-cosmetics, foodnstuff, omega-net
/**
 * BN8's market only (GAME PlayerInfluencing.ts:24-61: a hack
 * or grow with the stock flag moves the symbol's second-order forecast 0.1 with a chance of the money fraction moved, and BN8
 * hacking still drains money, NetscriptHelpers.tsx:655-681). The stock lobe's facts: pushable symbols (a server rooted
 * inside our level, data/os-stocks.txt), each push's live HGW legs. HGW's legs: each host of a push
 * the lobe holds or is about to (held, ready, or armed: the legs run before its buy, which waits for their measured move),
 * one host one push; the slice one wave a host (2% of the pool, at least 64 GB, at most 10%).
 * With the 4S API the stock lobe has no push rule (pushOn false): its trader trades a pushed forecast as any stock. The
 * legs are then the four servers a wave fills at once (PUSH_4S), each on the side of its stock's forecast in the lobe's
 * report: grow while it is over 0.5, hack otherwise.
 * Else none: {want: {}, legs: [], ramGigabytes: 0}.
 */
export function stockPushWant(world, stocks) {
  if (bitNodeFacts(world).market !== true || !stocks) {
    return { want: {}, legs: [], ramGigabytes: 0 };
  }
  const rootedList = valueOrIfFalsy(world.net.hosts, []).filter((host) => host.rooted === true);
  const hosts = new Map(rootedList.map((host) => [host.name, host]));
  const level = finiteNumberOr(valueOrIfFalsy(world.player.skills, {}).hacking);

  // the rooted servers of a symbol inside our hacking level
  function serversOf(sym) {
    const servers = valueOrIfFalsy(valueOrIfFalsy(stocks[sym], {}).servers, []);
    return servers.filter((serverName) => hosts.has(serverName) && !(finiteNumberOr(hosts.get(serverName).hackingNeeded) > level));
  }

  const pushable = Object.keys(stocks).filter((sym) => serversOf(sym).length);
  const stockState = lobeStateOrEmpty(world, "stock");
  const hgwState = lobeStateOrEmpty(world, "hgw");
  const hasApi = valueOrIfFalsy(world.market, {}).fourSApi === true;
  const forecasts = valueOrIfFalsy(stockState.forecast, {});

  // with the 4S API: the four wave servers, each on the side of its forecast
  const apiPushes = [];
  for (const sym of PUSH_4S) {
    if (pushable.includes(sym) && finiteNumberOr(forecasts[sym], -1) >= 0) {
      let side = "short";
      if (forecasts[sym] > 0.5) {
        side = "long";
      }
      apiPushes.push({ stockSymbol: sym, side, held: true });
    }
  }

  let pushes;
  if (hasApi) {
    pushes = apiPushes;
  } else {
    let listed = [];
    if (Array.isArray(stockState.pushes)) {
      listed = stockState.pushes;
    }
    pushes = listed.filter((pushEntry) => pushEntry && stocks[pushEntry.stockSymbol]);
  }

  function legsOf(pushEntry) {
    return valueOrIfFalsy(hgwState.push, []).filter((leg) => leg && serversOf(pushEntry.stockSymbol).includes(leg.host));
  }
  function liveCount(pushEntry) {
    return legsOf(pushEntry).filter((leg) => leg.live === true).length;
  }
  // HGW's push waves on the symbol's hosts since HGW started
  function waveCount(pushEntry) {
    let total = 0;
    for (const leg of legsOf(pushEntry)) {
      total = total + finiteNumberOr(leg.waves);
    }
    return total;
  }

  // one host one push: a host already taken by an earlier push is skipped
  const taken = new Set();
  const legs = [];
  for (const pushEntry of pushes) {
    if (!(pushEntry.held || pushEntry.ready || pushEntry.armed)) {
      continue;
    }
    for (const host of serversOf(pushEntry.stockSymbol)) {
      if (taken.has(host)) {
        continue;
      }
      taken.add(host);
      let side = "hack";
      if (pushEntry.side === "long") {
        side = "grow";
      }
      legs.push({
        host,
        stockSymbol: pushEntry.stockSymbol,
        side,
        held: pushEntry.held === true,
        ready: pushEntry.ready === true,
      });
    }
  }

  const pool = finiteNumberOr(hgwState.poolGb);
  function legsEntry(pushEntry) {
    return [pushEntry.stockSymbol, { stockSymbol: pushEntry.stockSymbol, live: liveCount(pushEntry), waves: waveCount(pushEntry) }];
  }
  const want = {
    node: {
      onlyEarner: true,
      canShort: canShort(world),
      canOrder: canOrder(world),
      pushOn: !hasApi,
    },
    pushable,
    legsBy: Object.fromEntries(pushes.map(legsEntry)),
  };
  let gb = 0;
  if (legs.length) {
    gb = Math.min(0.1 * pool, legs.length * Math.max(64, 0.02 * pool));
  }
  return { want, legs, ramGigabytes: gb };
}

/** Each symbol's start at a market reset (data/os-stocks.txt, GAME InitStockMetadata.ts): side, otlkMag, the mv and
 * shares-per-impact ranges; sharesPerMoveMin for the push. */
function startRows(stocks) {
  const entries = [];
  for (const [sym, row] of Object.entries(valueOrIfFalsy(stocks, {}))) {
    const txMin = row.sharesPerMoveMin;
    let start = row.start;
    if (start === undefined) {
      start = {};
    }
    const startRow = {
      sharesPerMoveMin: txMin,
      b: start.b,
      otlkMag: start.otlkMag,
      mv: start.mv,
      sharesPerMoveRange: start.sharesPerMoveRange,
    };
    entries.push([sym, startRow]);
  }
  return Object.fromEntries(entries);
}

/**
 * The book rides held cash (BN8 with the 4S API: the whole bank; elsewhere the node's share of the wealth, held cash included while no RAM buy takes it), so a purchase
 * due now raises its cash from it (the stock lobe's money request). Due: the step's named purchase but the aug batch (the
 * install sells the book itself); Daedalus's $100b only once the rest of its invite is met (GAME FactionJoinCondition.ts:141
 * haveMoney reads cash in hand); in BN8 also the first whole donation (jobs.js donationToGive, the bank for free cash). Only what
 * the bank covers. A gift is raised on top of the reserve, which holds the named buy, so it never spends that buy's cash.
 * -> dollars, 0 in BN8 before 4S (the bank is held for it). out.gift: the gift's job key and money when the raise holds it.
 */
export function bookSaleAmount(step, world, table, buy = namedPurchase(step, world, table), reserve = 0, out = {}) {
  if (bankHeldFor4S(world)) {
    return 0;
  }
  let invite = false;
  if (installedCount(world) >= daedalusAugsNeeded(world)) {
    invite = daedalusLevelMet(world);
  }
  let namedCost = 0;
  if (buy && buy.what !== "aug batch" && (buy.what !== "Daedalus" || invite)) {
    namedCost = buy.cost;
  }
  // the reserve rides under the gift, less the fare float: the stock ask adds that itself (owed), and the reserve (a max of
  // its parts, rules.js reserveParts) already holds it. The gift is judged on the bank its own sale leaves (giftGoes `under`)
  const under = Math.max(0, reserve - FARE_FLOAT);
  let gift = null;
  if (bitNodeFacts(world).market) {
    gift = donationToGive(world, bankTotal(world) - reserve, null, under);
  }
  let forGift = 0;
  if (gift) {
    forGift = under + gift.money;
  }
  const due = Math.max(namedCost, forGift);
  let giftRaise = null;
  if (due <= bankTotal(world) && forGift > namedCost) {
    giftRaise = { key: jobKey({ commandName: "donate", data: { faction: gift.donateTo } }), money: gift.money };
  }
  out.gift = giftRaise;
  if (due <= bankTotal(world)) {
    return due;
  }
  return 0;
}

/** The hacknet lobe's mults (plan/hacknet.js): the rate's player and node mults (GAME Hacknet/formulas), the player's price mults. */
function hacknetMults(world) {
  function multOf(name) {
    return finiteNumberOr(valueOrIfFalsy(world.player.mults, {})[`hacknet_node_${name}`], 1);
  }
  return {
    prod: multOf("money") * finiteNumberOr(valueOrIfFalsy(world.node.mults, {}).HacknetNodeMoney, 1),
    buy: multOf("purchase_cost"),
    level: multOf("level_cost"),
    ram: multOf("ram_cost"),
    core: multOf("core_cost"),
  };
}

/** The faction lobe's facts per faction: joined, invited, whether it takes donations and their price. */
export function factionFacts(world) {
  const bar = favorNeededToDonate(world.node.mults);
  const usd = dollarsPerRep(world); // GAME donation.ts
  const facts = {};
  for (const [faction, row] of Object.entries(valueOrIfFalsy(world.factions, {}))) {
    facts[faction] = {
      joined: row.joined === true,
      invited: row.invited === true,
      donates: Number(row.favor) >= bar,
      usdPerRep: usd,
      touch: valueOrIfMissing(row.touch, null),
    };
  }
  return facts;
}

/** The infiltration pay mults of the node (plan/infil/targets.js multOf reads these two; a missing one reads x1 there). */
function infilMults(world) {
  let nodeMultTable = {};
  if (world.node && world.node.mults) {
    nodeMultTable = world.node.mults;
  }
  return { InfiltrationMoney: nodeMultTable.InfiltrationMoney, InfiltrationRep: nodeMultTable.InfiltrationRep };
}

/** dnet's maze ask: the lab whose reward is the next maze aug (plan/dnet/data.js, the game's table). The maze route's MAZE
 * step always asks. Any other step asks only while charisma already meets the lab's gate and the reward is not queued. */
function mazeAsk(step, world) {
  const installed = valueOrIfFalsy(world.augs.installed, []);
  const pillInMaze = labPaysPill(world.node.mults);
  const lab = currentLabName(installed, world.node.bitNodeNumber, pillInMaze);
  const aug = labAugReward(installed, world.node.bitNodeNumber, pillInMaze);
  const queued = valueOrIfFalsy(world.augs.queued, []).includes(aug);
  const charisma = finiteNumberOr(valueOrIfFalsy(world.player.skills, {}).charisma);
  const onMazeStep = step.route === "maze" && step.name === "MAZE";
  if (!onMazeStep) {
    if (queued || charisma < LAB_TABLE[lab].charismaNeeded) {
      return [];
    }
  }
  const ask = {
    kind: "maze",
    id: "maze",
    aug,
    labyrinthHost: lab,
    charisma: LAB_TABLE[lab].charismaNeeded,
    queued,
  };
  return [ask];
}

/** dnet's promote ask: the holding the stock lobe names (its state.promote: the largest by value). The lobe's threads
 * raise that stock's volatility up to 4 times (GAME DarkNet/effects/effects.ts:218-222), so a known side earns that much
 * faster: x1.6 to x2.5 on the book. It costs dark net threads only; the lobe sizes them.
 * On with the 4S API too: x1.5 to x2.9 on the book there. None while the trader is off (market.js traderOff): its holdings are on their way out. */
function promoteAsk(world) {
  const promote = valueOrIfFalsy(lobeStateOrEmpty(world, "stock").promote, {});
  const sym = promote.stockSymbol;
  if (sym && !traderOff(world)) {
    return [{ kind: "promote", id: `promote:${sym}`, stockSymbol: sym }];
  }
  return [];
}

/**
 * ordersFor(step, w, reserve, S, target, plan) -> {names, wants, orders, oneShots, homePads}; target: the pass's rep target;
 * plan: the pass's {wait, buy, batch} (os-brain.js; absent, computed here). S gives the aug table (S.augs), the blade
 * table (S.blade), the switches and the keeps (S.keeps: each lobe's resume data from its keep file).
 */
export function ordersFor(step, world, reserve, brainState, target = repTarget(step, world, brainState.augs), plan = {}) {
  // WAIT SLEEVES: a Covenant buy takes all free cash
  let wait = plan.wait;
  if (wait === undefined) {
    wait = covenantWait(world, brainState.switches.waitSleeves === true, brainState.augs, brainState.covenantReading);
  }
  let buy = plan.buy;
  if (buy === undefined) {
    buy = namedPurchase(step, world, brainState.augs);
  }
  // the batch's step and the pass's batch (os-brain.js)
  let batchStep = step;
  if (wait === "neuroflux") {
    batchStep = climbStep(world);
  }
  let batch = plan.batch;
  if (batch === undefined) {
    batch = augBatch(world, batchStep, brainState.augs);
  }
  const warn = Math.ceil(finiteNumberOr(plan.installS, Infinity) / 6); // market ticks (6 s) to the planned install (os-brain.js)
  const off = lobeOffReasons(step, world, brainState.augs, brainState.workKey);
  const names = Object.keys(off).filter((name) => !off[name]);
  const free = Math.max(0, finiteNumberOr(world.player.money) - reserve);
  const spend = spendFractions(world);
  const book = finiteNumberOr(lobeStateOrEmpty(world, "stock").book); // the stock lobe's state.book (lobe/stock/book.js)
  const pool = finiteNumberOr(lobeStateOrEmpty(world, "hgw").poolGb);
  const charge = chargeLend(step, world);
  const farm = Math.floor(IDLE_POOL_SLICES.dnet * pool); // 5% of the pool HGW reported
  const nodeMultTable = valueOrIfFalsy(world.node.mults, {});
  const market = stockPushWant(world, brainState.stocks);
  const rank = rankFleet(step, world);
  // held cash rides the book: the reserve counts as free cash for the stock budget, less the shop's list,
  // while no RAM buy takes it this pass (jobs.js ramBuyTakesHeld: payback buys first) and never the casino's bankroll (it plays
  // cash). BN8 is this rule at share 1 before 4S and after it (the book is its only earner, so a reserve on free cash
  // would leave it nothing to trade); bookSaleAmount sells when the buy is due
  let rides = false;
  if (!casinoDue(world)) {
    if (bitNodeFacts(world).market) {
      rides = true;
    } else {
      rides = !ramBuyTakesHeld(world, reserve, step);
    }
  }
  let held = free;
  if (rides) {
    held = Math.max(0, finiteNumberOr(world.player.money) - shopList(step, world).cost);
  }
  // the cash a purchase due now takes from the book: the named one, and while all free cash rides the book the ones the
  // jobs planned on it last pass (jobs.js wants, runDrones: S.due)
  const raised = {};
  const named = bookSaleAmount(step, world, brainState.augs, buy, reserve, raised);
  // WAIT SLEEVES: the Covenant buys the bank covers are named to the book; the lobe spends the cash in hand they raise
  const covenant = covenantBuysCost(world, wait, freeCash(world, reserve));
  brainState.named = named + covenant; // the cash in hand up to it is that buy's: no purchase paid from the book spends it (jobs.js runDrones)
  brainState.namedGift = raised.gift; // the gift inside it: the donate job spends its own share (jobs.js sendJobs)
  // BN8's held bank pays the page's data (jobs.js runDrones)
  let planned = 0;
  if (bookRides(world) || brainState.dueFor === "buy-page") {
    planned = finiteNumberOr(brainState.due);
  }
  const raise = named + planned + covenant;
  // the cloud step that pays back now (jobs.js cloudFromBook) takes its cash within a tick, named this pass or not: the budget leaves it,
  // once (planned holds it when it is the named purchase), so the lobe does not buy back what the step takes.
  // Not while a named job holds the cash (jobs.js jobHoldsCash): the cloud waits for it, and the cash rides the book meanwhile
  let cloudCost = 0;
  if (!jobHoldsCash(brainState)) {
    cloudCost = finiteNumberOr(valueOrIfFalsy(cloudFromBook(step, world, reserve), {}).cost);
  }
  let plannedCloud = 0;
  if (/^cloud:/.test(valueOrIfFalsy(brainState.dueFor, ""))) {
    plannedCloud = planned;
  }
  const cloudNow = Math.max(0, cloudCost - plannedCloud);
  // the fare float is a standing ask: cash in hand under it (a fare paid, BN8's book holding the rest) sells the gap back,
  // no more than the book holds (an empty or dust book asks nothing: rules.js fareFloat; a raise the bank covers is never refused for the float)
  let fare = 0;
  if (fareFloat(world) > 0) {
    fare = FARE_FLOAT;
  }
  const owed = Math.min(raise + fare, bankTotal(world)) - finiteNumberOr(world.player.money);
  // a float gap under one commission is not worth its sale; a raise the cash in hand does not cover always asks
  const ask = owed > 0 && (owed >= COMMISSION || raise > finiteNumberOr(world.player.money));
  // one id a purchase: the lobe sells once for an id inside its settle time, and at once for the next purchase
  const idParts = ["raise"];
  if (named) {
    idParts.push(valueOrIfFalsy(valueOrIfFalsy(buy, {}).what, "gift"));
  }
  if (covenant) {
    idParts.push("covenant");
  }
  if (planned && brainState.dueFor) {
    idParts.push(brainState.dueFor);
  }
  const raiseId = idParts.join(":");
  // the lobes with a share of the free cash plan on the book too (market.js freeCash); the stock lobe leaves their shares in cash
  const freeAll = freeCash(world, reserve);
  let lent = 0;
  if (bookRides(world)) {
    let shareSum = 0;
    for (const name of ["hacknet", "gang", "sleeve"]) {
      if (names.includes(name)) {
        shareSum = shareSum + spend[name];
      }
    }
    lent = shareSum * freeAll;
  }
  const buyWait = wait === "memory" || wait === "sleeve";
  // WAIT SLEEVES: a Covenant buy takes all free cash, in hand (the book sells for it: covenant)
  let sleeveShare = spend.sleeve;
  if (buyWait) {
    sleeveShare = 1;
  }
  function baseOrder(name) {
    let keep = null;
    if (brainState.keepOf) {
      keep = brainState.keepOf(name);
    }
    return {
      mode: "run",
      budget: null,
      want: {},
      requests: [],
      keep,
    };
  }

  const all = {};

  // exp: of the pool the charge leaves
  const idleWord = idlePoolUse(step, world, target);
  const expShare = expLend(step, world, Math.max(0, pool - charge.ramGigabytes), market.ramGigabytes);
  all.hgw = { want: hgwWant(world, idleWord, charge, market, expShare) };

  // a trade's fare (targets.js canFly: a sell pays its own). The fare float is outside the reserve: the book leaves it
  // in hand (stock budget below), and the order carries it while the reserve holds all the rest (BN8 before 4S)
  // hasWksHarmonizer: the harmonizer halves a failed game's damage and lifts the pay (GAME utils.ts calculateDamageAfterFailingInfiltration,
  // formulas/victory.ts); the game counts it installed only (hasAugmentation ignoreQueued), so a queued one is not counted.
  // node: the two pay mults the ranking reads (plan/infil/targets.js multOf; BN8 sells for $0, BN11 pays x2.5)
  all.screen = {
    budget: Math.max(free, Math.min(finiteNumberOr(world.player.money), FARE_FLOAT)),
    want: { formatVersion: 1, hasWksHarmonizer: installedNames(world).includes(AUGS.WKS_HARMONIZER), node: { mults: infilMults(world) } },
  };

  all.eye = {};

  // every target: the lobe prices a donation for each faction at the bar (jobs.js gives the first one cash covers)
  const factionGoals = allTargets(step, world, brainState, target).map((goal) => ({
    id: `rep:${goal.faction}`,
    kind: "rep",
    target: goal,
  }));
  const facts = factionFacts(world);
  // the bank on BN8 and while the book rides (market.js freeCash), so an offer is whole and the book sells it (BN8: bookSaleAmount,
  // elsewhere the donate job's S.due)
  let factionCash = null;
  if (bitNodeFacts(world).market || bookRides(world)) {
    factionCash = bankTotal(world);
  }
  all.faction = { goals: factionGoals, want: { facts, cash: factionCash } };

  // an install deletes the hashes (GAME PlayerObjectGeneralMethods.ts:131): off the rank fleet, whose hashes are spent as they
  // come, the lobe sells the whole store when one is near
  let hacknetRequests = [];
  if (rank) {
    const rankRequest = {
      kind: "hashes",
      id: "blade:rank",
      for: "Exchange for Bladeburner Rank",
      hoursSaved: 1,
    };
    hacknetRequests = [rankRequest];
  }
  else if (warn <= WARN_TICKS) {
    hacknetRequests = [{ kind: "lastCall", id: "install" }];
  }
  else {
    hacknetRequests = hashAsks(world, brainState.workKey);
  }
  let horizonS = HORIZON_S;
  if (rank) {
    horizonS = RANK_HORIZON_S;
  }
  // the fleet grows for the rank fleet and the invite only: a lobe that runs for hash lots buys nothing
  let hacknetBudget = 0;
  if (rank || inviteWanted(step, world, brainState.augs)) {
    hacknetBudget = spend.hacknet * freeAll;
  }
  all.hacknet = {
    budget: hacknetBudget,
    fraction: spend.hacknet,
    requests: hacknetRequests,
    want: {
      servers: hasBitNodeSystem(world, 9),
      invite: !rank,
      horizonS,
      mults: hacknetMults(world),
    },
  };

  all.dnet = {
    want: {
      farm: { ramGigabytes: farm },
      charisma: finiteNumberOr(valueOrIfFalsy(world.player.skills, {}).charisma),
      authTimeFactor: dnetAuthTimeFactor(world),
    },
    requests: [...mazeAsk(step, world), ...promoteAsk(world)],
  };

  all.go = { requests: goAsk(step, world, target), scale: goBonusScale(world) };

  // the book's share of the wealth (held cash included while it rides; all of it, market.js spendFractions), less
  // what it holds: new buys only
  // WAIT SLEEVES: no new stock buys, the cash goes to the Covenant's grafts, the invite's $75b (cash, not the book) and bodies
  // The lobe's trader (plan/stock/trader.js) reads: installIn (ticks to the planned install, from WARN_TICKS out: its open
  // horizon), and before the 4S API stocks (each symbol's start at a market reset) and marketAt (that reset: its start
  // age). Off (market.js traderOff): it opens nothing and leaves on its own exits. usesFourSPage (market.js): the trader asks for 4S page reads in its
  // report (state.page); page: the screen lobe's last read {at, rows} (jobs.js), which the lobe takes only if it shows its last tick.
  // promoted: the stock the dark net lobe promotes (a push's stop there is sized on the promoted move)
  let stockMode = "run";
  if (traderOff(world)) {
    stockMode = "sellOnly";
  }
  // and the fare float (plan/infil/targets.js FARE_FLOAT) stays in hand. Every open of the lobe, the trader's too, caps on
  // this pass's cash view less what the lobe spent on it (lobe/stock/core.js doOpen). A fare paid after the view was read
  // can still take the float down for one pass; the next pass reads the lower cash and asks the book for the gap
  let stockBudget = 0;
  if (!wait) {
    stockBudget = Math.max(0, spend["stock"] * (held + book) - book - raise - lent - cloudNow - FARE_FLOAT);
  }
  let stockRequests = [];
  if (ask) {
    stockRequests = [{ kind: "money", id: raiseId, amount: owed }];
  }
  const installSoon = {};
  if (warn <= WARN_TICKS) {
    installSoon.installIn = warn;
  }
  all["stock"] = {
    mode: stockMode,
    budget: stockBudget,
    requests: stockRequests,
    want: {
      node: {
        onlyEarner: false,
        canShort: canShort(world),
        canOrder: canOrder(world),
        pushOn: false,
      },
      stocks: startRows(brainState.stocks),
      marketAt: valueOrIfMissing(valueOrIfFalsy(world.market, {}).at, null),
      ...installSoon,
      pageOn: usesFourSPage(world),
      page: valueOrIfFalsy(brainState.page, null),
      promoted: promotedSym(world),
      ...market.want,
    },
  };

  const corpRequests = bribeAsk(batchStep, world, brainState.augs, target);
  // cash binds: the bank does not cover the named purchase, or cash cuts the batch. Only then the
  // corp prices its dividend; else it keeps the floor and compounds (plan/corp/orders.js dividendFor)
  let corpCash = Boolean(buy && buy.cost > bankTotal(world));
  if (!corpCash) {
    corpCash = cashCutsBatch(world, batchStep, brainState.augs, batch);
  }
  all.corp = {
    horizonHours: NODE_HOURS,
    requests: corpRequests,
    want: {
      childHost: "home",
      softcap: finiteNumberOr(nodeMultTable.CorporationSoftcap, 1), // the dividend tribute (plan/corp/orders.js)
      valuationMult: finiteNumberOr(nodeMultTable.CorporationValuation, 1), // the offer's valuation (plan/corp/setup.js)
      maxDivisions: 20 * finiteNumberOr(nodeMultTable.CorporationDivisions, 1), // GAME Corporation.ts maxDivisions (lobe/corp.js)
      cash: corpCash,
    },
  };

  // gear only: its faction takes no donation (GAME Singularity.ts:934); the horizon sets the war crew's reach (plan/gang/tactics.js planWar)
  all.gang = { budget: spend.gang * freeAll, fraction: spend.gang, horizonHours: hoursLeft(world, nodeHours(world)) };

  let bladeAct = "idle";
  if (step.route === "blade") {
    bladeAct = "run";
  }
  // the body runs infiltration (jobs.js wants): a hospital visit cancels the run
  const bladeInfil = brainState.switches.infilAuto !== false && Boolean(brainState.infilAsk);
  // the skill fill prices contract money against it (plan/blade/tactics.js planSkills); its power of ten, so the order does not churn
  let incomePerS = 0;
  if (finiteNumberOr(incomeOf(world)) > 1) {
    incomePerS = 10 ** Math.floor(Math.log10(finiteNumberOr(incomeOf(world))));
  }
  all.blade = {
    want: {
      table: valueOrIfFalsy(brainState.blade, null),
      act: bladeAct,
      rankMult: finiteNumberOr(nodeMultTable.BladeburnerRank, 1),
      skillCostMult: finiteNumberOr(nodeMultTable.BladeburnerSkillCost, 1),
      infil: bladeInfil,
      incomePerS,
    },
  };

  const sleeveHours = hoursLeft(world); // the shock switch (lobe/sleeve/assign.js)
  let sleeveBudget = sleeveShare * freeAll;
  if (buyWait) {
    sleeveBudget = free;
  }
  all.sleeve = {
    hoursLeft: sleeveHours,
    budget: sleeveBudget,
    fraction: sleeveShare,
    requests: sleeveAsk(step, world, brainState, target, wait),
    // lobe/sleeve.js reads node.sf10 and node.sf15
    want: {
      node: {
        bitNodeNumber: world.node.bitNodeNumber,
        ownedSourceFiles: world.node.ownedSourceFiles,
        mults: nodeMultTable,
        sf10: finiteNumberOr(world.node.ownedSourceFiles[10]),
        sf15: finiteNumberOr(world.node.ownedSourceFiles[15]),
      },
      waitSleeves: brainState.switches.waitSleeves === true,
    },
  };

  const orders = {};
  for (const name of names) {
    orders[name] = { ...baseOrder(name), ...all[name] };
  }
  const oneShots = [];
  // the corp pad: the biggest child the lobe can launch next, the snipe drone's 71.6 GB while its report says a strike is
  // pending (lobe/corp.js padOf) and before any report (a boot: the first pass may strike), else the standing 61.6
  const corpState = lobeState(world, "corp");
  if (names.includes("corp")) {
    let corpPadGb = SNIPE_RAM_GB;
    if (corpState) {
      corpPadGb = Math.max(CORP_PAD_GB, finiteNumberOr(corpState.padGb));
    }
    oneShots.push({
      key: "corp:child",
      ramGigabytes: corpPadGb,
      dueS: 0,
      home: true,
      uncapped: true,
    });
  }
  // the gift's pad (jobs.js stanekJobs accepts only with it held): the accept drone's own room, past the pad cap so a small early
  // pool holds it (acceptGift installs Genesis at once); then the place drone's room until the board is laid
  const stanekStep = stanekAction(world, step.route);
  if (stanekStep === "accept") {
    oneShots.push({
      key: "stanek",
      ramGigabytes: rowGb(ROW_BY_NAME["drone/stanek-accept"]),
      dueS: 0,
      drone: true,
      own: true,
      uncapped: true,
    });
  }
  if (stanekStep === "place") {
    oneShots.push({
      key: "stanek",
      ramGigabytes: rowGb(ROW_BY_NAME["drone/stanek-place"]),
      dueS: 0,
      drone: true,
      own: true,
    });
  }
  // the solve drone's room while a listed contract may still be sent (one in S.badContracts never is again, jobs.js runDrones)
  const contracts = valueOrIfFalsy(world.net.contracts, []);
  const badContracts = valueOrIfFalsy(brainState.badContracts, []);
  if (contracts.some((contract) => !badContracts.includes(contractKey(contract)))) {
    oneShots.push({
      key: "solve",
      ramGigabytes: rowGb(ROW_BY_NAME["drone/solve"]),
      dueS: 30,
      drone: true,
      own: true,
    });
  }
  const dnetFarm = valueOrIfFalsy(lobeStateOrEmpty(world, "dnet").farm, {});
  const running = finiteNumberOr(dnetFarm.ramGigabytes);
  let homePads = [];
  if (names.includes("dnet") && farm > 0) {
    homePads = [{ key: "dnet:farm", ramGigabytes: farm, runningGb: running }];
  }
  return {
    names,
    off,
    wants: placementRows(names, world),
    orders,
    oneShots,
    homePads,
  };
}

/** The dark net's authentication-time factor for this player (core/formulas.js authTimeFactor). */
function dnetAuthTimeFactor(world) {
  const boots = "The B00ts of Perseus";
  const hasBoots = installedNames(world).includes(boots) || queuedNames(world).includes(boots);
  const intelligence = finiteNumberOr(valueOrIfFalsy(world.player.skills, {}).intelligence);
  return authTimeFactor(hasBoots, world.node.ownedSourceFiles[15], intelligence);
}

/** The sleeves' asks (lobe/sleeve/assign.js queueOf): a rep ask a target faction (the slot's first; the game seats one sleeve a
 * faction), karma while Slum Snakes waits on it, each combat stat under The Covenant's bar while WAIT SLEEVES grafts or
 * trains toward it, and under 100 while the Bladeburner join waits on it. No money ask: a shocked body's crime pays $77-308 a second and slows its recovery. The lobe picks each body. */
function sleeveAsk(step, world, brainState, target, wait) {
  function factionRow(name) {
    return valueOrIfFalsy(valueOrIfFalsy(world.factions, {})[name], {});
  }
  const asks = allTargets(step, world, brainState, target).map((goal) => ({
    kind: "rep",
    id: `rep:${goal.faction}`,
    faction: goal.faction,
    amount: Math.max(0, goal.rep - finiteNumberOr(factionRow(goal.faction).rep)),
    favor: finiteNumberOr(factionRow(goal.faction).favor),
    hoursSaved: 1,
  }));
  const snakes = valueOrIfMissing(valueOrIfFalsy(slumSnakesNeeds(world), {}).karma, null); // Slum Snakes' karma: the combat gang faction (jobs.js slumSnakesNeeds)
  if (snakes !== null) {
    asks.push({
      kind: "karma",
      id: "karma",
      to: snakes,
      hoursSaved: 1,
    });
  }
  // the Covenant's combat bar, while we graft too, or the Bladeburner join's: a body's gym exp reaches us at its sync (GAME
  // Sleeve/Work/Work.ts)
  // and the infiltration gym leg's (jobs.js wants: S.infilBar, covenant.js infilGymBar): spare bodies train instead of recovering
  let bar;
  if (CLIMB_LEGS.includes(wait)) {
    bar = COVENANT_STAT_BAR;
  }
  else if (step.route === "blade" && !bladeSystemOf(world).present) {
    bar = BLADE_JOIN_COMBAT;
  }
  else {
    bar = finiteNumberOr(brainState.infilBar);
  }
  for (const skill of COMBAT_SKILLS) {
    if (finiteNumberOr(valueOrIfFalsy(world.player.skills, {})[skill]) < bar) {
      asks.push({
        kind: "stat",
        id: `stat:${skill}`,
        name: skill,
        to: bar,
        hoursSaved: 1,
      });
    }
  }
  // the blade route, from the join: every body refills the counts
  if (step.route === "blade" && bladeSystemOf(world).present) {
    asks.push({
      kind: "blade",
      id: "blade:infiltrate",
      action: "infiltrate",
      slots: 8,
      hoursSaved: 2,
    });
  }
  return asks;
}

/** The slot's target, then repTargets' others, one per faction. On PILL, LEVEL and MAZE also NeuroFlux's rep where the door is open:
 * the idle cash donates for the levels it buys (rules.js neurofluxTarget prices them from cash above the reserve). */
export function allTargets(step, world, brainState, target) {
  let nfg = null;
  if (["PILL", "LEVEL", "MAZE"].includes(step.name)) {
    nfg = neurofluxTarget(step, world, brainState.augs);
  }
  const others = repTargets(step, world, brainState.augs);
  let nfgEntry = null;
  if (nfg && repToUnlockDonations(world, nfg.faction) === null) {
    nfgEntry = nfg;
  }
  const candidates = [target, ...others, nfgEntry];
  // keep the first entry of each faction
  const result = [];
  for (let i = 0; i < candidates.length; i++) {
    const entry = candidates[i];
    if (!entry) {
      continue;
    }
    const firstIndex = candidates.findIndex((other) => other && other.faction === entry.faction);
    if (firstIndex === i) {
      result.push(entry);
    }
  }
  return result;
}

/** The corp's bribe asks (rules.js bribeToAsk): bribeBatch's rep at each faction, each at most half the corp's funds. */
function bribeAsk(step, world, table, target) {
  const shelfTargets = bribeBatch(step, world, table, target).targets;
  const bribes = shelfTargets.map((shelfTarget) => bribeToAsk(world, shelfTarget)).filter(Boolean);
  return bribes.map((offer) => ({
    kind: "bribe",
    id: `bribe:${offer.faction}`,
    faction: offer.faction,
    repNeeded: offer.money / BRIBE_PER_REP,
    since: valueOrIfMissing(valueOrIfFalsy(world.time, {}).lastAugReset, null),
  }));
}

/** How many items of the list have this name. */
function countNamed(items, name) {
  return items.filter((item) => item.name === name).length;
}

/** What a bribe buys (one large batch, not an install an aug; rep costs the corp $1e9 a point): the batch
 * the bank buys when the rep of the target's faction and of the NeuroFlux seller is no limit. The seller: the joined, bribable
 * faction that sells NeuroFlux with the most rep, then favor (a gang's faction never sells it, GAME FactionHelpers.tsx:185).
 * Each item goes to the first of the two that sells it. The Red Pill's joined, bribable seller while the pill is not ours asks
 * first, for the pill alone: money-bought rep goes to the win's gate first (repTargets' least-rep-left order would put it
 * last, GAME FactionHelpers.tsx:187; the slot and the sleeves keep that order, and the other items stay with the faction
 * the slot works). -> {targets: per faction, its rep raised to its items' highest ask;
 * lifts: that batch holds more of some item than `batch`, the batch the rep in hand buys}. step: the batch's step. */
export function bribeBatch(step, world, table, target, batch = null) {
  const rows = valueOrIfFalsy(world.factions, {});
  let nfgRow = table;
  if (table) {
    nfgRow = table[AUGS.NEUROFLUX];
  }
  const redPill = AUGS.RED_PILL;

  // the joined, bribable NeuroFlux sellers, most rep first, then most favor
  const sellers = Object.entries(rows).filter(([faction, row]) => {
    return row.joined === true && isBribable(faction) && factionSells(world, faction, nfgRow, AUGS.NEUROFLUX);
  });
  sellers.sort(([, firstRow], [, secondRow]) => {
    const byRep = finiteNumberOr(secondRow.rep) - finiteNumberOr(firstRow.rep);
    if (byRep) {
      return byRep;
    }
    return finiteNumberOr(secondRow.favor) - finiteNumberOr(firstRow.favor);
  });
  let seller;
  if (sellers.length > 0) {
    seller = sellers[0][0];
  }

  const ours = [...installedNames(world), ...queuedNames(world)].includes(redPill);
  // Daedalus aside, as in rules.js shelves: it sells the pill on every node, and its PILL step targets it already
  let pillSeller;
  if (table && table[redPill] && !ours) {
    pillSeller = Object.keys(rows).find((faction) => {
      if (faction === DAEDALUS || rows[faction].joined !== true) {
        return false;
      }
      return isBribable(faction) && factionSells(world, faction, table[redPill], redPill);
    });
  }

  let targetFaction;
  if (target) {
    targetFaction = target.faction;
  }
  let nfgSeller;
  if (nfgRow) {
    nfgSeller = seller;
  }
  const uniqueFactions = [...new Set([pillSeller, targetFaction, nfgSeller])];
  const factionList = uniqueFactions.filter((faction) => faction && rows[faction]);
  if (!table || !factionList.length) {
    return { targets: [], lifts: false };
  }

  // the batch when these factions' rep is no limit
  const unlimitedRows = { ...rows };
  for (const faction of factionList) {
    unlimitedRows[faction] = { ...rows[faction], rep: Infinity };
  }
  const freeItems = augBatch({ ...world, factions: unlimitedRows }, step, table).items;

  const rest = [...factionList.filter((faction) => faction !== pillSeller), pillSeller]; // the pill's seller takes another item only when neither of the two sells it
  function sellerOf(item) {
    if (item.name === redPill && pillSeller) {
      return pillSeller;
    }
    return rest.find((faction) => faction && factionSells(world, faction, table[item.name], item.name));
  }

  let targetFactionName;
  if (target !== null && target !== undefined) {
    targetFactionName = target.faction;
  }
  const targets = factionList.map((faction) => {
    let targetRep = 0;
    if (faction === targetFactionName) {
      targetRep = target.rep;
    }
    const itsItems = freeItems.filter((item) => !item.queued && sellerOf(item) === faction);
    const itemReps = itsItems.map((item) => {
      if (item.rep === null || item.rep === undefined) {
        return augRepCost(world, item.name, table[item.name]);
      }
      return item.rep;
    });
    return { faction, rep: Math.max(targetRep, ...itemReps) };
  });

  let lifts = false;
  if (batch) {
    lifts = freeItems.some((item) => sellerOf(item) && countNamed(freeItems, item.name) > countNamed(batch.items, item.name));
  }
  return { targets, lifts };
}

/** An install waits on a bribe (rules.js installRule pass.bribing): the bribe lifts the batch (a name or NeuroFlux levels),
 * half the corp's funds pay each owed faction's whole shortfall (one pass, as corpBribe asks; a faction whose gap cash's
 * gift pays this pass owes none, rules.js cashPaysGap), and the corp granted an owed ask last pass (its report's answer: a
 * refusal, no room, a private corp or a faction that takes no bribe ends the wait; a new ask not answered yet holds while
 * the other one lands). */
export function waitsOnBribe(step, world, table, target, batch) {
  const shelf = bribeBatch(step, world, table, target, batch);
  const answers = valueOrIfFalsy(lobeStateOrEmpty(world, "corp").answers, []);
  const owed = shelf.targets.filter((entry) => entry.rep > finiteNumberOr(world.factions[entry.faction].rep) && !cashPaysGap(world, entry));
  if (!shelf.lifts) {
    return false;
  }
  function corpPays(entry) {
    const offer = valueOrIfFalsy(corpBribe(world, entry), {});
    return finiteNumberOr(offer.money) >= (entry.rep - finiteNumberOr(world.factions[entry.faction].rep)) * BRIBE_PER_REP;
  }
  const corpPaysAll = owed.every(corpPays);
  if (!corpPaysAll) {
    return false;
  }
  return owed.some((entry) => answers.some((answer) => answer.id === `bribe:${entry.faction}` && answer.granted === true));
}
