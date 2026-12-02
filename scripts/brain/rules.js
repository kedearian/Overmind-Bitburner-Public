// brain/rules.js: the brain's rules. One fixed rule each, pure, 0 GB, no ns.
// `step` is steps.js stepOf(world): {name, route}. `table` is data/os-augs.txt parsed ({name: {f, r, m, x, p}}).
// GAME marks a game constant and REF a figure from the alainbryden repo; other numbers are our own settings.

import { AUGS, PORT_OPENERS, PROGRAMS, COMBAT_SKILLS, SHADOWS_OF_ANARCHY_AUGS, TRAVEL_PRICE, isBribable } from "/core/names.js";
import { favorNeededToDonate, favorToRep, repToFavor, breakEvenResetGain, expForSkill, graftSecondsLeft, GRAFT_WAIT_SECONDS, ENTROPY_MULTIPLIER } from "/core/formulas.js";
import {
  isFiniteNumber, cashOf, nodeMultiplier, dollarsPerRep, installedNames, queuedNames, corpStrikeOpen, strikeSecondsLeft,
  daedalusLevelMet, waitsOnLevel, levelInReach, climbHold, climbNumbers, expNeededAfterInstall, goHold, bladeOpHold,
  DAEDALUS, CASINO_CAP, bankHeldFor4S, stanekAction, systemsOf, bitNodeFacts, installedCount, daedalusAugsNeeded,
  lobeState, isSleeveHoldNode, fourSCost, hoursLeft, nodeHours, paceHours, dividendUnread,
} from "/brain/steps.js";
import { LAB_AUGS, LAB_TABLE, THREAD_AUG, currentLabName, labPaysPill } from "/plan/dnet/data.js";
import { LOCATIONS, INFIL_DEFAULTS as INFIL, FARE_FLOAT, rawDifficulty, overCap, statSum } from "/plan/infil/targets.js";
import { COMMISSION } from "/plan/stock/no4s.js";
import { fieldIfTruthy, numberOrZero, fieldOfOrEmpty } from "/core/helpers.js";

const INSTALL_GAIN = 1.2; // the batch gain at which an install goes
// LEVEL and COUNT start lower. LEVEL: after The Red Pill the batch is NeuroFlux only, bought with cash.
// COUNT: 3 new names of 30.
// Any batch of NeuroFlux levels only, whatever the step: the same cash-bought levels as LEVEL's.
const INSTALL_GAIN_LEVEL = 1.1;
// the bar eases with time since the install, never below INSTALL_FLOOR (a near-empty batch never installs)
const INSTALL_EASE = 0.01; // per 10 minutes since the last install (the node start before the first)
export const INSTALL_FLOOR = 1.05;
const PRICE_STEP = 1.9; // GAME: Constants.ts MultipleAugMultiplier, each queued aug raises the next price
const SF11_CUT = [1, 0.96, 0.94, 0.93]; // GAME: getBaseAugmentationPriceMultiplier by SF11 level
export const NEUROFLUX_LEVEL_MULTIPLIER = 1.14; // GAME: Constants.ts NeuroFluxGovernorLevelMult
export const TOR_PRICE = 200e3; // GAME: Constants.ts TorRouterCost
export const CORP_FOUNDING_COST = 150e9; // GAME: Corporation.ts self-funded founding
// the founding fee is held once the income (incomeOf: HGW, the other sources, dividends and the book) fills its shortfall within 2 hours (corpDue)
const CORP_FEE_S = 7200;
// a count or favor gate waits for the armed fee's founding while the income fills it within this
export const FEE_WAIT_SECONDS = 1800;
const DAEDALUS_MONEY = 100e9; // GAME: the Daedalus invite holds $100b
export const BRIBE_PER_REP = 1e9; // GAME: corp bribeAmountPerReputation
const WANTED_X = ["hacking", "hacking_exp", "faction_rep", "hacking_money"]; // the factions route's wanted stats
const NFG_SELLERS_NOT = ["Shadows of Anarchy", "Bladeburners", "Church of the Machine God"]; // GAME: NeuroFlux row filter

function factionRows(world) {
  let factions = fieldIfTruthy(world, "factions");
  if (!factions) {
    factions = {};
  }
  return Object.entries(factions);
}

function joinedRows(world) {
  return factionRows(world).filter(([, factionRow]) => factionRow && factionRow.joined === true);
}

function isSoa(name) {
  return String(name).startsWith("SoA - ");
}

/** The step is `name`, or the blade route also walks it (steps.js stepOf's also: the hybrid route). */
function at(step, name) {
  return step.name === name || step.also === name;
}

// GAME: AugmentationHelpers getAugCost: an SoA aug costs base x 7^n and asks rep x 1.3^n, n the SoA augs installed or queued
// (Constants.ts SoACostMult, SoARepMult); no node mult, no 1.9 queue step, and a queued SoA aug does not raise that step
const SOA_COST_X = 7;
const SOA_REP_X = 1.3;

function soaHeld(world) {
  const held = SHADOWS_OF_ANARCHY_AUGS.filter((name) => installedNames(world).includes(name) || queuedNames(world).includes(name));
  return held.length;
}

export function augRepCost(world, name, row, soaCount = soaHeld(world)) {
  if (isSoa(name)) {
    return row.repRequired * SOA_REP_X ** soaCount;
  }
  return row.repRequired * nodeMultiplier(world, "AugmentationRepCost");
}

// ---- install --------------------------------------------------------------------------------------

/** The step's binding stat gain of a batch of {name, x} items: the batch's new names on COUNT
 * (against the Daedalus count, NeuroFlux one name, as the game counts it), charisma on MAZE (the labs' gates; exp counts only
 * as its log, GAME skill.ts), else the hacking level (hackStep): hacking x the level its exp mult lifts (expLift);
 * on blade the mean of the four combat stats x bladeburner_success_chance, which the game
 * multiplies an action's competence by (GAME Bladeburner/Actions/Action.ts:190; stamina is left out). */
export function batchGain(items, step, world) {
  items = items.filter((item) => !item.free); // a free name rides along: no share of the bar (augBatch)

  // the product of one stat's multiplier over the batch (1 where an item has none)
  function product(stat) {
    let total = 1;
    for (const item of items) {
      if (isFiniteNumber(fieldIfTruthy(item.x, stat))) {
        total = total * item.x[stat];
      }
    }
    return total;
  }

  if (step.name === "COUNT") {
    return 1 + freshNames(items, world) / daedalusAugsNeeded(world); // the share of the gate the batch adds
  }
  if (step.name === "MAZE") {
    return product("charisma");
  }
  if (step.route !== "blade") {
    return product("hacking") * expLift(product("hacking_exp"), world, step);
  }
  let combatSum = 0;
  for (const stat of COMBAT_SKILLS) {
    combatSum = combatSum + product(stat);
  }
  return (combatSum / COMBAT_SKILLS.length) * product("bladeburner_success_chance");
}

/** GAME skill.ts:7 without the multiplier: the level an amount of exp gives. */
function rawLevel(exp) {
  return 32 * Math.log(exp + 534.6) - 200;
}

/** GAME skill.ts:7: the level is m (32 ln(exp + 534.6) - 200), so an exp mult e lifts it by raw(e X) / raw(X), X the exp the step's
 * gate needs (steps.js climbNumbers: one value a cycle, so a name does not turn wanted and unwanted as the exp grows); with the gate unread
 * the exp held, past the float range 1 (the log's limit). */
function expLift(expMult, world, step) {
  let gateNeed = NaN;
  if (world) {
    gateNeed = climbNumbers(step, world).need;
  }
  let gateExp = gateNeed;
  if (Number.isNaN(gateNeed)) {
    gateExp = numberOrZero(fieldOfOrEmpty(fieldOfOrEmpty(fieldOfOrEmpty(world, "player"), "exp"), "hacking"));
  }
  if (gateExp === Infinity) {
    return 1;
  }
  return rawLevel(expMult * gateExp) / rawLevel(gateExp);
}

/** The steps whose batch gain is the hacking level (batchGain's last leg but blade): every step but COUNT, MAZE and the covenant's. */
function hackStep(step) {
  if (!step.name) {
    return false;
  }
  if (step.keys) {
    return false;
  }
  return step.route !== "blade" && step.name !== "COUNT" && step.name !== "MAZE";
}

const NFG_ONE = { name: AUGS.NEUROFLUX, x: { hacking: 1.01, hacking_exp: 1.01 } }; // GAME: one NeuroFlux level's hacking and exp

/** The entropy factor a new graft carries: 1 once the Congruity Implant is installed. */
function graftNerf(world) {
  if (installedNames(world).includes(AUGS.CONGRUITY)) {
    return 1;
  }
  return ENTROPY_MULTIPLIER;
}

/** A graft's gain, the one measure of the pick (covenant.js graftBest) and the install's hold (installRule): its gain on the step's stat (batchGain; COUNT
 * on the hacking level, LEVEL's measure) x `nerf`, the stack it adds before the Congruity Implant (core/formulas.js ENTROPY_MULTIPLIER); the implant: the stacks it cures. */
export function graftGain(aug, mults, step, world, nerf = graftNerf(world)) {
  if (aug === AUGS.CONGRUITY) {
    return ENTROPY_MULTIPLIER ** -Math.max(1, numberOrZero(fieldOfOrEmpty(world.player, "entropy")));
  }
  return batchGain([{ name: aug, x: mults }], graftStep(step), world) * nerf;
}

/** The step a graft's gain is measured on: on COUNT the hacking level, LEVEL's measure (a graft adds no name to the count), else the step. */
function graftStep(step) {
  if (step.name === "COUNT") {
    return { ...step, name: "LEVEL" };
  }
  return step;
}

/** The lab the maze walks next (GAME labyrinth.ts: the lab after the installed maze augs). */
function nextLab(world) {
  const labName = currentLabName(installedNames(world), fieldIfTruthy(world.node, "bitNodeNumber"), labPaysPill(fieldIfTruthy(world.node, "mults")));
  return LAB_TABLE[labName];
}

/** MAZE: the next lab's charisma gate (GAME labyrinth.ts: the lab after the installed maze augs), and charisma under it. */
function labCha(world) {
  return nextLab(world).charismaNeeded;
}

function chaShort(world) {
  let charisma = Number(fieldIfTruthy(fieldIfTruthy(world.player, "skills"), "charisma"));
  if (!charisma) {
    charisma = 0;
  }
  return charisma < labCha(world);
}

