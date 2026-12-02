// brain/jobs.js: the player's hands. One screen or Singularity job a pass, taken from a fixed
// priority list; the brain's drone runs; each done folded back. HANDS (YOURS) and the SF -1 page run hold every job.
// The path: the Singularity child when SF4 (or BN4) is held and it fits home's free RAM, else the screen lobe's page.
// One job leaves a pass, the first in order whose path is free.

import { runDrone, sendJob } from "/brain/lobes.js";
import { ROW_BY_FILE, rowGb } from "/plan/place.js";
import { AUGS, TRAVEL_PRICE, TECH_VENDORS, BACKDOOR_FACTIONS, COMBAT_SKILLS, GYM_TYPES, workTypes, realAugs } from "/core/names.js";
import { homeRamPrice, homeCorePrice } from "/core/formulas.js";
import {
  repTarget, gangFaction, namedPurchase, casinoDue, CASINO_STAKE, shouldFoundCorp, shopList, inviteTrip, incomeOf, corpDue, CORP_FOUNDING_COST,
  factionSells, isWantedAug, bankTotal, shouldDonate,
} from "/brain/rules.js";
import {
  nextAccessBuy,
  accessPays,
  rebuyJob,
  freeCash,
  freeCashInHand,
  bookRides,
  cloudBuyFromHand,
  cloudPaybackSeconds,
  cloudStep,
  paysBack,
  paysIn,
  ramIsIdle,
  homePays,
  homePaybackSeconds,
  PAYBACK_SECONDS,
} from "/brain/market.js";
import { covenantWait, pickGraft, combatGymSeconds, weakestCombatStat, infiltrationGymBar, COVENANT_STEP, CLIMB_LEGS } from "/brain/covenant.js";
import { cashOf, systemsOf, hasBitNodeSystem, sourceFileLevel, bitNodeFacts, lobeState, stanekAction, installedNames, queuedNames, waitsOnLevel, CASINO_CAP, OPEN_HOME_GB } from "/brain/steps.js";
import { bestWorkType } from "/lobe/sleeve/rates.js";
import { giftSize, routeBoard } from "/plan/stanek/board.js";
import { GANG_FACTIONS } from "/plan/gang/formulas.js"; // the gang factions, the combat ones first
import { exploitRunHoldsScreen } from "/brain/exploits.js";
import { spacingMs, LOCATIONS } from "/plan/infil/targets.js";
import { numberOrZero, valueOrIfFalsy, valueOrIfMissing } from "/core/helpers.js";

export const JOB_DEADLINE_MS = 120000; // a job's deadline, unless its data asks more (maxMs)
const BACKDOOR_MS = 600e3; // a backdoor's: the install takes hackTime / 4 (Singularity.ts installBackdoor), past 200 s on the late servers
const INFIL_MS = 240000; // an infiltration's: the verb's own run cap (screen-cfg.js infilRunMaxMs) plus a trip and the walk
const PAGE_FRESH_MS = 15000; // the stock lobe reports each market tick (6 s): its page schedule is good for two
const INFIL_LEVELS = Math.max(...LOCATIONS.map((location) => location.levels)); // the longest run's floors (NWO, 50)
const RETRY_MS = 30000; // a job not answered or refused goes again after this, doubling each send to RETRY_MAX_MS
const RETRY_MAX_MS = 600e3; // a job that keeps failing (a lost page, a fault) leaves the screen to the others
const READ_MS = { sing: 15000, page: 120000 }; // rep and queue reads (screen-queue singReadMs, readMs)
const SOLVE_RETRY_MS = 30 * 60e3; // a contract tried is left this long
// GAME FactionInfo.tsx:497-551: joining a city faction bans the other sides' until the next install (Faction.ts:77-85)
const CITY_SIDES = [["Sector-12", "Aevum"], ["Chongqing", "New Tokyo", "Ishima"], ["Volhaven"]];
const BOOSTER_ID = 100; // GAME CotMG/Fragment.ts: ids 100-107 are the boosters (data/os-fragments.txt type 18)
export const BLADE_JOIN_COMBAT = 100; // GAME: Bladeburner joins at 100 in each combat stat
const PAGE_SLACK = 1.001; // the page shows prices at 4 figures: $1.010m read for the 8 GB step's $1,009,744
// GAME Gang/data/Constants.ts:18-26 the gang factions; NetscriptFunctions/Gang.ts:49: NiteSec and The Black Hand form a hacking
// gang, whose respect task scales with territory^1 against a combat gang's territory^2 (Gang/data/tasks.ts, formulas.ts:27):
// about 9x less respect at the start share. The combat ones first
const HACK_GANGS = ["The Black Hand", "NiteSec"];
const SNAKES = { combat: 30, karma: -9 }; // GAME FactionInfo.tsx Slum Snakes: combat 30, $1m, karma -9: the nearest combat gang faction
const GANG_WAIT_S = 1800; // a hacking gang only when the gym needs longer than this for Slum Snakes' combat
// verb -> its Singularity child (drone/sing/<file>.js); a verb not here runs on the page only
const SING = {
  join: "join", work: "work", "class": "class", crime: "crime", buyAugs: "buy", donate: "buy", shop: "shop",
  homeUpgrade: "home", backdoor: "backdoor", read: "read", travel: "travel", graft: "graft", rebuy: "rebuy",
};
// GAME Singularity.ts: these move the player (city, location, terminal server) or may route the page, so they wait while
// a page job is on screen (a move under an infiltration makes it fail)
const MOVES = ["travel", "class", "crime", "work", "backdoor", "graft"];
const CLASS = { city: "Sector-12", venue: "Rothman University", course: "Computer Science" }; // the opening's class
// Spare money buys Intelligence while it does not slow the win. Where it counts (BN5 or SF5, GAME Person.ts:184) the idle slot's class is ZB's Algorithms: every course gives 0.01 int exp a cycle x
// the venue's expMult (ClassWork.tsx:27-52, Formulas.ts calculateClassEarnings), ZB 4 against Rothman's 2, and 8x the
// hacking exp; its $1,600/s (320 x costMult 5, Formulas.ts:104) only once the income is INT_TUITION_X that.
// In Volhaven ZB stays, whatever the income (Rothman is a $200k trip away). An install moves us to Sector-12.
const INT_CLASS = { city: "Volhaven", venue: "ZB Institute of Technology", course: "Algorithms" };
const INT_TUITION_X = 100;
const INT_TUITION = 1600;

/** GAME: Singularity in BN4 or with SF4. */
export function hasSingularity(world) {
  return hasBitNodeSystem(world, 4);
}

/** Home's free RAM for a drone: less what the placement holds there for others (plan/place.js homeHeldGb, os-brain.js). */
export function homeFreeGb(world) {
  const totalGb = numberOrZero(world.net.homeGb);
  const usedGb = numberOrZero(world.net.homeUsedGb);
  const heldGb = numberOrZero(world.net.homeHeldGb);
  return totalGb - usedGb - heldGb;
}

/** A job's key: its verb and its data, with the amount left out (a gift's sum moves each pass). */
export function jobKey(job) {
  const data = { ...valueOrIfFalsy(job.data, {}), amount: undefined };
  return `${job.commandName}:${JSON.stringify(data)}`;
}

/** The wait after a job's latest send: RETRY_MS doubled for each send after the first, at most RETRY_MAX_MS. */
function retryWaitMs(sendCount) {
  return Math.min(RETRY_MAX_MS, RETRY_MS * 2 ** (sendCount - 1));
}

/** A job key (its verb and target) sent and not yet answered ok (an ok done clears it, recordDone): its next send waits, doubling per send. */
function waits(brain, key, now) {
  const record = brain.sent[key];
  if (!record) {
    return false;
  }
  return now - record.at < retryWaitMs(record.n);
}

/** A job sent at the longest wait, not answered ok there either, and due again. */
function spent(brain, key, now) {
  const record = brain.sent[key];
  if (!record) {
    return false;
  }
  if (!(RETRY_MS * 2 ** (record.n - 1) >= RETRY_MAX_MS)) {
    return false;
  }
  return !waits(brain, key, now);
}

/** Stamp a send. Keys past twice the longest retry are dropped: a key still wanted was sent again before that. */
function markSent(brain, key, now) {
  for (const [oldKey, record] of Object.entries(brain.sent)) {
    if (now - record.at > 2 * RETRY_MAX_MS) {
      delete brain.sent[oldKey];
    }
  }
  const previous = valueOrIfFalsy(brain.sent[key], {});
  const sendCount = valueOrIfFalsy(previous.n, 0) + 1;
  brain.sent[key] = { at: now, n: sendCount };
}