/** MAZE while the dnet farm climbs (its exp rate read, lobe/dnet.js farm.expPerS): the bar priced in time. An install wipes
 * the exp, and the gate needs e^(gate / 32m) of it at the level multiplier m (GAME skill.ts). So the bar is the charisma gain
 * whose climb from zero takes the exp still owed now (core/formulas.js breakEvenResetGain): {need}. null: the eased bar stands. An install
 * wipes the dig too, and the walk waits for the longer of the climb and the new dig (they run side by side): redig, while the climb
 * left is no longer than the dig from row zero at the lobe's measured rows a minute (lobe/dnet.js dig.rowsPerMin): a gain install holds. */
function timeNeed(step, world, player) {
  if (player === undefined) {
    player = world.player;
    if (!player) {
      player = {};
    }
  }
  let darknetState = lobeState(world, "dnet");
  if (!darknetState) {
    darknetState = {};
  }
  const expRate = Number(fieldOfOrEmpty(darknetState.farm, "expPerS"));
  const digRate = Number(fieldOfOrEmpty(darknetState.dig, "rowsPerMin"));
  if (step.name !== "MAZE" || !(expRate > 0)) {
    return null;
  }
  const levelMult = fieldOfOrEmpty(player.mults, "charisma") * nodeMultiplier(world, "CharismaLevelMultiplier");
  const exp = fieldOfOrEmpty(player.exp, "charisma");
  let redigSeconds = 0;
  if (digRate > 0) {
    redigSeconds = ((nextLab(world).depth - 1) / digRate) * 60;
  }
  const need = breakEvenResetGain(labCha(world), levelMult, exp);
  const redig = (expForSkill(labCha(world), levelMult) - exp) / expRate <= redigSeconds;
  return { need, redig };
}

function freshNames(items, world) {
  const names = items.map((item) => item.name);
  const fresh = names.filter((name) => !installedNames(world).includes(name));
  return new Set(fresh).size;
}

function nfgOnly(items) {
  return items.length > 0 && items.every((item) => item.name === AUGS.NEUROFLUX);
}

/** The install bar now: timeNeed, else the start (INSTALL_GAIN_LEVEL on LEVEL, COUNT or a NeuroFlux-only batch) less INSTALL_EASE per 10
 * minutes since the install (sinceInstall is hours), floored. */
function startNeed(step, items) {
  if (step.name === "LEVEL" || step.name === "COUNT" || nfgOnly(items)) {
    return INSTALL_GAIN_LEVEL;
  }
  return INSTALL_GAIN;
}

function installNeed(step, world, items = [], timeBar = timeNeed(step, world)) {
  const timedNeed = fieldOfOrEmpty(timeBar, "need");
  if (timedNeed !== null && timedNeed !== undefined) {
    return timedNeed;
  }
  const start = startNeed(step, items);
  let hoursSince = Number(fieldIfTruthy(world.time, "sinceInstall"));
  if (!hoursSince) {
    hoursSince = 0;
  }
  const eased = start - INSTALL_EASE * Math.floor(hoursSince * 6);
  return Math.max(INSTALL_FLOOR, Math.round(eased * 100) / 100);
}

/** The gate a batch completes: The Red Pill in it, a maze aug on the maze route (only a walked lab queues one; the next lab
 * opens on it installed, GAME labyrinth.ts; other routes take it with the next install), or installed + the batch's new names
 * reach the Daedalus count (the maze route has no count: it never goes to Daedalus). */
function batchGate(items, world, step = {}) {
  if (items.some((item) => item.name === AUGS.RED_PILL)) {
    return "pill";
  }
  if (step.route === "maze" && items.some((item) => LAB_AUGS.includes(item.name) && !installedNames(world).includes(item.name))) {
    return "maze";
  }
  const count = installedCount(world);
  const need = daedalusAugsNeeded(world);
  if (step.route !== "maze" && count < need && count + freshNames(items, world) >= need) {
    return "count";
  }
  return null;
}

/** The rep this install that lifts the faction's favor to the donation bar (GAME favor.ts addRepToFavor: an install turns this
 * install's rep into favor; donation.ts:17 the bar is 150 x the node's FavorToDonateToFaction), or null: favor unread, or at
 * the bar (BN8's bar is 0). */
export function repToUnlockDonations(world, faction) {
  const favor = fieldOfOrEmpty(fieldOfOrEmpty(world.factions, faction), "favor");
  const bar = favorNeededToDonate(fieldIfTruthy(world.node, "mults"));
  if (!isFiniteNumber(favor) || favor >= bar) {
    return null;
  }
  return favorToRep(bar) - favorToRep(favor);
}

const DOOR_S = 225; // a favor install and the rejoin; SEQ_S is the press alone

/** The door is the faster way to the ask A (the time test). rho: the rep a second that comes in at the faction when it
 * is worked: the faction lobe's top measured rate this install (kept while it is no target, so the rate does not fall to 0
 * when the slot leaves; rep we made, trades and bribes, is left out of it, lobe/faction/tactics.js sampleRep), plus
 * infiltration's trade rate while this pass's run trades for it (world.infil; the slot's target choice prices each candidate as
 * the faction traded for, repTargets slot). q: the rep a second money buys past the door, the
 * node's top income (feats.incomeTop:
 * the live figure falls to 0 at each install and would move the target back and forth) over a donated point's price (GAME
 * Faction/formulas/donation.ts:9, the node's work multiplier inside). Direct A / rho; by the door d / rho + DOOR_S + A / (rho + q):
 * the door wins when A > (d + DOOR_S x rho) x (1 + rho / q). No income read yet: A > d, and no rate read counts rho 0, the same test.
 * A corp that can bribe the faction (corpBribe) pays rep with no door, so its flow counts in rho on both paths, not in q: its profit a second
 * over $1e9 a rep (GAME Corporation/Actions.ts:646). */
function doorPays(world, faction, need, door) {
  const workRate = doorRate(world, faction);
  const boughtRate = Number(fieldOfOrEmpty(world.feats, "incomeTop")) / dollarsPerRep(world);
  if (boughtRate > 0) {
    return need > (door + DOOR_S * workRate) * (1 + workRate / boughtRate);
  }
  return need > door;
}

/** rho, doorPays' rep a second at the faction: the lobe's rate, infiltration's trades for it and the corp's bribe flow. */
function doorRate(world, faction) {
  let lobeRate = Number(fieldOfOrEmpty(fieldOfOrEmpty(lobeState(world, "faction"), "rates"), faction)) / 3600;
  if (!lobeRate) {
    lobeRate = 0;
  }
  let tradeRate = 0;
  if (fieldOfOrEmpty(world.infil, "faction") === faction) {
    tradeRate = numberOrZero(world.infil.repPerS);
  }
  return lobeRate + tradeRate + bribeRepPerSecond(world, faction);
}

/** The world with this pass's infiltration trades going to the faction: the world in which it is the slot's target. */
function tradedTo(world, faction) {
  // spreading a falsy value adds no fields
  return { ...world, infil: { ...world.infil, faction } };
}

/** The rep a second the corp's bribes can pay at the faction (corpBribe): its profit a second over $1e9 a rep, 0 when it cannot bribe it.
 * A growing corp stops each bribe at the hours-even point (bribeRoom): a bribe of u of its capital costs -ln(1 - u) / k hours of
 * regrowth, so its bribes' lasting flow is profit x u / -ln(1 - u) / $1e9, which at that point is the faction's own rate rho. */
export function bribeRepPerSecond(world, faction) {
  if (!isBribable(faction) || !corpBribe(world, { faction, rep: Infinity })) {
    return 0;
  }
  const corpState = lobeState(world, "corp");
  const flow = Math.max(0, numberOrZero(corpState.profitPerS)) / BRIBE_PER_REP;
  const workRate = Number(fieldOfOrEmpty(fieldOfOrEmpty(lobeState(world, "faction"), "rates"), faction)) / 3600;
  if (Number(corpState.growth) > 1 && workRate > 0) {
    return Math.min(flow, workRate);
  }
  return flow;
}

/** The faction's door for the rep `need` this install, or null: a door only when it is the cheaper way to rep still owed, i.e. `need`
 * reaches past it and past the rep held (held rep buys the asks now), and the corp's bribe cannot pay all of `need` now
 * (on PILL a favor install drops Daedalus, whose invite asks hacking 2500 and $100b again, for rep the bribe buys at once).
 * The door must pay in time (doorPays). */
function doorFor(world, faction, need) {
  const door = repToUnlockDonations(world, faction);
  const have = numberOrZero(fieldOfOrEmpty(fieldOfOrEmpty(world.factions, faction), "rep"));
  const paid = corpBribe(world, { faction, rep: need }); // never name it after the API call: the game's RAM count reads names
  if (door === null) {
    return null;
  }
  if (!doorPays(world, faction, need, door)) {
    return null;
  }
  if (!(need > have)) {
    return null;
  }
  if (paid && paid.money >= (need - have) * BRIBE_PER_REP) {
    return null;
  }
  return door;
}

/** The faction's rep this install reaches its door. */
function doorMet(world, faction, need) {
  if (doorFor(world, faction, need) === null) {
    return false;
  }
  const have = numberOrZero(fieldOfOrEmpty(fieldOfOrEmpty(world.factions, faction), "rep"));
  return have >= repToUnlockDonations(world, faction);
}

/** The Red Pill's rep ask (Infinity with no table: the door stands). */
function pillRep(world, table) {
  if (table && table[AUGS.RED_PILL]) {
    return table[AUGS.RED_PILL].repRequired * nodeMultiplier(world, "AugmentationRepCost");
  }
  return Infinity;
}

/** The faction that sells The Red Pill for rep on this node: Daedalus, else the gang's faction (BN2, GAME FactionHelpers.tsx:187), else
 * another faction that sells it (factionSells), else null, as in BN15, where the labyrinth pays it. Null too once the pill is queued or
 * owned: no rep is owed for it. */
function pillSeller(world, table) {
  const owned = [...installedNames(world), ...queuedNames(world)];
  if (owned.includes(AUGS.RED_PILL)) {
    return null;
  }
  let row = fieldIfTruthy(table, AUGS.RED_PILL);
  if (!row) {
    row = { sellers: [DAEDALUS] };
  }
  const gangName = gangFaction(world);
  let rowSellers = row.sellers;
  if (!rowSellers) {
    rowSellers = [];
  }
  const candidates = [DAEDALUS, gangName, ...rowSellers];
  const seller = candidates.find((faction) => faction && factionSells(world, faction, row, AUGS.RED_PILL));
  if (seller) {
    return seller;
  }
  return null;
}

const GANG_PILL_S = 3600; // the longest climb to the pill that holds a gain install

/** BN2: the gang's faction sells The Red Pill, the gang earns the rest of its rep within GANG_PILL_S, and the gain install would
 * cost more time than the gain saves on that rest: ask / after - left > left x (1 - 1/gain), left = (ask - have) / rate. The install
 * wipes the rep and banks it as favor (GAME Faction.ts:77-85, favor.ts addRepToFavor), so the climb after it runs at
 * after = rate x (1 + favor' / 100) / (1 + favor / 100). rate: the gang lobe's respect a second x faction_rep x (1 + favor / 100) / 75
 * (GAME Gang.ts:156-160, Gang/formulas/formulas.ts:34-37); no rate, no hold. */
function gangNear(world, table, gain) {
  const faction = gangFaction(world);
  let gangRow = fieldOfOrEmpty(world.factions, faction);
  if (!gangRow) {
    gangRow = {};
  }
  const have = numberOrZero(gangRow.rep);
  if (!faction || !table || !(gain > 1)) {
    return false;
  }
  if (!pillSeller(world, table)) {
    return false;
  }
  if (!factionSells(world, faction, table[AUGS.RED_PILL], AUGS.RED_PILL)) {
    return false;
  }
  const respectRate = numberOrZero(fieldOfOrEmpty(lobeState(world, "gang"), "respectPerS"));
  let repMult = fieldOfOrEmpty(fieldOfOrEmpty(world.player, "mults"), "faction_rep");
  if (!repMult) {
    repMult = 1;
  }
  const favorBoost = 1 + numberOrZero(gangRow.favor) / 100;
  const rate = respectRate * repMult * favorBoost / 75;
  const ask = pillRep(world, table);
  const favor = numberOrZero(gangRow.favor);
  const left = (ask - have) / rate;
  const after = (rate * (1 + repToFavor(favorToRep(favor) + have) / 100)) / (1 + favor / 100);
  if (!(rate > 0)) {
    return false;
  }
  if (!(left <= GANG_PILL_S)) {
    return false;
  }
  return ask / after - left > left * (1 - 1 / gain);
}

const BN8_START = 250e6; // GAME Prestige.ts:39, :160: BN8's install resets cash to $250m

/** BN8 after 4S: an install's cost in seconds, the bank's regrow on the book alone (augs do not lift it) from $250m plus the
 * casino win the install gets (casinoDue after each install: the $10b cap in about 2 min): ln(bank /
 * start) over the book's measured return a second (the stock lobe's netPerS over the bank). The gain install goes only when the
 * time its gain saves (hoursLeft on the node's expected length, nodeHours, x (1 - 1/g)) beats it. 0 off BN8, with the rate unread
 * (null), or the bank at most the start; a book that earns 0 or loses never regrows. */
function regrowS(world) {
  let casinoWin = 0;
  if (world.screen && !world.screen.casinoOff) {
    casinoWin = CASINO_CAP;
  }
  const start = BN8_START + casinoWin; // casinoDue's other legs left out
  if (!bitNodeFacts(world).market || bankHeldFor4S(world) || bankTotal(world) <= start) {
    return 0;
  }
  const net = fieldOfOrEmpty(lobeState(world, "stock"), "netPerS");
  if (!isFiniteNumber(net)) {
    return 0;
  }
  if (net > 0) {
    return Math.log(bankTotal(world) / start) / (net / bankTotal(world));
  }
  return Infinity;
}

/** A level step's climb after a gain-g install, in seconds: the exp its gate needs from zero at the new mult (steps.js expNeededAfterInstall)
 * over HGW's exp a second. The bank regrows meanwhile, so the regrow hold counts only the part past it. 0 off a level gate, with
 * the rate or the gate unread, or a climb longer than the node's hours left (hoursLeft on nodeHours): augs bought from the bank
 * finish that climb. */
function climbS(step, world, gain) {
  const seconds = expNeededAfterInstall(step, world, gain) / Number(fieldOfOrEmpty(lobeState(world, "hgw"), "expTotalPerS"));
  if (waitsOnLevel(step, world) && seconds > 0 && seconds <= hoursLeft(world, nodeHours(world)) * 3600) {
    return seconds;
  }
  return 0;
}

/** The hold BN8's bank regrow sets on gain installs; installRule's regrow gives its two times in seconds. */
export const BANK_REGROW_HOLD = "BN8: the bank's regrow costs more than the gain saves";

/** The hold a failed 4S buy sets (sequence.js bought). */
export const FOUR_S_FAILED_HOLD = "the 4S buy failed; retry";

/** Install when the affordable batch multiplies the binding stat by >= the bar (installNeed), or completes a gate.
 * PILL: the gates only (an install drops Daedalus and its rep), and "favor" with any batch: then the pill is donated.
 * pass: os-brain.js's {wait, holdUntil, now, bribing, fourSRoom, fourSHold}. fourSHold: the hold is a failed 4S buy's (S.installSequence.fourS). fourSRoom: a host has room for the 4S buy drone
 * (gate "4s" waits for it). wait: the WAIT SLEEVES leg ("neuroflux" installs the climb's batch, gate "covenant",
 * waiting for KILL INSTALL only; every other leg holds) and KILL INSTALL's hold (S.installSequence.holdUntil; a failed press or buy sets it too).
 * hold: the one reason an install waits: those two, the corp's strike (corpStrikeOpen), a graft near its end that is worth the wait, the Congruity Implant always
 * (an install cancels it and keeps its price), Stanek's window (an install's batch shuts it for the node, GAME CotMG/Helper.tsx:59-74), the founding, then the
 * step's, the money's or a bribe's (bribing) hold on gain installs (gates go past those). timed: the bar does not ease (view.js). installReadySeconds: the seconds to the
 * install when it is ready and the stop that holds it has a known end (KILL INSTALL's, the strike round's, the graft's), else null: a cloud buy pays back before it (market.js cloudLife).
 * holdS: that end, ready or not. */
export function installRule(batch, step, world, table = null, pass = {}) {
  const {
    wait = null,
    holdUntil = 0,
    now: passNow,
    bribing = false,
    fourSRoom = true,
    fourSHold = false,
  } = pass;
  let now = passNow;
  if (now === undefined) {
    now = numberOrZero(fieldIfTruthy(world.time, "now"));
  }
  const climb = wait === "neuroflux"; // the climb's batch saves gym time past its cost (covenant.js covenantWait)
  let items = fieldIfTruthy(batch, "items");
  if (!items) {
    items = [];
  }
  // what the install wipes divides no gain: the IPvGO bonus on the step's stat (GAME Go/Go.ts:35-46: Tetrads' on the blade route's
  // combat stats, the daemon's on LEVEL's hacking level) grows back with play, so it holds an install only while a game still pays
  // more than the batch (steps.js goHold; dividing by it would let no batch pass). Stanek's charge is not priced: an
  // install clears it, but one 1 s charge call sets the record again (GAME CotMG/StaneksGift.ts:34-38, Stanek.ts:50)
  const gain = batchGain(items, step, world);
  const timeBar = timeNeed(step, world);
  const need = installNeed(step, world, items, timeBar);
  // MAZE at the lab's gate: no install wipes a dig that can walk; WIN (the gate open, the breach held): an install drops the level;
  // BN8 before 4S: no gain install
  // corpDue: armed, or in reach (the income past half of what arms it: a gain install resets the cloud the fee is
  // arming on); gates still go, but a count or favor gate waits for the founding while the fee is armed and the
  // income fills it within FEE_WAIT_SECONDS (an install resets cash to $1k, GAME PlayerObjectGeneralMethods.ts:102)
  const money = heldPurchases(step, world).find((hold) => hold.noGain);
  const regrow = {
    costS: regrowS(world) - climbS(step, world, gain),
    savesS: Math.max(0, hoursLeft(world, nodeHours(world)) * 3600 * (1 - 1 / gain)),
  };

  let held = null;
  if (step.name === "PILL") {
    held = "PILL installs on a gate only";
  } else if (step.name === "WIN") {
    held = "WIN: an install drops the level"; // the Eye's install row names it (view.js)
  } else if (climbHold(step, world, gain)) {
    held = `${step.name}: the climb left is shorter than a new one`;
  } else if (goHold(step, world, gain)) {
    if (step.route === "blade") {
      held = "Tetrads' Go bonus still grows";
    }
    else {
      held = "LEVEL: the daemon's Go bonus still grows";
    }
  } else if (bladeOpHold(world, gain)) {
    held = "the black op that runs is worth more than the wait";
  } else if (regrow.costS > regrow.savesS) {
    held = BANK_REGROW_HOLD;
  } else if (step.name === "MAZE" && !chaShort(world)) {
    held = "the lab's dig";
  } else if (money) {
    held = money.noGain;
  } else if (corpDue(step, world, 2)) {
    held = "corporation fee in reach";
  } else if (bribing) {
    held = "a paid bribe lifts the batch's rep";
  }

  // favor: off a hold and until the first door opens (repTargets), any wanted door on a step with rep targets; a gain install waits
  // while one is under its rep: the game banks that rep as favor (GAME Faction.ts:77-85), so the install loses none, but it costs the
  // door one rejoin (DOOR_S). Time price: the door holds only while the time the gain would save on the rep left,
  // (door - have) / rho x (1 - 1/gain), is under DOOR_S; rho 0 or unread: the gain installs. PILL: Daedalus at its own door
  // (one favor install)
  let doors = [];
  if (!held && table && REP_STEPS.includes(step.name) && !doorOpen(world)) {
    doors = shelves(step, world, table).filter((shelf) => shelf.door !== null);
  }
  function doorNear(shelf) {
    if (!(shelf.have < shelf.door)) {
      return false;
    }
    return (shelf.door - shelf.have) / doorRate(world, shelf.faction) * (1 - 1 / gain) < DOOR_S;
  }
  let gainHold = held;
  if (!held) {
    if (doors.some(doorNear)) {
      gainHold = "a rep door is the target: a gain install does not move it";
    }
    else if (gangNear(world, table, gain)) {
      gainHold = "the gang nears the pill";
    }
    else if (fieldOfOrEmpty(timeBar, "redig")) {
      gainHold = "MAZE: the climb left is shorter than a re-dig";
    }
  }

  let pillFaction = null;
  if (step.name === "PILL") {
    pillFaction = pillSeller(world, table);
  }
  let doorReady = false;
  if (step.name === "PILL") {
    if (pillFaction) {
      doorReady = doorMet(world, pillFaction, pillRep(world, table));
    }
  } else {
    doorReady = doors.some((shelf) => doorMet(world, shelf.faction, Infinity));
  }

  // BN8: cash and the book's sale cover the 4S API: the install buys it first, then resets onto a fresh casino bank
  let fourS = null;
  if (bankHeldFor4S(world) && saleBankOf(world) >= fourSCost(world) && fourSRoom) {
    fourS = "4s";
  }
  // BN8 before 4S, the install's casino trip spent: cash + book under half the cap resets onto $250m and a new trip
  let halfBank = null;
  if (bankHeldFor4S(world) && Number(fieldIfTruthy(world.screen, "casinoWon")) > CASINO_CAP && bankTotal(world) < CASINO_CAP / 2) {
    halfBank = "halfBank";
  }

  let gate = null;
  if (climb) {
    gate = "covenant";
  } else {
    if (items.length) {
      gate = batchGate(items, world, step);
    }
    if (!gate) {
      if (doorReady) {
        gate = "favor";
      }
      else if (fourS) {
        gate = fourS;
      }
      else {
        gate = halfBank;
      }
    }
  }

  // the graft holds while the node time its gain (the pick's measure) saves once done, on the hours left at our pace (paceHours), beats the time the wait delays the install's (a gate: all of it),
  // both on one stat: the install's speed is the batch's gain on the graft's step (graftStep: on COUNT the hacking level, not the count's share)
  let graft = fieldIfTruthy(world.augs, "graft");
  if (!graft) {
    graft = {};
  }
  const graftHours = Math.max(0, graftSecondsLeft(world, table)) / 3600;
  const hoursAtPace = hoursLeft(world, paceHours(world));
  const graftMults = fieldOfOrEmpty(fieldOfOrEmpty(table, graft.aug), "x");
  const gainOfGraft = graftGain(graft.aug, graftMults, step, world);
  const graftSaves = (hoursAtPace - graftHours) * (1 - 1 / gainOfGraft);
  let waitShare = 1;
  if (!gate) {
    waitShare = 1 - 1 / batchGain(items, graftStep(step), world);
  }
  const waitCosts = graftHours * waitShare;

  let gift = null;
  if (stanekAction(world, step.route) === "accept") {
    gift = "Stanek's Gift waits to be accepted";
  }
  else if (graftHours * 3600 <= GRAFT_WAIT_SECONDS && graftSaves > waitCosts) {
    gift = "the graft";
  }

  let feeWait = false;
  if ((gate === "count" || gate === "favor") && corpDue(step, world)) {
    feeWait = CORP_FOUNDING_COST - bankTotal(world) <= incomeOf(world) * FEE_WAIT_SECONDS;
  }

  let timedHold = "KILL INSTALL (or a failed press or buy) holds it";
  if (fourSHold) {
    timedHold = FOUR_S_FAILED_HOLD;
  }

  let stop = null;
  if (wait !== null && !climb) {
    stop = `WAIT SLEEVES: ${wait}`;
  } else if (now < holdUntil) {
    stop = timedHold;
  } else if (corpStrikeOpen(world)) {
    stop = "the corp's investment strike";
  } else if (climb) {
    stop = null;
  } else if (gift) {
    stop = gift;
  } else if (feeWait) {
    stop = "corporation fee: the gate waits for the founding";
  }

  const ends = {
    [timedHold]: (holdUntil - now) / 1000,
    "the corp's investment strike": strikeSecondsLeft(world, now),
    "the graft": graftHours * 3600,
  };
  const ready = climb || gate !== null || (items.length > 0 && gain >= need && !gainHold); // only a stop holds it
  let stopEnd = ends[stop];
  if (stopEnd === null || stopEnd === undefined) {
    stopEnd = null;
  }

  let regrowShown = null;
  if (!stop && held === BANK_REGROW_HOLD) {
    regrowShown = regrow;
  }
  let readyS = null;
  if (ready) {
    readyS = stopEnd;
  }
  let holdText = stop;
  if (!holdText) {
    holdText = gainHold;
  }
  const timedValue = fieldOfOrEmpty(timeBar, "need");

  return {
    install: ready && !stop,
    gain,
    need,
    timed: timedValue !== null && timedValue !== undefined,
    gate,
    hold: holdText,
    regrow: regrowShown,
    installReadySeconds: readyS,
    holdS: stopEnd,
  };
}