/** The Eye's backoff line: each job sent more than once with no ok done, waiting [commandName, sends, seconds to the next send]. */
export function backoffRows(brain, now) {
  const lines = [];
  for (const [key, record] of Object.entries(valueOrIfFalsy(brain.sent, {}))) {
    if (!(record.n > 1 && waits(brain, key, now))) {
      continue;
    }
    const cmd = key.slice(0, key.indexOf(":"));
    const secondsLeft = Math.round((record.at + retryWaitMs(record.n) - now) / 1000);
    lines.push([cmd, record.n, secondsLeft]);
  }
  return lines;
}

/** A drone with this tag runs now. */
function tagBusy(brain, tag) {
  return Object.values(brain.lobeTable.drones).some((drone) => drone.tag === tag);
}

/** The screen lobe runs, has spoken, and holds no job. */
function pageFree(brain) {
  const screenRow = brain.lobeTable.rows.screen;
  if (!screenRow || !screenRow.pid || !screenRow.upAt) {
    return false;
  }
  return Object.keys(screenRow.jobs).length === 0;
}

/** The jobs the screen lobe holds now ({} with no screen row). */
function screenJobs(brain) {
  const screenRow = valueOrIfFalsy(brain.lobeTable.rows.screen, {});
  return valueOrIfFalsy(screenRow.jobs, {});
}

/** The home upgrade goes on the page, from a city with no tech vendor: travel to Sector-12 first. */
function vendorAway(world) {
  const childGb = singularityChildGb(world, "homeUpgrade");
  const childFits = childGb !== null && childGb <= homeFreeGb(world);
  if (childFits) {
    return false;
  }
  const vendors = valueOrIfFalsy(TECH_VENDORS[world.player.city], [1]);
  return vendors.length === 0;
}

/** The next home step `cash` covers as a job (RAM, then a core with `cores`: the install stage, capped at all the cash, as a
 * wrong core count is the game's to refuse), or null; from a city with no tech vendor the trip to Sector-12 first. */
export function nextHomeUpgrade(world, cash, cores = false) {
  const ramPrice = Math.round(homeRamPrice(world.net.homeGb, world.node.mults));
  let corePrice = Infinity;
  if (cores) {
    let coreCount = Number(world.net.homeCores);
    if (!coreCount) {
      coreCount = 1;
    }
    corePrice = homeCorePrice(coreCount);
  }
  let upgrade = null;
  if (ramPrice <= cash) {
    upgrade = { kind: "ram", price: ramPrice };
  }
  else if (corePrice <= cash) {
    upgrade = { kind: "cores", price: corePrice };
  }
  if (!upgrade) {
    return null;
  }
  if (vendorAway(world)) {
    if (cash >= TRAVEL_PRICE) {
      return { commandName: "travel", data: { city: "Sector-12" } };
    }
    return null;
  }
  let maxCost = upgrade.price * PAGE_SLACK;
  if (cores) {
    maxCost = cash;
  }
  const data = {
    kind: upgrade.kind,
    steps: 1,
    maxCost,
    prices: [upgrade.price],
  };
  return { commandName: "homeUpgrade", data };
}

/** HANDS: a human holds the screen; the SF -1 click's page run holds it too. */
export function screenHeld(brain) {
  if (brain.switches.hands === true) {
    return true;
  }
  return exploitRunHoldsScreen(brain);
}

/** GB of the Singularity child for a verb here, or null (no SF4, no child). */
export function singularityChildGb(world, cmd) {
  if (!SING[cmd]) {
    return null;
  }
  if (!hasSingularity(world)) {
    return null;
  }
  const file = `drone/sing/${SING[cmd]}.js`;
  return rowGb(ROW_BY_FILE[file], sourceFileLevel(world, 4), world.node.bitNodeNumber);
}

/** The host for a verb's Singularity child: the first with room for it (hostsWithRoomFor: home, then the drone host), or null. */
export function singularityChildHost(brain, world, cmd) {
  if (singularityChildGb(world, cmd) === null) {
    return null;
  }
  const hosts = hostsWithRoomFor(brain, world, `drone/sing/${SING[cmd]}.js`);
  return valueOrIfFalsy(hosts[0], null);
}

/** The path a job {commandName, data} would take now: "sing" (its child has a host, singularityChildHost), "page" (the screen is free), or null. */
function pathOf(brain, world, job, now) {
  if (screenHeld(brain) || waits(brain, jobKey(job), now)) {
    return null;
  }
  if (!singularityChildHost(brain, world, job.commandName)) {
    if (pageFree(brain)) {
      return "page";
    }
    return null;
  }
  const onScreen = Object.keys(screenJobs(brain)).length > 0;
  if (tagBusy(brain, job.commandName)) {
    return null;
  }
  if (MOVES.includes(job.commandName) && onScreen) {
    return null;
  }
  return "sing";
}

/** A job of this verb is on its way: its drone runs, or the screen holds it. */
export function jobInFlight(brain, cmd) {
  if (tagBusy(brain, cmd)) {
    return true;
  }
  return Object.values(screenJobs(brain)).some((screenJob) => screenJob.commandName === cmd);
}

/** Send one job {commandName, data} on the path that fits; -> true when it went. */
export function sendOneJob(ns, brain, world, job, now) {
  const path = pathOf(brain, world, job, now);
  if (!path) {
    return false;
  }
  const deadlineMs = Math.max(JOB_DEADLINE_MS, numberOrZero(valueOrIfFalsy(job.data, {}).maxMs));
  let ok = false;
  if (path === "sing") {
    const file = `drone/sing/${SING[job.commandName]}.js`;
    const host = singularityChildHost(brain, world, job.commandName);
    const droneArgs = [JSON.stringify(valueOrIfFalsy(job.data, {}))];
    const result = runDrone(ns, brain.lobeTable, file, host, droneArgs, now, deadlineMs, job.commandName);
    if (result.pid) {
      brain.lobeTable.drones[result.id].data = job.data; // the done's fold reads what was asked, as a page job's record holds it
    } else {
      noStart(brain, file, [host]);
    }
    ok = Boolean(result.pid);
  } else {
    const sentJob = sendJob(ns, brain.lobeTable, "screen", job.commandName, valueOrIfFalsy(job.data, {}), now, deadlineMs);
    ok = Boolean(sentJob.id);
  }
  if (ok || path === "sing") {
    markSent(brain, jobKey(job), now); // a child the game did not start goes again at the retry
  }
  return ok;
}

/** The log line for a drone the game did not start (exec gave pid 0). */
function noStart(brain, file, hosts) {
  if (brain.log !== null && brain.log !== undefined) {
    brain.log.info(`drone ${file} did not start on ${hosts.join(", ")}: it goes again at the retry`);
  }
}

/** The hosts with room for the drone file: home, then the drone host (the one thrall with the drone files). */
export function hostsWithRoomFor(brain, world, file) {
  const gb = valueOrIfFalsy(rowGb(ROW_BY_FILE[file], sourceFileLevel(world, 4), world.node.bitNodeNumber), 0);
  let droneHost = null;
  if (brain.place) {
    droneHost = brain.place.droneHost;
  }
  const hostsWithRoom = [];
  for (const host of ["home", droneHost]) {
    if (host === "home") {
      if (homeFreeGb(world) >= gb) {
        hostsWithRoom.push(host);
      }
      continue;
    }
    if (!host) {
      continue;
    }
    const row = valueOrIfFalsy(world.net.hosts, []).find((server) => server.name === host);
    if (row && row.maxGb - valueOrIfFalsy(row.usedGb, 0) >= gb) {
      hostsWithRoom.push(host);
    }
  }
  return hostsWithRoom;
}

/** Run a drone on the first host with room for it (hostsWithRoomFor). -> pid. */
export function runOnFreeHost(ns, brain, world, file, args, tag, now) {
  if (tagBusy(brain, tag) || waits(brain, jobKey({ commandName: tag, data: args }), now)) {
    return 0;
  }
  const hosts = hostsWithRoomFor(brain, world, file);
  for (const host of hosts) {
    const result = runDrone(ns, brain.lobeTable, file, host, args, now, JOB_DEADLINE_MS, tag);
    if (result.pid) {
      markSent(brain, jobKey({ commandName: tag, data: args }), now); // a refused run goes again at the retry, not each pass
      brain.lobeTable.drones[result.id].data = args;
      return result.pid;
    }
  }
  if (hosts.length) { // no host started it: it goes again at the retry, not each pass
    markSent(brain, jobKey({ commandName: tag, data: args }), now);
    noStart(brain, file, hosts);
  }
  return 0;
}