// ---- the aug batch -----------------------------------------------------------------------------------

/** An aug the step wants: every aug in COUNT, the step's own keys (the hold's climb: its weakest stat), on blade one that lifts
 * the batch's gain (batchGain, the one measure), on a hacking step (hackStep) one that lifts it more than a NeuroFlux level does
 * (its slot raises every later price x1.9, as a level does; its prerequisites: wantedAugs), else
 * hacking, hacking exp, faction rep, hack money (and charisma on MAZE). world: the exp a hacking step's exp mult lifts (expLift). */
export function isWantedAug(row, name, step, world) {
  if (name === AUGS.RED_PILL || name === AUGS.WKS_HARMONIZER || at(step, "COUNT")) {
    return true; // the harmonizer eases every infiltration
  }
  if (step.route === "blade") {
    return batchGain([{ name, x: row.x }], step) > 1;
  }
  if (hackStep(step)) {
    return batchGain([{ name, x: row.x }], step, world) > batchGain([NFG_ONE], step, world);
  }
  let keys = step.keys;
  if (!keys) {
    if (step.name === "MAZE") {
      keys = ["charisma", ...WANTED_X];
    }
    else {
      keys = WANTED_X;
    }
  }
  return keys.some((stat) => isFiniteNumber(fieldIfTruthy(row.x, stat)) && row.x[stat] > 1);
}

/** The names the step wants (isWantedAug) and every prerequisite of one (the game sells no aug before its prerequisites). */
export function wantedAugs(step, world, table) {
  const names = Object.keys(table).filter((name) => isWantedAug(table[name], name, step, world));
  const out = new Set(names);
  for (const name of [...out]) {
    let prerequisites = table[name].prerequisites;
    if (!prerequisites) {
      prerequisites = [];
    }
    for (const prerequisite of prerequisites) {
      out.add(prerequisite);
    }
  }
  return out;
}

/** An invite's condition (data/os-factions.txt, from FactionInfo.tsx inviteReqs) met now, the city aside (the trip gives it);
 * money with the fare on top. A job, a backdoor, kills or an aug count: not met (no trip gives them). */
function reqMet(condition, world) {
  if (condition.all) {
    return condition.all.every((part) => reqMet(part, world));
  }
  if (condition.any) {
    return condition.any.some((part) => reqMet(part, world));
  }
  let player = world.player;
  if (!player) {
    player = {};
  }
  let levels = player.skills;
  if (!levels) {
    levels = {};
  }
  if (condition.requirementKind === "city") {
    return true;
  }
  if (condition.requirementKind === "money") {
    return cashOf(world) >= condition.requiredValue + TRAVEL_PRICE;
  }
  if (condition.requirementKind === "skill") {
    return numberOrZero(levels[condition.skillName]) >= condition.requiredValue;
  }
  if (condition.requirementKind === "combat") {
    return COMBAT_SKILLS.every((stat) => numberOrZero(levels[stat]) >= condition.requiredValue);
  }
  if (condition.requirementKind === "karma") {
    return numberOrZero(player.karma) <= condition.requiredValue; // GAME FactionJoinCondition.ts haveKarma: karma <= n
  }
  return false;
}

function infilOpen(world, city, levels) {
  if (levels === undefined) {
    levels = world.player.skills;
    if (!levels) {
      levels = {};
    }
  }
  return LOCATIONS.some((location) => location.city === city
    && !overCap(rawDifficulty(statSum(levels), location.security, levels.intelligence), INFIL.cap));
}

/** The city to stand in for an invite: a faction not joined, not invited, not `refused` (the join filter), that `wants` (it
 * sells an aug the step wants, jobs.js sellsWanted) and whose invite needs only a city and what is met now (GAME engine.tsx:
 * invites are checked every 10 cycles, 2 s). The city we stand in when it qualifies, else the first with a target
 * infiltration opens at our stats (the trip's wait still earns), else the first. -> {faction, city} or null. */
export function inviteTrip(world, reqs, refused, wants) {
  let requirements = reqs;
  if (!requirements) {
    requirements = {};
  }
  for (const [faction, row] of Object.entries(requirements)) {
    let factionRow = fieldOfOrEmpty(world.factions, faction);
    if (!factionRow) {
      factionRow = {};
    }
    let allRules = fieldIfTruthy(row.requirements, "all");
    if (!allRules) {
      allRules = [];
    }
    const cityRule = allRules.find((condition) => condition.requirementKind === "city");
    if (!cityRule || row.tier !== "open" || factionRow.joined === true || factionRow.invited === true) {
      continue;
    }
    if (refused.includes(faction) || !reqMet(row.requirements, world)) {
      continue;
    }
    if (wants(faction)) {
      const cities = [world.player.city, ...cityRule.cityOrCompany];
      let openCity = cities.find((city) => cityRule.cityOrCompany.includes(city) && infilOpen(world, city));
      if (!openCity) {
        openCity = cityRule.cityOrCompany[0];
      }
      return { faction, city: openCity };
    }
  }
  return null;
}

/** GAME: price = base x node mult x step^queued, step = 1.9 less SF11's cut. */
function stepX(world) {
  const sf11 = numberOrZero(fieldOfOrEmpty(fieldIfTruthy(world.node, "ownedSourceFiles"), 11));
  return PRICE_STEP * SF11_CUT[Math.min(3, sf11)];
}

function priceAt(world, base, queued) {
  return base * nodeMultiplier(world, "AugmentationMoneyCost") * Math.pow(stepX(world), queued);
}

/** The gang's faction (the gang lobe's report), or null. */
export function gangFaction(world) {
  let gangState = lobeState(world, "gang");
  if (!gangState) {
    gangState = {};
  }
  const result = gangState.faction;
  if (result) {
    return result;
  }
  return null;
}

/** The faction offers `name` (GAME FactionHelpers.tsx:179-215 getFactionAugmentationsFiltered). The gang's faction: no special
 * aug (NeuroFlux included) nor the Congruity Implant (:178), The Red Pill in BN2 only, every aug more than one faction sells, its own, and the single-faction
 * rest only where GangUniqueAugs is 1 (below 1 a seeded draw picks them: not modelled, so not counted). BN15's Daedalus never
 * sells The Red Pill (the fifth labyrinth pays it). NeuroFlux: every faction but three. Else the faction's own list. */
export function factionSells(world, faction, row, name) {
  let ownList = fieldIfTruthy(row, "sellers");
  if (!ownList) {
    ownList = [];
  }
  const own = ownList.includes(faction);
  const nodeNumber = fieldIfTruthy(world.node, "bitNodeNumber");
  if (faction === gangFaction(world)) {
    if (name === AUGS.RED_PILL) {
      return nodeNumber === 2;
    }
    let gangUniqueAugs = fieldOfOrEmpty(fieldIfTruthy(world.node, "mults"), "GangUniqueAugs");
    if (gangUniqueAugs === null || gangUniqueAugs === undefined) {
      gangUniqueAugs = 1;
    }
    const uniqueAugs = Number(gangUniqueAugs) >= 1;
    if (!row) {
      return false;
    }
    if (row.special === true) {
      return false;
    }
    if (name === AUGS.CONGRUITY) {
      return false;
    }
    if (own) {
      return true;
    }
    let rowSellers = row.sellers;
    if (!rowSellers) {
      rowSellers = [];
    }
    return rowSellers.length > 1 || uniqueAugs;
  }
  if (name === AUGS.NEUROFLUX) {
    return !NFG_SELLERS_NOT.includes(faction);
  }
  if (!own) {
    return false;
  }
  return !(name === AUGS.RED_PILL && nodeNumber === 15);
}

/** The joined faction with the most rep that sells `name`, {f, rep}: the batch counts this rep and the buy goes to this faction
 * (sequence.js bought), so they cannot disagree. */
export function topSeller(world, row, name) {
  const sellers = joinedRows(world).filter(([faction]) => factionSells(world, faction, row, name));
  let best = { f: null, rep: -1 };
  for (const [faction, factionRow] of sellers) {
    let rep = Number(factionRow.rep);
    if (!rep) {
      rep = 0;
    }
    if (rep > best.rep) {
      best = { f: faction, rep };
    }
  }
  return best;
}

/** The rep `need` for `name` is met: a joined seller holds it, or a public corp pays a bribable seller's whole shortfall now
 * (corpBribe: half its funds an ask). Rep the corp can buy at once never binds; cash does. */
export function repIsMet(world, row, name, need) {
  if (topSeller(world, row, name).rep >= need) {
    return true;
  }
  return joinedRows(world).some(([faction, factionRow]) => {
    if (!isBribable(faction)) {
      return false;
    }
    if (!factionSells(world, faction, row, name)) {
      return false;
    }
    const offered = numberOrZero(fieldOfOrEmpty(corpBribe(world, { faction, rep: need }), "money"));
    return offered >= (need - numberOrZero(factionRow.rep)) * BRIBE_PER_REP;
  });
}

/** The queue as a batch (marked queued: a $0 aug such as The Red Pill is still one to buy when it is not). */
export function queueAsBatch(world, table) {
  const items = queuedNames(world).map((name) => {
    let row = table[name];
    if (!row) {
      row = {};
    }
    let mults = row.x;
    if (!mults) {
      mults = {};
    }
    return {
      name,
      x: mults,
      cost: 0,
      queued: true,
      free: row.moneyPrice === 0,
    };
  });
  return { items };
}

/** What the install sequence would buy now (REF faction-manager 555-576): the queue, then wanted augs with the rep met,
 * by price in the batch (an SoA aug at its rung of the 7x ladder, the harmonizer first) dearest first, each prerequisite
 * first, then NeuroFlux until the cash ends. Cash = cash + the stock book (the sequence sells it first). COUNT: pass prices
 * the fewest, cheapest names that pass the bar (or one fewer and a NeuroFlux level), bought dearest first; they go first
 * when the bank covers them and the batch as bought fails the bar, behind the earning names that still let it pass. only: the names it may pick (null: all).
 * A $0 name is free: it rides along last, after NeuroFlux, and batchGain counts none, so it passes no batch alone. -> {items, nfg, cost, pass}. */
export function augBatch(world, step, table, bank = bankTotal(world), only = null) {
  const owned = [...installedNames(world), ...queuedNames(world)];
  const harmonizer = AUGS.WKS_HARMONIZER;
  const queuedCount = queuedK(world);
  const soaStart = soaHeld(world);

  // the price ranks, holds and buys
  function priceOf(name, queued, soaCount) {
    if (isSoa(name)) {
      return table[name].moneyPrice * SOA_COST_X ** soaCount;
    }
    return priceAt(world, table[name].moneyPrice, queued);
  }
  // root first; the harmonizer opens the SoA ladder
  function prerequisitesOf(name) {
    if (isSoa(name) && name !== harmonizer) {
      return [harmonizer];
    }
    let prerequisites = table[name].prerequisites;
    if (!prerequisites) {
      prerequisites = [];
    }
    return [...prerequisites].reverse();
  }
  function isOpen(name) {
    if (owned.includes(name)) {
      return false;
    }
    if (name === AUGS.NEUROFLUX) {
      return false;
    }
    if (!only) {
      return true;
    }
    return only.includes(name);
  }
  const want = wantedAugs(step, world, table);

  const picks = Object.keys(table).filter((name) => isOpen(name) && table[name].moneyPrice > 0 && want.has(name));
  picks.sort((first, second) => (second === harmonizer) - (first === harmonizer));
  // the free names, wanted or not
  const gifts = Object.keys(table).filter((name) => isOpen(name) && table[name].moneyPrice === 0
    && topSeller(world, table[name], name).rep >= augRepCost(world, name, table[name]));
  const soas = picks.filter(isSoa);
  function rungOf(name) {
    return soaStart + soas.indexOf(name);
  }
  const list = picks.filter((name) => {
    const sellerHas = topSeller(world, table[name], name).rep;
    return sellerHas >= augRepCost(world, name, table[name], rungOf(name));
  });
  list.sort((first, second) => priceOf(second, queuedCount, rungOf(second)) - priceOf(first, queuedCount, rungOf(first)));

  function buyAll(names, cash, levels = Infinity) {
    const taken = new Set(owned);
    const items = queueAsBatch(world, table).items;
    let queued = queuedCount;
    let soaCount = soaStart;
    function buyOne(name) {
      const cost = priceOf(name, queued, soaCount);
      if (taken.has(name) || cost > Math.max(0, cash)) {
        return;
      }
      if (!prerequisitesOf(name).every((prerequisite) => taken.has(prerequisite))) {
        return;
      }
      cash -= cost;
      taken.add(name);
      if (isSoa(name)) {
        soaCount += 1;
      }
      else {
        queued += 1;
      }
      let mults = table[name].x;
      if (!mults) {
        mults = {};
      }
      items.push({
        name,
        x: mults,
        cost,
        f: topSeller(world, table[name], name).f,
        free: cost === 0,
      });
    }
    for (const name of names) {
      // prerequisites first
      for (const prerequisite of prerequisitesOf(name)) {
        if (list.includes(prerequisite)) {
          buyOne(prerequisite);
        }
      }
      // a prerequisite alone is bought on its wanted name's turn only
      if (isWantedAug(table[name], name, step, world)) {
        buyOne(name);
      }
    }
    const nfg = buyNfg(
      world,
      table,
      cash,
      queued,
      items,
      null,
      Infinity,
      levels,
    );
    // the free names last: a queued $0 aug lifts every later price x1.9 (GAME AugmentationHelpers.ts:46-51)
    for (const name of gifts) {
      buyOne(name);
    }
    return { items, neurofluxLevels: nfg };
  }

  function passes(candidate) {
    if (batchGain(candidate.items, step, world) >= installNeed(step, world, candidate.items)) {
      return true;
    }
    return batchGate(candidate.items, world) === "count";
  }
  function cheapNames(count) {
    return list.slice(Math.max(0, list.length - count));
  }
  function sumCost(candidate) {
    let total = 0;
    for (const item of candidate.items) {
      total = total + item.cost;
    }
    return total;
  }
  // the cheapest batch of the `count` cheapest names, or of one fewer and a NeuroFlux level, that passes; null if none does
  function cheapestPass(count) {
    const options = [buyAll(cheapNames(count), Infinity, 0)];
    if (count) {
      options.push(buyAll(cheapNames(count - 1), Infinity, 1));
    }
    const passing = options.filter((option) => passes(option));
    passing.sort((first, second) => sumCost(first) - sumCost(second));
    const result = passing[0];
    if (result) {
      return result;
    }
    return null;
  }

  let passBatch = null;
  if (step.name === "COUNT") {
    for (let j = 0; !passBatch && j <= list.length + 1; j++) {
      passBatch = cheapestPass(j);
    }
  }
  let pass = null;
  if (passBatch) {
    pass = sumCost(passBatch);
  }

  // COUNT buys the names that earn first (a stable sort: dearest first inside each group); the pass search above stays on the price order
  let order = list;
  if (at(step, "COUNT")) {
    order = [...list];
    order.sort((first, second) => earns(step, table[second], second) - earns(step, table[first], first));
  }
  // the pass's names are the cheapest and may earn nothing: the earning names, cheapest first, go ahead of them while the batch still passes
  const lead = order.filter((name) => earns(step, table[name], name));
  lead.reverse();
  function withPass(leadCount) {
    const leadNames = lead.slice(0, leadCount);
    const passItems = passBatch.items.filter((item) => !item.queued && !item.free && item.name !== AUGS.NEUROFLUX);
    const passNames = passItems.map((item) => item.name);
    return buyAll([...leadNames, ...passNames, ...order], bank);
  }

  let chosen;
  if (passBatch && pass <= bank && !passes(buyAll(order, bank))) {
    const options = [];
    for (let leadCount = lead.length; leadCount > 0; leadCount--) {
      options.push(withPass(leadCount));
    }
    chosen = options.find((option) => passes(option));
    if (!chosen) {
      chosen = withPass(0);
    }
  } else {
    chosen = buyAll(order, bank);
  }
  return { ...chosen, cost: sumCost(chosen), pass };
}

function stockRow(world) {
  const liveRow = fieldOfOrEmpty(world.reports, "stock");
  if (liveRow) {
    return liveRow;
  }
  const lastRow = fieldOfOrEmpty(world.lastSeen, "stock");
  if (lastRow) {
    return lastRow;
  }
  return {};
}

export function bankTotal(world) {
  return cashOf(world) + numberOrZero(stockRow(world).value);
}

/** Cash and what the book sells for a tick from now at the worst (the stock lobe's liquidation supply). */
function saleBankOf(world) {
  let supply = stockRow(world).supply;
  if (!supply) {
    supply = {};
  }
  return cashOf(world) + numberOrZero(fieldOfOrEmpty(supply.money, "liquidation"));
}

/** The queued augs that raise the price step (GAME AugmentationHelpers.ts:46-51): SoA and maze augs do not. */
function queuedK(world) {
  return queuedNames(world).filter((name) => !isSoa(name) && !LAB_AUGS.includes(name) && name !== THREAD_AUG).length;
}

/** NeuroFlux levels with the rest of the cash: level = installed + queued + bought, rep from the best seller.
 * usd: the price of a rep point bought by donation (Infinity: the rep must be met; 0: the rep is left to work). */