/** Hops from home to `host` along the crawl's parents (the terminal connects to a neighbour only). */
export function hopsTo(world, host) {
  const hostsByName = new Map(valueOrIfFalsy(world.net.hosts, []).map((server) => [server.name, server]));
  const hops = [];
  let at = host;
  while (at && at !== "home" && hops.length < 64) {
    hops.unshift(at);
    const row = valueOrIfFalsy(hostsByName.get(at), {});
    at = row.parent;
  }
  return hops;
}

// ---- the wants, in fixed priority ---------------------------------------------------------------

/** The class job that trains one combat skill at the Powerhouse Gym. */
function gymJob(skill) {
  return { commandName: "class", data: { city: "Sector-12", venue: "Powerhouse Gym", course: GYM_TYPES[skill] } };
}

/** The work type the player takes at `faction`: hacking while the step waits on a hacking level (only hacking work
 * pays 2 hacking exp a cycle, Work/Formulas.ts:39-56), else the offered type with the most rep a second (reputation.ts,
 * lobe/sleeve/rates.js bestWorkType). Focus scales every type alike (FactionWork.tsx:38-41), so it does not change the pick. */
function playerWorkType(step, world, faction) {
  const offered = workTypes(faction);
  if (offered.length === 0) {
    return "hacking";
  }
  if (offered.includes("hacking") && waitsOnLevel(step, world)) {
    return "hacking";
  }
  const best = bestWorkType(world.player, 0, 1, offered, [], world.node.ownedSourceFiles[15]);
  if (best.type) {
    return best.type;
  }
  return offered[0];
}

/** The work slot as a job: the gym first while a Bladeburner join waits on combat stats, or the WAIT SLEEVES hold on The Covenant's combat bar
 * (a climb leg while no graft runs: the lowest stat); on the blade route none (the lobe takes the slot, want.act run); the infiltration gym
 * leg (infilBar, covenant.js infiltrationGymBar); faction work for the target; crime for the gang's karma; else a hacking class.
 * workKey: the job the slot runs (S.workKey); the gym stat in it stays the weakest until another is clearly lower. */
export function workSlotJob(step, world, target, wait = null, infilBar = 0, workKey = null) {
  const heldSkill = valueOrIfFalsy(COMBAT_SKILLS.find((skill) => jobKey(gymJob(skill)) === workKey), null);
  if (CLIMB_LEGS.includes(wait)) {
    return gymJob(weakestCombatStat(world, heldSkill));
  }
  let skills = {};
  if (world.player && world.player.skills) {
    skills = world.player.skills;
  }
  const lowSkill = COMBAT_SKILLS.find((skill) => numberOrZero(skills[skill]) < BLADE_JOIN_COMBAT);
  if (step.route === "blade" && !world.systems.blade.present && lowSkill) {
    return gymJob(lowSkill);
  }
  const snakes = slumSnakesNeeds(world); // the gang waits for Slum Snakes' combat: the gym first, as for the blade join
  if (snakes && snakes.low) {
    return gymJob(snakes.low);
  }
  if (step.route === "blade") {
    return null;
  }
  if (infilBar > 0) {
    return gymJob(weakestCombatStat(world, heldSkill)); // the infiltration gym leg (covenant.js infiltrationGymBar), priced against the faction work
  }
  // GAME Singularity.ts:809: the gang's faction takes no work (respect earns its rep)
  if (target && target.faction !== gangFaction(world)) {
    return { commandName: "work", data: { faction: target.faction, type: playerWorkType(step, world, target.faction), focus: false } };
  }
  if (snakes && snakes.karma !== null) {
    return { commandName: "crime", data: { name: "Homicide", focus: false } }; // homicide for karma
  }
  let useZb = world.player.city === INT_CLASS.city;
  if (!useZb) {
    useZb = incomeOf(world) >= INT_TUITION_X * INT_TUITION;
  }
  let classData = CLASS;
  if (hasBitNodeSystem(world, 5) && useZb) {
    classData = INT_CLASS;
  }
  return { commandName: "class", data: classData };
}

/** Faction `faction` sells an aug the step wants that we neither hold nor queue (NeuroFlux aside). */
export function sellsWantedAug(step, world, table, faction, held) {
  if (held === undefined) {
    held = new Set([...installedNames(world), ...queuedNames(world)]);
  }
  for (const [name, aug] of Object.entries(valueOrIfFalsy(table, {}))) {
    if (name === AUGS.NEUROFLUX) {
      continue;
    }
    if (held.has(name)) {
      continue;
    }
    if (!factionSells(world, faction, aug, name)) {
      continue;
    }
    if (!isWantedAug(aug, name, step, world)) {
      continue;
    }
    return true;
  }
  return false;
}

/** The city factions we do not join now: we join those that sellsWantedAug on the first side (CITY_SIDES' order) where one does,
 * so a side whose wanted augs are all held gives way to the next after an install. */
function refusedCities(step, world, table) {
  let chosenSide = [];
  for (const side of CITY_SIDES) {
    if (side.some((faction) => sellsWantedAug(step, world, table, faction))) {
      chosenSide = side;
      break;
    }
  }
  const refused = [];
  for (const faction of CITY_SIDES.flat()) {
    if (!chosenSide.includes(faction)) {
      refused.push(faction);
    }
    else if (!sellsWantedAug(step, world, table, faction)) {
      refused.push(faction);
    }
  }
  return refused;
}

/** We joined a combat gang faction (one not in HACK_GANGS). */
function joinedCombatGang(joined) {
  return GANG_FACTIONS.some((faction) => !HACK_GANGS.includes(faction) && joined.includes(faction));
}

/** The gang may be created now (BN2 forms it with no karma) with no combat gang faction joined, and the gym reaches Slum
 * Snakes' combat within GANG_WAIT_S: its legs {karma: -9 while short else null, low: a combat stat under 30 or null}; else null
 * (a hacking gang faction may then form the gang). */
export function slumSnakesNeeds(world) {
  const player = valueOrIfFalsy(world.player, {});
  const skills = valueOrIfFalsy(player.skills, {});
  const joined = valueOrIfFalsy(player.joinedFactions, []);
  if (!systemsOf(world).gang) {
    return null;
  }
  if (valueOrIfFalsy(world.systems.gang, {}).present) {
    return null;
  }
  if (joinedCombatGang(joined)) {
    return null;
  }
  if (combatGymSeconds(world, {}, 1, false, SNAKES.combat) > GANG_WAIT_S) {
    return null;
  }
  let karma = null;
  if (numberOrZero(player.karma) > SNAKES.karma) {
    karma = SNAKES.karma;
  }
  const low = valueOrIfFalsy(COMBAT_SKILLS.find((skill) => numberOrZero(skills[skill]) < SNAKES.combat), null);
  return { karma, low };
}

/** The joined faction that forms the gang: a combat one first; a hacking one only while slumSnakesNeeds is null. */
export function gangFormingFaction(world) {
  for (const faction of GANG_FACTIONS) {
    const joined = valueOrIfFalsy(world.player.joinedFactions, []);
    if (!joined.includes(faction)) {
      continue;
    }
    if (!HACK_GANGS.includes(faction)) {
      return faction;
    }
    if (!slumSnakesNeeds(world)) {
      return faction;
    }
  }
  return undefined;
}

/** The rep, queue and work read. */
export function readFactionsJob(world) {
  const names = valueOrIfFalsy(world.player.joinedFactions, []).slice(0, 40);
  return { commandName: "read", data: { what: ["factions", "queue", "work"], names } };
}

/** The donation to give, or null: the faction lobe's first offer that rules.js shouldDonate passes on `free` cash, with `under`
 * raised into cash in hand beside it. */
export function donationToGive(world, free, tradeRepPerS = null, under = 0) {
  const factionState = valueOrIfFalsy(lobeState(world, "faction"), {});
  const offers = valueOrIfFalsy(factionState.donations, []);
  const gift = offers.find((offer) => shouldDonate(world, offer, free, tradeRepPerS, under));
  return valueOrIfFalsy(gift, null);
}

/** The fee hold's cash legs (infiltration sales, the gym leg) give way to rep work for the target when that ends the cycle
 * sooner. The base is the income less the sales its tracker holds (lobe/hgw.js infilPerS). Rep work founds at the base
 * and climbs at the slot's rate plus the trades; the cash legs found at the base plus the runs' sales rate, climbing at
 * the slot's rate only (none while the gym leg holds the slot), then at the full rate.
 * No target, its rep met, no income or rep rate measured, or both plans unbounded: the cash legs. */