function buyNfg(world, table, cash, queued, items, rep = null, usd = Infinity, levels = Infinity) {
  const row = table[AUGS.NEUROFLUX];
  if (!row) {
    return 0;
  }
  const best = topSeller(world, row, AUGS.NEUROFLUX);
  if (rep === null || rep === undefined) {
    rep = best.rep;
  }
  const levelsHeld = numberOrZero(fieldIfTruthy(world.augs, "neurofluxLevel"));
  let level = levelsHeld + queuedNames(world).filter((name) => name === AUGS.NEUROFLUX).length;
  let count = 0;
  while (true) {
    const levelX = Math.pow(NEUROFLUX_LEVEL_MULTIPLIER, level);
    const cost = priceAt(world, row.moneyPrice * levelX, queued);
    const need = row.repRequired * levelX * nodeMultiplier(world, "AugmentationRepCost");
    let gift = 0;
    if (!(rep >= need)) {
      gift = usd * (need - rep);
    }
    if (count >= levels || cost + gift > cash || !Number.isFinite(cost)) {
      return count; // an Infinity bank ends at the price's overflow
    }
    cash -= cost + gift;
    rep = Math.max(rep, need);
    queued += 1;
    level += 1;
    count += 1;
    let mults = row.x;
    if (!mults) {
      mults = {};
    }
    items.push({
      name: AUGS.NEUROFLUX,
      x: mults,
      cost,
      rep: need,
      f: best.f,
    });
  }
}

// ---- rep target, reserve, spending --------------------------------------------------------------------

/** PROGRAMS to COUNT, DAEDALUS, MAZE and LEVEL (an install wipes the openers, so PROGRAMS comes back): the joined, workable faction
 * repTargets puts first (a favor door, else the least rep left to an aug that lifts batchGain); PILL: the pill's seller (pillSeller),
 * none when no faction sells it or it is queued or owned; else none. */
export function repTarget(step, world, table) {
  let seller = null;
  if (at(step, "PILL")) {
    seller = pillSeller(world, table);
  }
  let door = null;
  // under the bar: the rep this install for the bar
  if (step.name === "PILL" && seller) {
    door = doorFor(tradedTo(world, seller), seller, pillRep(world, table));
  }
  if (door !== null) {
    return { faction: seller, rep: door, why: "favor: install" };
  }
  if (at(step, "PILL")) {
    if (!seller) {
      return null;
    }
    let rep = 0;
    if (table[AUGS.RED_PILL]) {
      rep = pillRep(world, table);
    }
    return { faction: seller, rep, why: "the Red Pill" };
  }
  if (!REP_STEPS.includes(step.name) && step.also !== "COUNT") {
    return null;
  }
  // none (an aug the batch would not buy is no target; on COUNT every new name lifts the count): NeuroFlux under a
  // hacking-level gate or on MAZE (it lifts charisma too), else no target (the slot takes a class, infiltration sells for the step's purchase)
  const targets = repTargets(
    step,
    world,
    table,
    false,
    true,
  );
  const first = targets[0];
  if (first) {
    return first;
  }
  if ((waitsOnLevel(step, world) || step.name === "MAZE") && !casinoDue(world)) {
    return neurofluxTarget(step, world, table);
  }
  return null;
}

const REP_STEPS = ["PROGRAMS", "SYSTEMS", "COUNT", "DAEDALUS", "MAZE", "LEVEL"];

/** On COUNT a name counts the same whatever it does: the names that earn are those the route's next steps want. */
function earns(step, row, name) {
  return isWantedAug(row, name, { route: step.route });
}

/** The augs a hacking step wants (wantedAugs), or null on any other step. */
function hackWants(step, world, table) {
  if (hackStep(step)) {
    return wantedAugs(step, world, table);
  }
  return null;
}

/** Each joined workable faction's shelf on this step: its rep this install, the rep asks of its unowned augs that lift the
 * install's stat (SoA aside), and its door: repToUnlockDonations while those asks reach past it (favor is the one
 * thing money cannot buy: work to the door, install, then donate for the rest), else null. COUNT: the asks of the names that
 * earn (all: of every name, once no earning name is short of rep). slot: each door is priced as the slot's target's, with
 * this pass's infiltration trades going to it. */
function shelves(step, world, table, all = false, want = hackWants(step, world, table), slot = false) {
  const repX = nodeMultiplier(world, "AugmentationRepCost");
  const owned = new Set([...installedNames(world), ...queuedNames(world)]);
  // a hacking step: the batch's own names
  function lifts(row, name) {
    if (want) {
      return want.has(name);
    }
    return batchGain([{ name, x: row.x }], step, world) > 1;
  }
  const workable = joinedRows(world).filter(([faction]) => isBribable(faction));
  return workable.map(([faction, factionRow]) => {
    // The Red Pill counts on every step where a faction offers it outside Daedalus (BN2's gang): it is the win's gate
    const askRows = Object.entries(table).filter(([name, row]) => {
      if (!factionSells(world, faction, row, name)) {
        return false;
      }
      if (owned.has(name) || isSoa(name) || name === AUGS.NEUROFLUX) {
        return false;
      }
      if (all) {
        return true;
      }
      let counts;
      if (at(step, "COUNT")) {
        counts = earns(step, row, name);
      }
      else {
        counts = lifts(row, name);
      }
      if (counts) {
        return true;
      }
      return name === AUGS.RED_PILL && faction !== DAEDALUS;
    });
    const asks = askRows.map(([, row]) => row.repRequired * repX);
    // the gang's faction: no work, no donation (GAME Singularity.ts:809, :934): no door, ordered with the factions the slot leaves
    const gang = faction === gangFaction(world);
    let doorNeed = null;
    if (!gang) {
      doorNeed = repToUnlockDonations(world, faction);
    }
    let have = Number(factionRow.rep);
    if (!have) {
      have = 0;
    }
    let door = null;
    if (!gang) {
      let doorWorld = world;
      if (slot) {
        doorWorld = tradedTo(world, faction);
      }
      door = doorFor(doorWorld, faction, Math.max(0, ...asks));
    }
    let open = gang;
    if (!gang) {
      open = isFiniteNumber(factionRow.favor) && doorNeed === null;
    }
    return {
      faction,
      have,
      asks,
      door,
      open,
    };
  });
}

/** A faction we know (joined or not) takes donations on this node: favor at the bar, workable, not the gang's (GAME
 * Singularity.ts:934-960). */
function doorOpen(world) {
  return factionRows(world).some(([faction, factionRow]) => {
    if (!isBribable(faction)) {
      return false;
    }
    if (faction === gangFaction(world)) {
      return false;
    }
    if (!factionRow || !isFiniteNumber(factionRow.favor)) {
      return false;
    }
    return repToUnlockDonations(world, faction) === null;
  });
}

/** Each joined workable faction's target. Until the first door opens (one faction is taken to donation favor first):
 * its door while under it, doors first. After it: the least of its door and its least ask above its
 * rep (a door only when nothing cheaper is left), least rep left first. Factions under the donation bar always come first
 * (no faction donations pay is worked while one under the bar can earn favor). The first is the slot's;
 * the sleeves take the rest (one sleeve a faction, GAME Sleeve.ts); the faction lobe prices donations for each.
 * MAZE with the NeuroFlux seller's door open: after those, the factions short of rep for a hacking aug (WANTED_X), in the same order.
 * slot: the slot's choice, each faction's door priced with the trades going to it (shelves). */
export function repTargets(step, world, table, all = false, slot = false) {
  const out = shelfTargets(
    step,
    world,
    table,
    all,
    undefined,
    slot,
  );
  if (step.name !== "MAZE" || !nfgDoorOpen(world, table)) {
    return out;
  }
  const hackingWants = wantedAugs({ ...step, keys: WANTED_X }, world, table);
  const hackingTargets = shelfTargets(
    step,
    world,
    table,
    false,
    hackingWants,
    slot,
  );
  const newTargets = hackingTargets.filter((target) => !out.some((known) => known.faction === target.faction));
  return [...out, ...newTargets];
}

function shelfTargets(step, world, table, all, want, slot) {
  const first = !doorOpen(world);
  const out = [];
  const shelfList = shelves(
    step,
    world,
    table,
    all,
    want,
    slot,
  );
  for (const shelf of shelfList) {
    const above = shelf.asks.filter((ask) => ask > shelf.have);
    const under = shelf.door !== null && shelf.have < shelf.door;
    let rep = null;
    if (under && (first || !above.length)) {
      rep = shelf.door;
    } else if (above.length) {
      let ceiling = Infinity;
      if (under) {
        ceiling = shelf.door;
      }
      rep = Math.min(...above, ceiling);
    }
    if (rep !== null) {
      out.push({
        faction: shelf.faction,
        rep,
        left: rep - shelf.have,
        door: first && rep === shelf.door,
        open: shelf.open,
      });
    }
  }
  // no earning name is short of rep: any name fills the count
  if (!out.length && !all && at(step, "COUNT")) {
    return shelfTargets(
      step,
      world,
      table,
      true,
      undefined,
      slot,
    );
  }
  out.sort((firstTarget, secondTarget) => {
    // factions not yet open first, then door targets, then the least rep left
    let order = firstTarget.open - secondTarget.open;
    if (order) {
      return order;
    }
    order = secondTarget.door - firstTarget.door;
    if (order) {
      return order;
    }
    return firstTarget.left - secondTarget.left;
  });
  return out.map(({ faction, rep }) => ({ faction, rep }));
}

/** The joined workable NeuroFlux seller with the most favor, as [faction, row], or []. */
function nfgSeller(world, table) {
  const sellers = joinedRows(world).filter(([faction]) => {
    return factionSells(world, faction, table[AUGS.NEUROFLUX], AUGS.NEUROFLUX) && isBribable(faction);
  });
  sellers.sort(([, firstRow], [, secondRow]) => numberOrZero(secondRow.favor) - numberOrZero(firstRow.favor));
  const result = sellers[0];
  if (result) {
    return result;
  }
  return [];
}

function nfgDoorOpen(world, table) {
  const [faction, factionRow] = nfgSeller(world, table);
  if (!faction) {
    return false;
  }
  return isFiniteNumber(factionRow.favor) && repToUnlockDonations(world, faction) === null;
}

/** NeuroFlux at the joined workable seller with the most favor: the rep of the levels cash - reserve buys, a donation's
 * price counted per level where favor allows it (so the rep bought never takes the levels' own cash); n: those levels. */
export function neurofluxTarget(step, world, table) {
  const [faction, factionRow] = nfgSeller(world, table);
  if (!faction) {
    return null;
  }
  let usd = 0;
  if (Number(factionRow.favor) >= favorNeededToDonate(fieldIfTruthy(world.node, "mults"))) {
    usd = dollarsPerRep(world);
  }
  const items = [];
  buyNfg(
    world,
    table,
    bankTotal(world) - reserveOf(step, world, table),
    queuedK(world),
    items,
    numberOrZero(factionRow.rep),
    usd,
  );
  if (!items.length) {
    return null;
  }
  return {
    faction,
    rep: items[items.length - 1].rep,
    why: "NeuroFlux",
    n: items.length,
  };
}

export const CASINO_STAKE = 225e3; // the casino's fare + roulette's $25k minimum

const CASINO_TRIP_S = 70; // a casino job takes 58-70 s of the screen, travel on top

/** GAME Casino/Game.ts:14 bans past $10b of moneySourceA.casino, which every install resets: the trip is due on any step
 * while its $10b is worth the trip, i.e. the income (HGW + corp dividends) needs longer than the trip to earn it, and
 * never on the sleeve hold's climb (after the pill: its installs come minutes apart).
 * A corp's dividend unread (dividendUnread) waits for its read. The cash leg counts only the cash not won at the casino this install.
 */
export function casinoDue(world) {
  const won = numberOrZero(fieldIfTruthy(world.screen, "casinoWon"));
  let climb = false;
  if (isSleeveHoldNode(world)) {
    let installed = fieldIfTruthy(world.augs, "installed");
    if (!installed) {
      installed = [];
    }
    climb = installed.includes(AUGS.RED_PILL);
  }
  if (!world.screen) {
    return false;
  }
  if (world.screen.casinoOff) {
    return false;
  }
  if (won > CASINO_CAP) {
    return false;
  }
  if (!(cashOf(world) - Math.max(0, won) < CASINO_CAP)) {
    return false;
  }
  if (dividendUnread(world)) {
    return false;
  }
  if (climb) {
    return false;
  }
  return incomeOf(world) * CASINO_TRIP_S < CASINO_CAP;
}

/** The holds: the purchases an install would wipe the cash for, in order; the first is the step's named purchase.
 * The casino stake while due; BN8 before 4S the 4S API; the corp fee while corpDue; COUNT the batch that passes the bar
 * (augBatch's pass) at once, held cash buys only RAM that pays back first (market.js paysBack); PROGRAMS TOR, then the
 * opener; DAEDALUS $100b while the level leg is in reach (met, or levelInReach), and once it is met no gain install (it wipes
 * the level that is met and the cash that is short; before it a gain install lifts the level). keep: the dollars the reserve holds while the row stands, named or not (BN8: the whole bank, which
 * no spender but the stock lobe takes, orders.js; the casino: its whole bankroll, jobs.js wants); noGain: the hold no gain install passes (installRule). */
export function heldPurchases(step, world, table = null) {
  let batchCost = 0;
  if (step.name === "COUNT" && table) {
    batchCost = augBatch(world, step, table).pass;
    if (!batchCost) {
      batchCost = 0;
    }
  }
  const opener = PORT_OPENERS.find((program) => {
    let programs = fieldIfTruthy(world.net, "programs");
    if (!programs) {
      programs = [];
    }
    return !programs.includes(program);
  });
  const list = [];
  if (casinoDue(world)) {
    list.push({ what: "casino", cost: CASINO_STAKE, keep: cashOf(world) });
  }
  if (bankHeldFor4S(world)) {
    list.push({
      what: "4S API",
      cost: fourSCost(world),
      keep: cashOf(world),
      noGain: "BN8: the bank waits for 4S",
    });
  }
  if (corpDue(step, world)) {
    list.push({
      what: "corporation fee",
      cost: CORP_FOUNDING_COST,
      keep: CORP_FOUNDING_COST,
      noGain: "corporation fee",
    });
  }
  if (batchCost > 0) {
    list.push({ what: "aug batch", cost: batchCost });
  }
  if (step.name === "PROGRAMS" && !(world.net && world.net.tor === true)) {
    list.push({ what: "TOR", cost: TOR_PRICE });
  }
  if (step.name === "PROGRAMS" && opener) {
    list.push({ what: opener, cost: PROGRAMS[opener].price });
  }
  if (step.name === "DAEDALUS" && (daedalusLevelMet(world) || levelInReach(step, world))) {
    let noGain = false;
    if (daedalusLevelMet(world)) {
      noGain = "Daedalus: the level is met, the $100b is short";
    }
    list.push({ what: "Daedalus", cost: DAEDALUS_MONEY, noGain });
  }
  return list;
}

/** The step's one named purchase (the first hold), or null. */
export function namedPurchase(step, world, table = null) {
  const firstHold = heldPurchases(step, world, table)[0];
  if (firstHold) {
    return firstHold;
  }
  return null;
}

/** What the shop buys now (not in OPEN or while the casino is due): TOR, then the openers cash covers, cheapest first, the
 * darknet navigator ($50m) before SQLInject.exe ($250m: the dark net earns from the first minutes). -> {items, cost}. */
const NAV = "DarkscapeNavigator.exe";
const SQL = "SQLInject.exe";

export function shopList(step, world) {
  let cost = 0;
  const items = [];
  let owned = fieldIfTruthy(world.net, "programs");
  if (!owned) {
    owned = [];
  }
  let torPart = ["tor"];
  if (world.net && world.net.tor === true) {
    torPart = [];
  }
  const programOrder = [...PORT_OPENERS.filter((program) => program !== SQL), NAV, SQL];
  const missing = programOrder.filter((program) => !owned.includes(program));
  const list = [...torPart, ...missing];
  let toBuy = list;
  if (step.name === "OPEN" || casinoDue(world)) {
    toBuy = [];
  }
  for (const item of toBuy) {
    let price;
    if (item === "tor") {
      price = TOR_PRICE;
    }
    else {
      price = PROGRAMS[item].price;
    }
    if (cost + price > cashOf(world)) {
      break;
    }
    cost += price;
    items.push(item);
  }
  return { items, cost };
}

/** REF daemon 234-248: the named purchase's cost once cash + book is at least half of it (an install wipes held cash, so only a
 * gate within reach this cycle is held; below it cash buys what outlives the install), else 0; PROGRAMS, SYSTEMS and COUNT
 * (its buy is named only in reach) from the start.
 * At least the shop's list: no other spender may take it in the same pass. At least each hold's keep (the max, never a sum). */
export function reserveOf(step, world, table = null, list = heldPurchases(step, world, table)) {
  return reserveParts(step, world, table, list)[0][0];
}

/** The fare float (targets.js FARE_FLOAT) up to what the book holds: no spender takes it, the book sells it back (orders.js owed).
 * None on a dust book: one under a sale's commission never sells (plan/stock/trader.js money sale). */
export function fareFloat(world) {
  const book = bankTotal(world) - cashOf(world);
  if (book > COMMISSION) {
    return Math.min(FARE_FLOAT, book);
  }
  return 0;
}

/** The reserve's parts [[dollars, what]], the largest first: the Eye names the one that binds (view.js). list: heldPurchases'. */
export function reserveParts(step, world, table = null, list = heldPurchases(step, world, table)) {
  let buy = list[0];
  if (!buy) {
    buy = null;
  }
  const atOnce = step.name === "PROGRAMS" || step.name === "SYSTEMS" || step.name === "COUNT";
  // the keeps last-first: on a tie the corp fee names the reserve before BN8's bank
  const kept = list.filter((hold) => hold.keep !== undefined);
  kept.reverse();
  const keeps = kept.map((hold) => [hold.keep, hold.what]);
  let buyCost = 0;
  if (buy && (atOnce || bankTotal(world) >= buy.cost / 2)) {
    buyCost = buy.cost;
  }
  let buyWhat = null;
  if (buy) {
    buyWhat = buy.what;
  }
  const parts = [
    [0, null],
    [buyCost, buyWhat],
    [shopList(step, world).cost, "shop list"],
    ...keeps,
    [fareFloat(world), "fare float"],
  ];
  parts.sort((first, second) => second[0] - first[0]);
  return parts;
}

// ---- the income (the level gate: steps.js) -------------------------------------------------------------------------

function corpWanted(world) {
  const corpOn = systemsOf(world).corp;
  if (!corpOn) {
    return corpOn;
  }
  return !(world.systems && world.systems.corp && world.systems.corp.present === true);
}

/** The income a second that fills the bank, the one figure every rule reads: the money that landed over
 * the last 5 minutes by the game's own tracker (lobe/hgw/state.js: hack money, and otherPerS: infiltration sales, darknet
 * loot, gang, hacknet and the rest), our cut of the corp's dividends (lobe/corp.js otherIncomePerS) and the stock book's
 * return (lobe/stock/core.js netPerS, a loss counts 0). null: not measured yet, so nothing is held or bought on it. */
export function incomeOf(world, hgw) {
  if (hgw === undefined) {
    hgw = lobeState(world, "hgw");
    if (!hgw) {
      hgw = {};
    }
  }
  if (hgw.incomePerS === null || hgw.incomePerS === undefined) {
    return null;
  }
  let otherPart = hgw.otherPerS;
  if (!otherPart) {
    otherPart = 0;
  }
  const hgwPart = hgw.incomePerS + otherPart;
  const corpPart = Math.max(0, numberOrZero(fieldOfOrEmpty(lobeState(world, "corp"), "otherIncomePerS")));
  const stockPart = Math.max(0, numberOrZero(fieldOfOrEmpty(lobeState(world, "stock"), "netPerS")));
  return hgwPart + (corpPart + stockPart);
}

// ---- the corp ----------------------------------------------------------------------------------------------

/** The corp fee is the named purchase, held, and no gain install runs: the corp wanted and not free (BN3),
 * not on DAEDALUS once the invite's level leg is met (the $100b is held for the invite, the join first, the
 * corp after; the count leg is met on DAEDALUS), once the income (incomeOf) fills the shortfall (cash + book) within CORP_FEE_S, on
 * every step but WIN, and only while that income can grow or the bank fills without HGW: HGW's GB price above 0 (RAM binds, so a
 * buy that pays back raises it: market.js paysBack; with RAM idle the price is 0 and the hold would let nothing through),
 * the fee half filled (then the rest fills within the window at today's income, and a price that flickers to 0
 * cannot disarm it), or the income past HGW's (book, hacknet, dividends) fills it within the window alone (BN9).
 * On WIN only on the sleeve hold's node (any 10.x with a Covenant buy left), from $0: waiting is all that is left there and
 * its dividends pay the bodies and memory.
 * No latch: nothing spends the held cash but a buy that pays back, so the fee disarms only if the income falls.
 * reach 2: "in reach" (installRule's hold only, no cash held): the income fills the shortfall within twice the window. It ends
 * as the armed one does (RAM idle, the income falls, DAEDALUS's level met, the founding); it cannot stand for good: its cash
 * buys RAM that pays back until none is left to buy, then the bank grows at an income past half the arming one, which arms
 * the fee within CORP_FEE_S. */