function feeRepFirst(world, target, brain, tradeRate, repLeft) {
  let slotRate = 0;
  if (target) {
    const factionState = valueOrIfFalsy(lobeState(world, "faction"), {});
    const rates = valueOrIfFalsy(factionState.rates, {});
    slotRate = Number(rates[target.faction]) / 3600;
    if (!slotRate) {
      slotRate = 0;
    }
  }
  const repRate = slotRate + numberOrZero(tradeRate);
  const income = numberOrZero(incomeOf(world));
  const feeGap = Math.max(0, CORP_FOUNDING_COST - bankTotal(world));
  if (!(repLeft > 0 && Number.isFinite(repLeft) && repRate > 0 && income > 0)) {
    return false;
  }
  const hgwState = valueOrIfFalsy(lobeState(world, "hgw"), {});
  const baseIncome = Math.max(0, income - numberOrZero(hgwState.infilPerS));
  // the seconds the cash legs take to found the fee (0 with no gap)
  let cashFoundS = feeGap;
  if (feeGap) {
    cashFoundS = feeGap / (baseIncome + numberOrZero(brain.infilMoneyPerS));
  }
  let cashSlotRate = slotRate;
  if (infiltrationGymBar(world, target, brain) > 0) {
    cashSlotRate = 0;
  }
  // the seconds rep work takes to found the fee (0 with no gap)
  let repFoundS = feeGap;
  if (feeGap) {
    repFoundS = feeGap / baseIncome;
  }
  const repPlanS = Math.max(repFoundS, repLeft / repRate);
  const cashPlanS = cashFoundS + Math.max(0, repLeft - cashSlotRate * cashFoundS) / repRate;
  return repPlanS < cashPlanS;
}

/** The infiltration run's request this pass ({kind: "money"} or {kind: "rep", faction}, or null) and the Eye's line for it.
 * tradeRate: the rep a second a run trades (null while INFIL is off). */
export function infiltrationRequest(step, world, brain, target, buy, tradeRate) {
  let nodeMults = {};
  if (world.node && world.node.mults) {
    nodeMults = world.node.mults;
  }
  const pays = Number(valueOrIfMissing(nodeMults.InfiltrationMoney, 1)) > 0; // GAME BitNode.tsx:777: BN8 sells for $0
  // money while the named buy is short; first while the corp fee is armed or in reach (rules.js corpDue: cash fills the fee or the
  // RAM that arms it) unless rep work for the target ends the cycle sooner (feeRepFirst); for the aug batch (its names' rep met)
  // unless the target's rep comes sooner at the measured rates than the money at infiltration's plus the income; for a noGain
  // hold (DAEDALUS); else a sale: an idle run is a loss
  let money = null;
  if (buy && cashOf(world) < buy.cost && pays) {
    money = { kind: "money" };
  }
  let repLeft = Infinity;
  if (target) {
    const factionRow = valueOrIfFalsy(valueOrIfFalsy(world.factions, {})[target.faction], {});
    repLeft = target.rep - numberOrZero(factionRow.rep);
  }
  let feeHeld = false;
  if (pays && corpDue(step, world, 2) && cashOf(world) < CORP_FOUNDING_COST) {
    feeHeld = true;
  }
  let feeRep = false;
  if (feeHeld) {
    feeRep = feeRepFirst(world, target, brain, tradeRate, repLeft); // the hold's slot and runs work the target's rep
  }
  const fee = feeHeld && !feeRep;
  let repSooner = false;
  if (money && tradeRate > 0 && brain.infilMoneyPerS > 0 && repLeft > 0) {
    const repSeconds = repLeft / tradeRate;
    const cashGap = buy.cost - cashOf(world);
    const moneyRate = brain.infilMoneyPerS + valueOrIfFalsy(incomeOf(world), 0);
    if (repSeconds < cashGap / moneyRate) {
      repSooner = true;
    }
  }
  let sale = false;
  if (!feeRep && money && (buy.noGain || (buy.what === "aug batch" && !repSooner))) {
    sale = true;
  }
  let ask = false;
  if (fee) {
    ask = { kind: "money" };
  }
  else if (sale) {
    ask = money;
  }
  else if (target) {
    ask = { kind: "rep", faction: target.faction };
  }
  else if (pays) {
    ask = { kind: "money" };
  }
  let what = false;
  if (ask) {
    if (ask.kind === "rep") {
      what = `rep for ${ask.faction}`;
    } else {
      let moneyFor = "step's spending";
      if (fee) {
        moneyFor = "corporation fee";
      }
      else if (money) {
        moneyFor = buy.what;
      }
      what = `money for the ${moneyFor}`;
    }
  }
  return { ask, what };
}

/** The wants this pass, highest first: settings, the 4S page read, read, casino, shop, home RAM, join, backdoor, donate, slot, infiltrate.
 * plan: the pass's {wait, buy} (os-brain.js; absent, computed here). */
export function wants(step, world, reserve, brain, now, target = repTarget(step, world, brain.augs), plan = {}) {
  let wait = plan.wait;
  if (wait === undefined) {
    wait = covenantWait(world, brain.switches.waitSleeves === true, brain.augs, brain.covenantReading);
  }
  let buy = plan.buy;
  if (buy === undefined) {
    buy = namedPurchase(step, world, brain.augs);
  }
  const list = [];
  function addJob(cmd, data) {
    list.push({ commandName: cmd, data });
  }
  // a want in a city: it goes there, else the trip when `fare` allows (the casino needs its stake, the rest the fare)
  function addInCity(job, city, fare) {
    if (!city || world.player.city === city) {
      list.push(job);
    }
    else if (fare) {
      addJob("travel", { city });
    }
  }
  // a fare is its job's cost: no reserve holds it, only S.due's cash
  const canFly = freeCashInHand(world, 0, brain.due) >= TRAVEL_PRICE;
  const free = freeCash(world, reserve);
  if (!brain.settingsOk) {
    addJob("settings", {});
  }
  // the 4S page read the stock lobe asks for (its state.page; orders.js hands the read on): before all else, as each tick
  // of delay costs 2% of its gain; not again while a read newer than the lobe's last tick is on its way to it. Only a live
  // report's: the schedule of a lobe that is away or stuck would hold every infiltration run below
  const stockReport = valueOrIfFalsy(world.reports, {})["stock"];
  let page = null;
  if (stockReport && !(stockReport.age > PAGE_FRESH_MS)) {
    page = valueOrIfFalsy(stockReport.state, {}).page;
  }
  if (page && page.want) {
    const lastPageAt = numberOrZero(valueOrIfFalsy(brain.page, {}).at);
    if (!(lastPageAt >= page.at)) {
      addJob("stockPage", {});
    }
  }
  let readEveryMs = READ_MS.page;
  if (singularityChildHost(brain, world, "read")) {
    readEveryMs = READ_MS.sing;
  }
  if (now - valueOrIfFalsy(brain.readAt, 0) >= readEveryMs) {
    list.push(readFactionsJob(world));
  }
  // any step, after every install: the bankroll is spent on nothing else (the reserve holds all the cash, rules.js holds)
  const gamble = casinoDue(world);
  if (gamble) {
    addInCity({ commandName: "casino", data: { stopAtWon: CASINO_CAP } }, "Aevum", cashOf(world) >= CASINO_STAKE);
  }
  const items = shopList(step, world).items;
  if (items.length) {
    addJob("shop", { items });
  }
  // BN8: home RAM only inside an install, never here
  let home = null;
  if (!gamble && !bitNodeFacts(world).market) {
    home = homeJob(world, free, reserve, step);
  }
  if (home) {
    list.push(home);
  }
  const refused = refusedCities(step, world, brain.augs);
  for (const [faction, row] of Object.entries(valueOrIfFalsy(world.factions, {}))) {
    if (row && row.invited === true && row.joined !== true && !refused.includes(faction)) {
      addJob("join", { faction });
    }
  }
  for (const host of valueOrIfFalsy(world.net.hosts, [])) {
    const faction = BACKDOOR_FACTIONS[host.name];
    if (!faction) {
      continue;
    }
    const factions = world.factions;
    if (factions && factions[faction] && factions[faction].joined === true) {
      continue; // already a member
    }
    if (!host.rooted || host.backdoor === true) {
      continue;
    }
    if (!(host.hackingNeeded <= numberOrZero(world.player.skills.hacking))) {
      continue;
    }
    addJob("backdoor", { host: host.name, path: hopsTo(world, host.name), maxMs: BACKDOOR_MS });
  }
  // a donation offer for any target (orders.js sends them all): whole, from free cash, worth more than the rep source (donationToGive)
  let tradeRate = null; // the rep a second infiltration trades
  if (brain.switches.infilAuto !== false) {
    tradeRate = brain.infilRepPerS;
  }
  const gift = donationToGive(world, free, tradeRate); // BN8: bookRaise sells the reserve and the gift, so the gift is free cash once it lands
  if (gift) {
    addJob("donate", { faction: gift.donateTo, amount: gift.money });
  }
  // an invite a city gives: the trip, then no new graft and no slot trip until a read shows the invite (one leaving the city
  // before the game's 2 s invite check would undo it). A trip never stops a running job (GAME Person.ts travel: city and money only)
  let trip = null;
  if (!gamble && canFly) {
    trip = inviteTrip(world, brain.factionTable, refused, (faction) => sellsWantedAug(step, world, brain.augs, faction));
  }
  if (trip && trip.city !== world.player.city) {
    addJob("travel", { city: trip.city });
  }
  // a graft takes the slot: on the Singularity path only (no page path); none over a running one (a slot job would cancel it).
  // None on the blade route: the division holds the slot.
  // The WAIT SLEEVES hold grafts on its "graft" leg only, toward The Covenant's bar (no hacking graft takes its gym or cash)
  // none before the first read (S.grafting is memory only: after a brain restart a slot job would cancel the running graft,
  // its price kept, GAME Prestige finishWork). Focused: 25% sooner (GAME focusPenalty); its start opens the Work page (GAME
  // Grafting.ts:88-93), which would end an infiltration, so a graft is a MOVE: it waits while a page job is on screen (pathOf)
  let graftOn = false;
  if (!trip && brain.readAt && !brain.grafting && step.route !== "blade" && (wait === null || wait === "graft")
    && singularityChildHost(brain, world, "graft")) {
    graftOn = true;
  }
  const noGraft = {}; // pickGraft's reason for none: the Eye's grafting line (view.js)
  let graft = null;
  if (graftOn) {
    let graftStep = step;
    if (wait) {
      graftStep = { ...step, name: COVENANT_STEP };
    }
    graft = pickGraft(graftStep, world, brain.augs, target, free, valueOrIfFalsy(tradeRate, 0), noGraft);
  }
  if (graft) {
    brain.graftWhy = null;
  }
  else {
    brain.graftWhy = valueOrIfFalsy(noGraft.why, null);
  }
  if (graft) {
    addJob("graft", {
      aug: graft.aug,
      fly: world.player.city !== "New Tokyo",
      focus: true,
      cost: graft.cost, // cost: the BOUGHT row
    });
  }
  const { ask, what } = infiltrationRequest(step, world, brain, target, buy, tradeRate);
  brain.infilAsk = what; // the Eye's line
  // the slot's and spare sleeves' gym leg
  if (ask && ask.kind === "money" && brain.switches.infilAuto !== false) {
    brain.infilBar = infiltrationGymBar(world, target, brain);
  }
  else {
    brain.infilBar = 0;
  }
  let slot = null;
  if (brain.readAt && !brain.grafting) {
    slot = workSlotJob(step, world, target, wait, brain.infilBar, brain.workKey);
  }
  const slotFare = !gamble && !trip && canFly;
  if (slot && jobKey(slot) !== brain.workKey) {
    addInCity(slot, slot.data.city, slotFare); // no trip for a class that runs
  }
  if (slot && slot.data.city && slot.data.city !== world.player.city) {
    let fareWord = "short";
    if (canFly) {
      fareWord = "paid";
    }
    if (brain.log !== null && brain.log !== undefined) {
      brain.log.decide("slotFare", fareWord, `the trip to ${slot.data.city} costs $200k`);
    }
  }
  // no read stops a screen job: it waits for a free screen (pathOf), then goes first. AUTO (page reads on every node) starts no run that
  // would hold the screen at the next due read, a run as long as the last won run's pace (targets.js spacingMs). PAGE ON holds no run
  let clear = true;
  if (world.pageRead !== "on" && page && page.dueAt) {
    const runLevels = valueOrIfFalsy(brain.infilLevels, INFIL_LEVELS);
    if (now + spacingMs(runLevels) > page.dueAt) {
      clear = false;
    }
  }
  if (ask && brain.switches.infilAuto !== false) {
    const infilAt = valueOrIfFalsy(brain.infilAt, 0);
    if (now >= infilAt && clear) {
      addJob("infiltrate", { request: ask, maxMs: INFIL_MS });
    }
  }
  return list;
}

/** What a job spends: a home step, a donation, a graft; 0 for the rest (a fare is under the stock lobe's smallest buy). */
export function jobPrice(job) {
  if (job.commandName === "homeUpgrade") {
    return numberOrZero(job.data.prices[0]);
  }
  if (job.commandName === "donate") {
    return numberOrZero(job.data.amount);
  }
  if (job.commandName === "graft") {
    return numberOrZero(job.data.cost);
  }
  return 0;
}

/** The cash named to the book (S.named) that is the job's own: the gift bookRaise raised for it (orders.js S.namedGift). */
function ownShare(brain, job) {
  if (brain.namedGift && brain.namedGift.key === jobKey(job)) {
    return Math.min(numberOrZero(brain.named), numberOrZero(brain.namedGift.money));
  }
  return 0;
}

/** The first want whose path is free goes. -> the job sent, or null. One purchase holds the free cash: the first priced
 * want that is on its way or can go now. Each was sized against the same free cash, and the cash raised for one whose
 * path is busy would wait idle. Its price is named to the stock lobe (S.due: orders.js raise), which keeps that cash out
 * of the book or sells for it; the job goes once the cash in hand covers it. */
export function sendJobs(step, world, reserve, brain, ns, now, target, plan) {
  const list = wants(step, world, reserve, brain, now, target, plan);
  const named = list.find((job) => {
    if (!(jobPrice(job) > 0)) {
      return false;
    }
    if (jobInFlight(brain, job.commandName)) {
      return true;
    }
    return Boolean(pathOf(brain, world, job, now));
  });
  if (named) {
    brain.due = jobPrice(named);
    brain.dueFor = jobKey(named); // the money request's id (orders.js)
    // rules.js cashGives (w.named)
    brain.namedJob = { commandName: named.commandName, faction: valueOrIfMissing(named.data.faction, null), price: jobPrice(named) };
  } else {
    brain.due = 0;
    brain.dueFor = null;
    brain.namedJob = null;
  }
  brain.spare = !list.some((job) => jobPrice(job) > 0); // no job wants cash this pass (runDrones: the spare home step)
  for (const job of list) {
    if (jobPrice(job) > 0) {
      if (job !== named) {
        continue;
      }
      if (jobPrice(job) > freeCashInHand(world, numberOrZero(brain.named) - ownShare(brain, job), 0)) {
        continue;
      }
    }
    if (!sendOneJob(ns, brain, world, job, now)) {
      continue;
    }
    if (job.commandName === "graft") {
      brain.grafting = true; // no slot job until its done (a work job would cancel it)
    }
    return job;
  }
  return null;
}

// ---- drone runs and lobe jobs -----------------------------------------------------------------

/** No home RAM while HGW's RAM is idle, but below OPEN_HOME_GB (the lobes need it: the opening's 128 GB). */
function homeOff(world, step) {
  if (!(Number(world.net.homeGb) >= OPEN_HOME_GB)) {
    return false;
  }
  return ramIsIdle(world, step);
}

/** The home step that pays back from held cash (paysBack; it doubles home) and `cash` covers: the cash in hand for the
 * stock lobe's switch (ramBuyTakesHeld), the bank while it rides for the job (homeJob). */
function homeHeld(world, reserve, cash) {
  if (cash === undefined) {
    cash = cashOf(world);
  }
  const homeGb = numberOrZero(world.net.homeGb);
  const nextStep = { operationName: "buy", ramGigabytes: homeGb, cost: homeRamPrice(world.net.homeGb, world.node.mults) };
  const paysOff = paysBack(world, reserve, nextStep);
  if (!paysOff) {
    return paysOff;
  }
  return nextHomeUpgrade(world, cash);
}

/** The cloud buy that pays back from held cash (never in BN8, none while HGW's RAM is idle; budget covers the step): before the
 * reserve fills (paysBack), before a ready install, and within the hour while the book rides (market.js cloudPaybackSeconds). */
export function cloudBuyFromHeld(world, reserve, step, budget) {
  if (budget === undefined) {
    budget = cashOf(world);
  }
  if (bitNodeFacts(world).market) {
    return false;
  }
  if (ramIsIdle(world, step)) {
    return false;
  }
  const paid = paysBack(world, reserve, cloudStep(world, budget));
  let horizonS = Infinity;
  if (bookRides(world)) {
    horizonS = PAYBACK_SECONDS;
  }
  return paysIn(world, paid, cloudPaybackSeconds(world, horizonS));
}