export function corpDue(step, world, reach = 1, hgw) {
  if (hgw === undefined) {
    hgw = lobeState(world, "hgw");
    if (!hgw) {
      hgw = {};
    }
  }
  const corpOn = corpWanted(world);
  if (!corpOn) {
    return corpOn;
  }
  if (bitNodeFacts(world).corpFree === true) {
    return false;
  }
  if (step.name === "WIN") {
    return isSleeveHoldNode(world);
  }
  if (step.name === "DAEDALUS" && daedalusLevelMet(world)) {
    return false;
  }
  if (!feeFills(world, incomeOf(world) * reach)) {
    return false;
  }
  if (Number(hgw.gbPricePerS) > 0) {
    return true;
  }
  if (bankTotal(world) >= CORP_FOUNDING_COST / 2) {
    return true;
  }
  return feeFills(world, (incomeOf(world) - numberOrZero(hgw.incomePerS)) * reach);
}

/** The income `perS` fills the fee's shortfall (cash + book) within CORP_FEE_S. */
function feeFills(world, perS) {
  return CORP_FOUNDING_COST - bankTotal(world) <= perS * CORP_FEE_S;
}

/** Found the corp: BN3 at once, elsewhere on the pass cash covers the fee corpDue holds. */
export function shouldFoundCorp(step, world) {
  const corpOn = corpWanted(world);
  if (!corpOn) {
    return corpOn;
  }
  if (bitNodeFacts(world).corpFree === true) {
    return true;
  }
  const due = corpDue(step, world);
  if (!due) {
    return due;
  }
  return cashOf(world) >= CORP_FOUNDING_COST;
}

/** The most a bribe pays before the corp hours it costs pass the rep hours it saves. Capital C = profit x 3600 / k compounds
 * at k = ln(growth an hour), so taking M sets the corp back -ln(1 - kM/C) / k hours; M buys M / $1e9 rep, M / ($1e9 x rho x
 * 3600) hours of the faction's own rate rho. With a = profit / ($1e9 x rho) and u = kM/C: pay while a x u >= -ln(1 - u),
 * a root in (0, 1) only when a > 1; k = 0 is linear: all when a > 1, none else. -> dollars (Infinity: no limit). */
function bribeRoom(profit, growthRate, workRate) {
  const payRatio = profit / (BRIBE_PER_REP * workRate);
  if (!(payRatio > 1) || !Number.isFinite(growthRate)) {
    return 0;
  }
  if (!(growthRate > 0)) {
    return Infinity;
  }
  // bisect for the root of payRatio x u + ln(1 - u) = 0 in (0, 1)
  let low = 0;
  let high = 1;
  for (let i = 0; i < 50; i++) {
    const middle = (low + high) / 2;
    if (payRatio * middle + Math.log(1 - middle) >= 0) {
      low = middle;
    }
    else {
      high = middle;
    }
  }
  return (low * profit * 3600) / growthRate;
}

/** The donation offer (the faction lobe's) is given now: fresh (after our last rep change there), whole (it buys all the owed
 * rep, not a wallet-sized part), `free` cash covers it, and the lobe's measured rate would not close the gap within five
 * minutes. With infiltration trading (tradeRepPerS, the last won run's rep over its start-to-start time): only when the income
 * pays the gift sooner than the trades earn its rep (GAME donation.ts prices the rep); corp dividends pay at once. Never the
 * gang's faction: the game refuses it (Singularity.ts:934). */
export function shouldDonate(world, offer, free, tradeRepPerS = null, under = 0) {
  let report = fieldIfTruthy(world.reports, "faction");
  if (!report) {
    report = {};
  }
  let progressRows = report.progress;
  if (!progressRows) {
    progressRows = [];
  }
  let progress = progressRows.find((row) => row && row.goal === offer.goal);
  if (!progress) {
    progress = {};
  }
  const etaH = progress.hoursToGoal;
  // soon: the work rate (1 / its ETA) plus infiltration's trades for the offer's faction (world.js infil, as doorPays) close the owed
  // rep (the whole gift's money at the donation price) within five minutes, on every node
  let tradeRate = 0;
  if (fieldOfOrEmpty(world.infil, "faction") === offer.donateTo) {
    tradeRate = numberOrZero(world.infil.repPerS);
  }
  const trade = tradeRate / (offer.money / dollarsPerRep(world));
  let workRate = 0;
  if (etaH > 0) {
    workRate = 1 / (etaH * 3600);
  }
  let soon = (workRate + trade) * 300 >= 1;
  if (!soon) {
    soon = etaH === 0;
  }
  let fresh = false;
  if (fieldOfOrEmpty(world.factions, offer.donateTo)) {
    let touched = world.factions[offer.donateTo].touch;
    if (!touched) {
      touched = 0;
    }
    fresh = report.at > touched;
  }
  // gift seconds (money / income) under trade seconds (money / dollarsPerRep / tradeRepPerS); not on BN8: the gift is paid from the
  // standing bank, not from income (soon still holds it there)
  if (tradeRepPerS > 0 && !bitNodeFacts(world).market && !(incomeOf(world) > dollarsPerRep(world) * tradeRepPerS)) {
    return false;
  }
  // the gift fits free cash, and the bank keeps world.giftKeep (pillCashKept, set each pass by os-brain.js) for the pill batch's NeuroFlux levels,
  // both after the commissions of a sale that raises the gift and `under` into cash in hand
  const sale = saleCost(world, under + offer.money);
  if (!fresh) {
    return false;
  }
  if (offer.donateTo === gangFaction(world)) {
    return false;
  }
  if (offer.whole !== true) {
    return false;
  }
  if (!(offer.money <= free - sale)) {
    return false;
  }
  if (!keepFits(world, offer.money + sale)) {
    return false;
  }
  return !soon;
}

/** What selling the book until `cash` is in hand takes off the bank: a commission a held side at most (GAME
 * StockMarketConstants.StockMarketCommission, per leg; the book's value is at the bid, the price the sale gets). 0 while cash in hand covers it. */
function saleCost(world, cash) {
  if (cashOf(world) >= cash || !(bankTotal(world) > cashOf(world))) {
    return 0;
  }
  let positions = fieldOfOrEmpty(lobeState(world, "stock"), "positions");
  if (!positions) {
    positions = [];
  }
  // each held side (long or short) of each position counts one
  const sides = positions.reduce((count, position) => count + (position.long > 0) + (position.short > 0), 0);
  return COMMISSION * Math.max(1, sides);
}

/** The bank still holds world.giftKeep after a gift of `money`; with no keep, nothing to check. */
function keepFits(world, money) {
  if (!(Number(world.giftKeep) > 0)) {
    return true;
  }
  return money + Number(world.giftKeep) <= bankTotal(world);
}

const PILL_NFG_KEEP = 6; // the NeuroFlux levels pillCashKept prices

/** BN8 PILL: the cash a gift leaves in the bank for the first PILL_NFG_KEEP NeuroFlux levels of the pill's install batch, priced
 * from the next level at the queue's price step (buyNfg on the shop table, rep not counted). 0 on every other node and step. */
export function pillCashKept(step, world, table) {
  if (step.name !== "PILL" || !bitNodeFacts(world).market || !(table && table[AUGS.NEUROFLUX])) {
    return 0;
  }
  const items = [];
  buyNfg(
    world,
    table,
    Infinity,
    queuedK(world),
    items,
    Infinity,
    Infinity,
    PILL_NFG_KEEP,
  );
  let total = 0;
  for (const item of items) {
    total = total + item.cost;
  }
  return total;
}

/** The price of the job sendJobs named (world.named: its S.namedJob) when it is not the gift itself: the free cash pays it first. */
function namedFirst(world, offer) {
  if (world.named && !(world.named.commandName === "donate" && world.named.faction === offer.donateTo)) {
    return numberOrZero(world.named.price);
  }
  return 0;
}

/** Cash pays target's whole gap: the faction lobe's offer there is given (shouldDonate, on the pass's free cash less the named
 * job's price and on the infiltration rate, world.giftFree and world.tradeRepPerS from os-brain.js; unset, no gift goes) and buys at
 * least the gap. */
export function cashPaysGap(world, target) {
  let offers = fieldOfOrEmpty(lobeState(world, "faction"), "donations");
  if (!offers) {
    offers = [];
  }
  return offers.some((offer) => {
    if (offer.donateTo !== target.faction) {
      return false;
    }
    const have = numberOrZero(fieldOfOrEmpty(fieldOfOrEmpty(world.factions, target.faction), "rep"));
    if (!(offer.money >= (target.rep - have) * dollarsPerRep(world))) {
      return false;
    }
    return shouldDonate(world, offer, world.giftFree - namedFirst(world, offer), world.tradeRepPerS);
  });
}

/** Bribe the shortfall with at most half the corp's funds, once public (no bribe while private; a held pass lifts the
 * valuation, finance.js bribeSection), and no more than the rep hours it saves outweigh the corp's growth hours it costs
 * (bribeRoom: the corp report's profit and growth an hour, the faction lobe's measured rate; unread: not priced). None where
 * cash pays the whole gap this pass (cashPaysGap: the gift is really given), so the corp keeps its funds growing; else the corp
 * bribes. This is the ask the corp lobe is sent; under the game's valuation bar the lobe holds a pass to lift the valuation. */
export function bribeToAsk(world, target) {
  const corpState = lobeState(world, "corp");
  if (!target || !corpState || cashPaysGap(world, target)) {
    return null;
  }
  const have = numberOrZero(fieldOfOrEmpty(fieldOfOrEmpty(world.factions, target.faction), "rep"));
  const profit = Number(corpState.profitPerS);
  const workRate = Number(fieldOfOrEmpty(fieldOfOrEmpty(lobeState(world, "faction"), "rates"), target.faction)) / 3600;
  let room = Infinity;
  if (profit > 0 && workRate > 0) {
    let growth = Number(corpState.growth);
    if (!growth) {
      growth = 1;
    }
    room = bribeRoom(profit, Math.log(Math.max(1, growth)), workRate);
  }
  const money = Math.min((target.rep - have) * BRIBE_PER_REP, numberOrZero(corpState.funds) / 2, room);
  if (corpState.public === true && money > 0) {
    return { faction: target.faction, money };
  }
  return null;
}

/** The bribe the brain counts on (bribeToAsk), only while the corp report says the game's bribe gate is open (its bribeOpen:
 * the valuation at or over the bar, Actions.ts:623); unread, none. */
export function corpBribe(world, target) {
  let corpState = lobeState(world, "corp");
  if (!corpState) {
    corpState = {};
  }
  if (corpState.bribeOpen === true) {
    return bribeToAsk(world, target);
  }
  return null;
}