/** A RAM buy the cash in hand covers takes held cash this pass; with none, it rides the book (orders.js). */
export function ramBuyTakesHeld(world, reserve, step) {
  if (!homeOff(world, step) && homeHeld(world, reserve)) {
    return true;
  }
  return Boolean(cloudBuyFromHeld(world, reserve, step));
}

const HOME_GB = 256; // home is bought first up to here (the lobes, the dnet farm and the margin fit)
/** The home RAM job: the next step free cash covers (above HOME_GB only one that pays back within `paybackS`: the hour,
 * market.js homePays), or one that pays back from held cash (homeHeld). */
function homeJob(world, free, reserve, step, paybackS) {
  if (homeOff(world, step)) {
    return null;
  }
  if (Number(world.net.homeGb) < HOME_GB || homePays(world, paybackS)) {
    const want = nextHomeUpgrade(world, free);
    if (want) {
      return want;
    }
  }
  return homeHeld(world, reserve, freeCash(world, 0));
}

/** Home RAM before cloud: under OPEN_HOME_GB (lobes fit no lower) or while its job is due (homeJob). */
export function homeBeforeCloud(world, free, reserve = 0, step) {
  if (!(Number(world.net.homeGb) >= OPEN_HOME_GB)) {
    return true;
  }
  return Boolean(homeJob(world, free, reserve, step));
}

/** Cloud is bought at all: never in BN8 (the cash is the market's), none while HGW's RAM is idle,
 * home RAM first while its step is due. */
function cloudOn(step, world, reserve, free) {
  if (bitNodeFacts(world).market) {
    return false;
  }
  if (ramIsIdle(world, step)) {
    return false;
  }
  return !homeBeforeCloud(world, free, reserve, step);
}

/** The cloud step the stock book pays next while all free cash rides it (market.js freeCash): one pool step that pays back
 * within the hour, or before a ready install if sooner (market.js cloudPaybackSeconds; the book earns meanwhile), or null. runDrones
 * names it; the stock budget leaves its cash, named or not (orders.js): cash a step takes within a tick is not the
 * trader's to hold 60 ticks. */
export function cloudFromBook(step, world, reserve, free) {
  if (free === undefined) {
    free = freeCash(world, reserve);
  }
  if (!bookRides(world)) {
    return null;
  }
  if (!cloudOn(step, world, reserve, free)) {
    return null;
  }
  const buy = paysIn(world, cloudStep(world, free), cloudPaybackSeconds(world, PAYBACK_SECONDS));
  return valueOrIfFalsy(buy, null);
}

/** A named job (sendJobs: S.due) holds the free cash: no cloud or access buy goes on it. runDrones' own names start cloud: or buy-. */
export function jobHoldsCash(brain) {
  if (!brain.dueFor) {
    return false;
  }
  return !/^(cloud:|buy-)/.test(brain.dueFor);
}

/** Every combat stat is at the Bladeburner join's bar. */
function bladeStatsReady(world) {
  const skills = valueOrIfFalsy(world.player.skills, {});
  return COMBAT_SKILLS.every((skill) => skills[skill] >= BLADE_JOIN_COMBAT);
}

/** The hosts a lobe's report names for its contracts (world.js contractHosts), [] with none. */
function cctHostsOf(report) {
  if (report && report.state && report.state.contractHosts) {
    return report.state.contractHosts;
  }
  return [];
}

/** The brain's drone runs and lobe jobs this pass: cloud, market access, a contract, the joins, corp, gang. */
export function runDrones(step, world, reserve, brain, ns, now) {
  const free = freeCash(world, reserve);
  const systems = systemsOf(world);
  const ram = cloudOn(step, world, reserve, free);
  // the purchase the free cash pays next, when no job holds it (sendJobs: S.due): a cloud buy that pays back (cloudBuyFromHeld: held
  // cash, the step sized on the bank while the book rides; cloudFromBook: the book), else market access that pays back.
  // The cheap GB first where cash is all it plans on
  let heldBuy = false;
  if (ram) {
    heldBuy = cloudBuyFromHeld(world, reserve, step, freeCash(world, 0));
  }
  let tested = false;
  if (!jobHoldsCash(brain)) {
    if (heldBuy) {
      tested = heldBuy;
    }
    else {
      tested = cloudFromBook(step, world, reserve, free);
    }
  }
  // the cheap GB: the cash in hand no purchase holds (S.due: the price named for one) buys the largest step it covers, untested
  // (market.js cloudBuyFromHand: one that pays back before a ready install). The lobes' shares the trader leaves in cash are not held back.
  function cheapCloud() {
    if (!ram) {
      return false;
    }
    return cloudBuyFromHand(world, freeCashInHand(world, reserve, brain.due));
  }
  let access = null;
  if (!jobHoldsCash(brain) && !tested) {
    let cheapFirst = false;
    if (!bookRides(world)) {
      cheapFirst = Boolean(cheapCloud());
    }
    if (!cheapFirst && !homeBeforeCloud(world, free, reserve, step)) {
      access = nextAccessBuy(world);
    }
  }
  let buyAccess = false;
  if (access) {
    let accessBudget = free;
    if (access.buy === "page" && bitNodeFacts(world).market) {
      accessBudget = bankTotal(world);
    }
    if (accessBudget >= access.need && accessPays(world, access)) {
      buyAccess = true;
    }
  }
  // its price is named to the stock lobe (orders.js raise); the drone runs once the cash in hand covers it, and no other reader
  // of the cash in hand takes it (market.js freeCashInHand). The cash in hand up to the step's named buy (S.named, orders.js bookRaise)
  // is that buy's: a purchase paid from the book does not count it, or the named buy is short and the lobe sells again. A cloud
  // buy from held cash spends that cash by its rule (cloudBuyFromHeld)
  let due = 0;
  if (tested) {
    due = tested.cost;
  }
  else if (buyAccess) {
    due = access.need;
  }
  let paid = false;
  if (due > 0) {
    let cashInHand;
    if (heldBuy) {
      cashInHand = cashOf(world);
    }
    else {
      cashInHand = freeCashInHand(world, numberOrZero(brain.named), 0);
    }
    paid = cashInHand >= due;
  }
  if (due) {
    brain.due = due;
    if (tested) {
      brain.dueFor = `cloud:${valueOrIfFalsy(tested.name, tested.host)}:${tested.ramGigabytes}`;
    }
    else {
      brain.dueFor = `buy-${access.buy}`;
    }
  }
  let cloud;
  if (tested && paid) {
    cloud = tested;
  }
  else {
    cloud = cheapCloud(); // S.due holds the price this pass named
  }
  if (cloud) {
    let buyPath = "cash";
    if (cloud === tested) {
      if (heldBuy) {
        buyPath = "held";
      }
      else {
        buyPath = "book";
      }
    }
    const cloudArgs = [JSON.stringify({ buys: [cloud], maxCost: cloud.cost, path: buyPath })];
    runOnFreeHost(ns, brain, world, "drone/cloud.js", cloudArgs, "cloud", now);
  }
  if (buyAccess && paid) {
    let file = `drone/buy-${access.buy}.js`; // buy-tix, buy-page
    if (access.buy === "4s") {
      file = "drone/buy-4s-api.js";
    }
    const accessArgs = [JSON.stringify({ cost: access.cost, maxCost: access.cost })];
    runOnFreeHost(ns, brain, world, file, accessArgs, `buy-${access.buy}`, now);
  }
  // no job wants cash, no cloud or access buy goes: a home step that pays back before the node ends (market.js homePaybackSeconds), else
  // the program rebuy for Int exp on home (market.js rebuyJob). No price is named for them: nothing is sold or held, no trip made
  let spare = null;
  if (brain.spare === true && !due && !cloud && !bitNodeFacts(world).market) {
    spare = homeJob(world, freeCashInHand(world, reserve, 0), reserve, step, homePaybackSeconds(world));
  }
  if (spare && spare.commandName === "homeUpgrade") {
    sendOneJob(ns, brain, world, spare, now);
  }
  let rebuy = null;
  if (brain.spare === true && !due && !cloud && !spare && singularityChildHost(brain, world, "rebuy")) {
    rebuy = rebuyJob(world, reserve + numberOrZero(brain.named), step, brain.augs, brain.lastBatch);
  }
  let rebuyWord = "off";
  if (rebuy) {
    rebuyWord = "on";
  }
  if (brain.log !== null && brain.log !== undefined) {
    brain.log.decide("rebuy", rebuyWord, `${numberOrZero(brain.rebuyBuys)} buys since the brain started`);
  }
  if (rebuy) {
    runOnFreeHost(ns, brain, world, "drone/sing/rebuy.js", [JSON.stringify(rebuy)], "rebuy", now);
  }
  // a contract answered wrong or with no solver is never sent again: our solvers give the same answer each time.
  // A contract no longer listed (solved, or destroyed by the game) leaves that record, but only on a host read this pass: the
  // crawl's, or one a lobe's report names (world.js contractHosts). A dark net host before its lobe reports (a brain restart) keeps it
  const listed = valueOrIfFalsy(world.net.contracts, []).map(contractKey);
  const crawlHosts = valueOrIfFalsy(world.net.hosts, []).map((host) => host.name);
  const reportHosts = Object.values(valueOrIfFalsy(world.reports, {})).flatMap(cctHostsOf);
  const hostsRead = new Set([...crawlHosts, ...reportHosts]);
  brain.badContracts = valueOrIfFalsy(brain.badContracts, []).filter((key) => listed.includes(key) || !hostsRead.has(key.split(":")[0]));
  const contract = valueOrIfFalsy(world.net.contracts, []).find((candidate) => {
    const key = contractKey(candidate);
    if (brain.badContracts.includes(key)) {
      return false;
    }
    return now - valueOrIfFalsy(brain.solveTried[key], 0) >= SOLVE_RETRY_MS;
  });
  if (contract) {
    const solveArgs = [JSON.stringify({ host: contract.host, file: contract.file })];
    const pid = runOnFreeHost(ns, brain, world, "drone/solve.js", solveArgs, "solve", now);
    if (pid) {
      brain.solveTried[contractKey(contract)] = now;
    }
  }
  if (step.route === "blade" && !world.systems.blade.present && bladeStatsReady(world)) {
    runOnFreeHost(ns, brain, world, "drone/blade-join.js", [JSON.stringify({ what: "division" })], "blade-join", now);
  }
  // the faction at rank 25 (the lobe reports it): rank earned as a member pays its rep; the game joins it only at an install
  const bladeFactionReady = valueOrIfFalsy(lobeState(world, "blade"), {}).factionReady === true;
  const bladeFaction = valueOrIfFalsy(valueOrIfFalsy(world.factions, {}).Bladeburners, {});
  if (bladeFactionReady && !bladeFaction.joined) {
    runOnFreeHost(ns, brain, world, "drone/blade-join.js", [JSON.stringify({ what: "faction" })], "blade-join", now);
  }
  stanekJobs(step, world, brain, ns, now);
  if (shouldFoundCorp(step, world)) {
    lobeJob(ns, brain, "corp", "found", { name: "Helpful Intelligence", selfFund: !bitNodeFacts(world).corpFree }, now);
  }
  const gangFounder = gangFormingFaction(world);
  if (systems.gang && !world.systems.gang.present && gangFounder) {
    lobeJob(ns, brain, "gang", "create", { faction: gangFounder }, now);
  }
}

/** Stanek's Gift: accept (3.6 GB) only while the gift's pad is held (orders.js oneShots "stanek"; Genesis alone is
 * x0.9 on most mults, Augmentations.ts:1593-1611), then lay the route's board (board.js routeBoard); orders.js charges it.
 * While it charges, the same drone reads the board back (layout null) every 5 min: charges and effects for the Eye. */
function stanekJobs(step, world, brain, ns, now) {
  const action = stanekAction(world, step.route);
  // an accept that failed at the backoff's longest wait too (a throw, a lost drone, a refused start) shuts the window as a refusal does
  const key = jobKey({ commandName: "stanek-accept", data: ["{}"] });
  const shut = action === "accept" && !tagBusy(brain, "stanek-accept") && spent(brain, key, now);
  if (shut) {
    brain.feats.giftShut = true;
  }
  let pads = [];
  if (brain.place && brain.place.pads) {
    pads = brain.place.pads;
  }
  const padHeld = pads.some((pad) => pad.key === "stanek");
  const wantAccept = action === "accept" && !shut && Array.isArray(world.augs.queued) && padHeld;
  // no host with room for the drone counts as a send, so the shut above also ends a gift that never finds the RAM
  const noRoom = wantAccept && hostsWithRoomFor(brain, world, "drone/stanek-accept.js").length === 0;
  if (noRoom && !tagBusy(brain, "stanek-accept") && !waits(brain, key, now)) {
    markSent(brain, key, now);
  }
  if (wantAccept && !noRoom) {
    runOnFreeHost(ns, brain, world, "drone/stanek-accept.js", ["{}"], "stanek-accept", now);
  }
  if (!brain.fragmentTable) {
    return;
  }
  let boardDue = action === "place";
  if (!boardDue && action === "charge") {
    boardDue = now - numberOrZero(world.feats.stanek[0].at) >= 300e3;
  }
  if (!boardDue) {
    return;
  }
  const extraSize = numberOrZero(valueOrIfFalsy(world.node.mults, {}).StaneksGiftExtraSize);
  const sf13Level = numberOrZero(valueOrIfFalsy(world.node.ownedSourceFiles, {})[13]);
  const size = giftSize(extraSize, sf13Level);
  let layout = null;
  if (action === "place") {
    layout = routeBoard(brain.fragmentTable, size.width, size.height, step.route);
  }
  runOnFreeHost(ns, brain, world, "drone/stanek-place.js", [JSON.stringify({ layout })], "stanek-place", now);
}

/** A job to a running lobe that has spoken, one open per commandName, retried no sooner than RETRY_MS. */
function lobeJob(ns, brain, lobe, cmd, data, now) {
  const row = brain.lobeTable.rows[lobe];
  if (!row || !row.pid || !row.upAt) {
    return;
  }
  if (Object.values(row.jobs).some((openJob) => openJob.commandName === cmd)) {
    return;
  }
  if (waits(brain, `${lobe}:${cmd}`, now)) {
    return;
  }
  const sentJob = sendJob(ns, brain.lobeTable, lobe, cmd, data, now, JOB_DEADLINE_MS);
  if (sentJob.id) {
    markSent(brain, `${lobe}:${cmd}`, now);
  }
}

// ---- dones -----------------------------------------------------------------------------------

/** A reading's factions, queue and work into S.factions {f: {joined, invited, rep, favor}}, S.queued, S.workKey. */
function foldReadings(brain, reading) {
  let readFactions = [];
  if (Array.isArray(reading.factions)) {
    readFactions = reading.factions;
  }
  for (const faction of readFactions) {
    if (!faction || !faction.name) {
      continue;
    }
    if (valueOrIfFalsy(brain.factions[faction.name], {}).at > reading.at) {
      continue; // older than a gain we hold (addGainedRep)
    }
    const old = valueOrIfFalsy(brain.factions[faction.name], {});
    let rep = valueOrIfMissing(old.rep, null);
    if (Number.isFinite(faction.rep)) {
      rep = faction.rep;
    }
    let favor = valueOrIfMissing(old.favor, null);
    if (Number.isFinite(faction.favor)) {
      favor = faction.favor;
    }
    const invited = faction.invited === true;
    let readAt = reading.at;
    if (!readAt) {
      readAt = Date.now();
    }
    brain.factions[faction.name] = {
      ...old,
      invited,
      rep,
      favor,
      at: readAt,
    };
  }
  if (Array.isArray(reading.queue)) {
    brain.queued = realAugs(brain.augs, reading.queue);
  }
  if (!reading.work) {
    return;
  }
  if (reading.work.type === null) {
    brain.workKey = null; // the slot went idle: the slot job goes again
  }
  brain.grafting = reading.work.type === "GRAFTING"; // a graft holds the slot until a reading sees it end
  // the screen's overview names no aug (GAME CharacterOverview.tsx:322: "Grafting <aug>" is the tooltip, not drawn): the graft
  // known stands, so a reading with no aug name keeps the running graft
  const augName = reading.work.augmentation;
  if (!brain.grafting) {
    brain.graft = null;
  } else if (augName) {
    const cycles = numberOrZero(reading.work.cycles);
    let readAt = reading.at;
    if (!readAt) {
      readAt = Date.now();
    }
    brain.graft = { aug: augName, cycles, at: readAt };
  } else if (!brain.graft) {
    let readAt = reading.at;
    if (!readAt) {
      readAt = Date.now();
    }
    brain.graft = { aug: null, cycles: 0, at: readAt };
  }
}

/** The Eye's BOUGHT rows [aug, faction, price, at], newest first, the newest 60 (the feats block holds 8 KB). Price: the brain's
 * own pricing sent with the job (asked.costs; a NeuroFlux burst's n-th level is its n-th cost), null past it. */
export function boughtRows(asked, bought, now, old) {
  const names = valueOrIfFalsy(asked.names, []);
  const costs = valueOrIfFalsy(asked.costs, []);
  const rows = [];
  for (let i = 0; i < bought.length; i++) {
    const name = bought[i];
    const index = names.indexOf(name);
    let faction = valueOrIfFalsy(asked.factions, [])[index];
    if (!faction) {
      faction = valueOrIfFalsy(asked.faction, null);
    }
    // the same name bought earlier in this job (a NeuroFlux burst): its n-th level takes its n-th cost
    let earlier = 0;
    for (let j = 0; j < i; j++) {
      if (bought[j] === name) {
        earlier++;
      }
    }
    const price = valueOrIfMissing(costs[index + earlier], null);
    rows.push([name, faction, price, now]);
  }
  rows.reverse();
  let oldRows = [];
  if (Array.isArray(old)) {
    oldRows = old;
  }
  return [...rows, ...oldRows].slice(0, 60);
}

/** A graft started: the running graft (the install's wait, core/formulas.js graftLeftS) and the Eye's BOUGHT row [aug, "graft",
 * price, at]: the game takes the price at the start (GraftingWork.tsx), and a finished graft is installed, never queued. */
function graftStarted(brain, asked, now) {
  brain.graft = { aug: asked.aug, cycles: 0, at: now };
  const row = [asked.aug, "graft", valueOrIfMissing(asked.cost, null), now];
  brain.feats.bought = [row, ...valueOrIfFalsy(brain.feats.bought, [])].slice(0, 60);
}

/** Rep we made (a trade, a bribe) onto the read it sits on (none yet: 0), when it came after that read; an older read lacks it
 * (foldReadings skips it): paid rep counts until a read holds it, so no ask pays twice. */
export function addGainedRep(brain, faction, rep, at) {
  const old = valueOrIfFalsy(brain.factions[faction], {});
  if (!(Number(rep) > 0)) {
    return;
  }
  if (at > valueOrIfFalsy(old.at, 0)) {
    brain.factions[faction] = { ...old, rep: numberOrZero(old.rep) + Number(rep), at };
  }
}

/** A solve that will fail the same way each time: a wrong answer (the solvers are deterministic) or no solver for the type. */
function cctBadWhy(why) {
  if (why === "wrong") {
    return true;
  }
  return String(valueOrIfFalsy(why, "")).startsWith("noSolver");
}

/** A contract's "host:file" key, the one S.badContracts and S.solveTried hold. */
export function contractKey(contract) {
  return `${contract.host}:${contract.file}`;
}

/** The key from the solve job's args ([JSON {host, file}]). */
function cctKey(args) {
  return contractKey(JSON.parse(args[0]));
}

/** One done ({commandName, body, jobRecord}) into the brain's memory. */
export function recordDone(brain, done, now) {
  let ok = false;
  if (done.body && done.body.ok === true) {
    ok = true;
  }
  let data = {};
  if (done.body && done.body.data) {
    data = done.body.data;
  }
  const result = valueOrIfFalsy(data.result, {});
  if (data.readings) {
    foldReadings(brain, data.readings);
  }
  if (done.commandName === "read" && ok) {
    brain.readAt = now;
  }
  if (done.commandName === "settings" && ok) {
    brain.settingsOk = true;
  }
  if (done.commandName === "buy-page" && ok) {
    brain.feats.pageData = true; // the WSE account and 4S Market Data are held (world.js market.page)
  }
  if (Array.isArray(result.queue)) {
    brain.queued = realAugs(brain.augs, result.queue);
  }
  if (done.commandName === "buyAugs" && !Array.isArray(result.queue)) {
    brain.readAt = 0; // no queue read with the buy (none, or past its deadline): read it before the next buy
  }
  let asked = null;
  if (done.jobRecord && done.jobRecord.data) {
    asked = done.jobRecord.data;
  }
  if (done.commandName === "backdoor" && ok && asked) {
    brain.backdoors[asked.host] = true;
  }
  if (done.commandName === "solve" && !ok && asked) {
    if (cctBadWhy(valueOrIfFalsy(done.body, {}).why)) {
      brain.badContracts = [...valueOrIfFalsy(brain.badContracts, []), cctKey(asked)];
    }
  }
  // the casino counter the job ended on, the highest this install (world.js): the next pass does not send it again
  if (done.commandName === "casino" && Number.isFinite(Number(result.won))) {
    brain.casinoWon = Math.max(numberOrZero(brain.casinoWon), Number(result.won));
  }
  if (done.commandName === "casino" && !ok) {
    brain.casinoFails = valueOrIfFalsy(brain.casinoFails, 0) + 1; // memory: the brain restarts at each install
  }
  // GAME Infiltration/formulas/game.ts: a win adds its floors to a market demand that cuts the next reward x(1 - 0.001
  // floors^2) and decays e^(-2e-5 ms); the next run starts the spacing that pays most after this one's start (targets.js)
  if (done.commandName === "infiltrate" && result.class === "win" && result.startedAt > 0) {
    brain.infilLevels = numberOrZero(result.levels); // the run's floors: its length at the page read's gate (wants)
    brain.infilAt = result.startedAt + spacingMs(brain.infilLevels);
    // the rep and money a second infiltration earns (each run reads both, lobe/screen/infil.js): donationToGive's and wants' yardstick
    const spanMs = Math.max(1, brain.infilAt - result.startedAt, now - result.startedAt);
    brain.infilRepPerS = (numberOrZero(valueOrIfFalsy(result.rep, result.tradeRep)) * 1000) / spanMs;
    brain.infilMoneyPerS = (numberOrZero(valueOrIfFalsy(result.money, result.sellMoney)) * 1000) / spanMs;
  }
  if (done.commandName === "stockPage" && ok) {
    brain.page = result; // {at, rows}: the stock order's want.page (orders.js)
  }
  if (done.commandName === "rebuy") {
    brain.rebuyBuys = numberOrZero(brain.rebuyBuys) + numberOrZero(result.buys); // runDrones' rebuy log line
  }
  if (done.commandName === "buyAugs" && asked && Array.isArray(result.bought)) {
    brain.feats.bought = boughtRows(asked, result.bought, now, brain.feats.bought);
  }
  // the board the game holds (read back whether or not every row went): each payload fragment's root is a charge cell
  let board = null;
  if (done.commandName === "stanek-place" && Array.isArray(data.active)) {
    board = data.active.filter((fragment) => fragment.id < BOOSTER_ID);
  }
  if (done.commandName === "stanek-accept" && valueOrIfFalsy(done.body, {}).why === "augOwned") {
    brain.feats.giftShut = true; // the game refused: the window is shut for the node
  }
  if (board) {
    brain.feats.stanek = board.map((fragment) => ({
      x: fragment.x,
      y: fragment.y,
      type: fragment.type,
      effect: fragment.effect,
      best: fragment.highestCharge,
      count: fragment.numCharge,
      at: now,
    }));
  }
  if (done.commandName === "graft") {
    brain.grafting = ok;
  }
  if (done.commandName === "graft" && ok && asked) {
    graftStarted(brain, asked, now);
  }
  if (["work", "class", "crime"].includes(done.commandName)) {
    if (ok && asked) {
      brain.workKey = jobKey({ commandName: done.commandName, data: asked });
    }
    else {
      brain.workKey = null;
    }
  }
  // home cores, kept in feats (node-scoped: cores outlive installs): the vendor page's count, else the sing child's buys counted
  let added = null;
  if (done.commandName === "homeUpgrade" && asked && asked.kind === "cores" && Number(result.bought) > 0) {
    added = valueOrIfFalsy(brain.feats.homeCores, 1) + result.bought;
  }
  if (Number.isFinite(result.cores)) {
    brain.feats.homeCores = result.cores;
  }
  else if (added) {
    brain.feats.homeCores = added;
  }
  // a rep change we made: touch (no older donation offer counts), a donation's total as read, a trade's gain (addGainedRep)
  let faction = null;
  if (ok && ["donate", "infiltrate"].includes(done.commandName)) {
    if (asked && asked.faction) {
      faction = asked.faction;
    }
    else {
      faction = result.faction;
    }
  }
  if (faction) {
    const row = { ...brain.factions[faction], touch: now };
    if (done.commandName === "donate" && Number.isFinite(result.rep)) {
      row.rep = result.rep;
      row.at = now;
    }
    brain.factions[faction] = row;
  }
  if (faction && result.reward === "trade") {
    addGainedRep(brain, faction, result.rep, result.paidAt);
  }
  if (ok && ["backdoor", "join"].includes(done.commandName)) {
    brain.readAt = 0; // a new invite or membership: read its rep now
  }
  if (ok) {
    for (const key of Object.keys(brain.sent)) {
      if (key.startsWith(`${done.commandName}:`)) {
        delete brain.sent[key];
      }
    }
  }
}
