// brain/steps.js: the route checklist. Pure, 0 GB, no ns.
// Every step is done when one fact read from the world holds; the step is the first one not done.
// Which systems a node has is read from the game facts in the world (node number, SF levels, BitNode options).

import { PORT_OPENERS, WORLD_DAEMON, GO_DAEMON, AUGS, COMBAT_SKILLS } from "/core/names.js";
import { expForSkill, moneyForRep } from "/core/formulas.js";
import { giftSize, boardPays } from "/plan/stanek/board.js";
import { TARGET_TIMES, hoursFromClock } from "/core/targets.js";
import { fieldIfTruthy, isFiniteNumber, numberOrZero } from "/core/helpers.js";
export { isFiniteNumber };

export const DAEDALUS = "Daedalus";
export const OPEN_HOME_GB = 128; // GAME: the lobes do not fit below 128 GB of home RAM
export const CASINO_CAP = 10e9; // GAME: Game.ts gainLimit, the casino shows the door past $10b won
export const BLACK_OPS_COUNT = 21; // GAME: the Bladeburner black op count (data/os-blade.txt)

/** Per-BitNode facts: the route, and the few numbers a rule reads per node (rules.js). Absent: factions route. */
export const BITNODE_FACTS = {
  3: { corpFree: true }, // GAME: BN3 founds the corp on seed money
  // GAME BitNode.tsx:770-799: BN8 pays $0 for hacking, crime, work, infiltration and hacknet: the market is the earner;
  // after 4S the whole bank rides the book, raised for a purchase (orders.js bookRaise)
  8: { market: true, stock: 1 },
  10: { waitSleeves: true }, // the Eye's WAIT SLEEVES holds the breach in BN10 only
  15: { route: "maze" }, // GAME FactionHelpers.tsx:205: BN15's Daedalus never sells The Red Pill; the fifth labyrinth pays it
};

/** The node order, [BitNode, level]. 12 repeats after the list. */
export const NODE_ORDER = [
  [1, 1], [4, 1], [3, 1], [3, 2], [3, 3], [5, 1], [15, 1], [8, 1], [8, 2], [10, 1], [10, 2], [10, 3],
  [1, 2], [1, 3], [4, 2], [4, 3], [14, 1], [13, 1], [6, 1], [7, 1], [11, 1], [2, 1], [2, 2], [2, 3],
  [9, 1], [9, 2], [9, 3], [5, 2], [5, 3], [15, 2], [15, 3],
  [11, 2], [11, 3], [13, 2], [13, 3], [14, 2], [14, 3], [6, 2], [6, 3], [7, 2], [7, 3], [8, 3],
];

// ---- the world readers every brain file shares: missing reads as 0, 1 or [] -------------------------------

/** object[key], an empty object read in place of a falsy object. */
function fieldOfOrEmpty(object, key) {
  if (!object) {
    const empty = {};
    return empty[key];
  }
  return object[key];
}

export function cashOf(world) {
  if (world && world.player && isFiniteNumber(world.player.money)) {
    return world.player.money;
  }
  return 0;
}

export function installedNames(world) {
  if (world && world.augs && Array.isArray(world.augs.installed)) {
    return world.augs.installed;
  }
  return [];
}

/** The queue's names (a queue row may be {name}). */
export function queuedNames(world) {
  let queue = [];
  if (world && world.augs && Array.isArray(world.augs.queued)) {
    queue = world.augs.queued;
  }
  return queue.map((row) => {
    if (row && typeof row === "object") {
      return row.name;
    }
    return row;
  });
}

/** A node mult, 1 when absent or not above 0 (a price or rep scale). multOf below keeps a 0: a softcap of 0 shuts a system. */
export function nodeMultiplier(world, key) {
  if (multOf(world, key) > 0) {
    return multOf(world, key);
  }
  return 1;
}

/** Dollars a donated rep point costs (GAME Faction/formulas/donation.ts donationForRep: the player's faction_rep and the node's
 * FactionWorkRepGain). The node's mult as the game has it: absent 1, a 0 kept (no node has one; it prices a point past any bank). */
export function dollarsPerRep(world) {
  let player = world.player;
  if (!player) {
    player = {};
  }
  let playerMults = player.mults;
  if (!playerMults) {
    playerMults = {};
  }
  let repMult = playerMults.faction_rep;
  if (!repMult) {
    repMult = 1;
  }
  return moneyForRep(1, repMult, multOf(world, "FactionWorkRepGain"));
}

function nodeNumber(world) {
  if (world && world.node) {
    return world.node.bitNodeNumber;
  }
  return null;
}

export function sourceFileLevel(world, bitNode) {
  let sourceFiles = fieldIfTruthy(fieldIfTruthy(world, "node"), "ownedSourceFiles");
  if (!sourceFiles) {
    sourceFiles = {};
  }
  const result = Number(sourceFiles[bitNode]);
  if (result) {
    return result;
  }
  return 0;
}

function optionOf(world, key) {
  let options = fieldIfTruthy(fieldIfTruthy(world, "node"), "options");
  if (!options) {
    options = {};
  }
  return options[key] === true;
}

// GAME BitNode/BitNodeMultipliers.ts: the two mults whose default is not 1
const MULT_DEFAULT = { DaedalusAugsRequirement: 30, StaneksGiftExtraSize: 0 };

/** A node mult as the game has it: a missing one reads the game's default. */
function multOf(world, key) {
  const mults = fieldIfTruthy(fieldIfTruthy(world, "node"), "mults");
  if (mults && Number.isFinite(mults[key])) {
    return mults[key];
  }
  const result = MULT_DEFAULT[key];
  if (result !== null && result !== undefined) {
    return result;
  }
  return 1;
}

export function bitNodeFacts(world) {
  const row = BITNODE_FACTS[nodeNumber(world)];
  if (row) {
    return row;
  }
  return {};
}

// the node's horizon for what pays over it: corp growth and dividends (absent, it buys no growth, tea or parties,
// plan/corp/office.js) and the sleeves' shock switch. About a node's length.
export const NODE_HOURS = 6;

function targetKey(world) {
  const level = numberOrZero(fieldIfTruthy(fieldIfTruthy(world, "node"), "level"));
  return `${nodeNumber(world)}.${level}`;
}

function targetOf(world) {
  let targetText = TARGET_TIMES[targetKey(world)];
  if (!targetText) {
    targetText = "";
  }
  return hoursFromClock(targetText);
}

/** A target marked "(ours)" is our own win time, already at our pace. */
function isOurTime(key) {
  let targetText = TARGET_TIMES[key];
  if (!targetText) {
    targetText = "";
  }
  return targetText.includes("(ours)");
}

/** The node's expected length in hours: its target time (core/targets.js TARGET_TIMES for this node and level), else NODE_HOURS. */
export function nodeHours(world) {
  const target = targetOf(world);
  if (target === null || target === undefined) {
    return NODE_HOURS;
  }
  return target;
}

/** A won row that counts toward our pace: won, not an "(ours)" target, a target time and hours played above 0. */
function isPacedWin(row) {
  if (row[5] !== true) {
    return false;
  }
  if (isOurTime(row[0])) {
    return false;
  }
  let targetText = TARGET_TIMES[row[0]];
  if (!targetText) {
    targetText = "";
  }
  if (!(hoursFromClock(targetText) > 0)) {
    return false;
  }
  return Number(row[3]) > 0;
}

/** Our pace: the median over our won nodes (world.won, the BONEYARD's rows [node, start, wonAt, playedH, null, won]) of the hours
 * each took over its target hours, so one long row (a closed game counts as played) moves it little; null while none is won.
 * A node whose target is our own time ("(ours)") is left out. */
export function paceFactor(won) {
  let rows = won;
  if (!rows) {
    rows = [];
  }
  const pacedRows = rows.filter(isPacedWin);
  const ratios = pacedRows.map((row) => Number(row[3]) / hoursFromClock(TARGET_TIMES[row[0]]));
  ratios.sort((first, second) => first - second);
  if (!ratios.length) {
    return null;
  }
  const middle = Math.floor(ratios.length / 2);
  if (ratios.length % 2) {
    return ratios[middle];
  }
  return (ratios[middle - 1] + ratios[middle]) / 2;
}

/** The node's length at our pace: its target time x paceFactor, an "(ours)" target as it is; NODE_HOURS for a node with no target or
 * while none is won. */
export function paceHours(world) {
  const target = targetOf(world);
  let pace;
  if (isOurTime(targetKey(world))) {
    pace = 1;
  } else {
    pace = paceFactor(fieldIfTruthy(world, "won"));
  }
  if (target === null || pace === null) {
    return NODE_HOURS;
  }
  return target * pace;
}

/** Hours left in the node on a horizon of `length` hours (NODE_HOURS by default) less the hours played. A node past it is
 * not at its end (some nodes run longer): a twentieth of the hours played is left at least. */
export function hoursLeft(world, length = NODE_HOURS) {
  const played = numberOrZero(fieldIfTruthy(fieldIfTruthy(world, "time"), "played"));
  return Math.max(length - played, played / 20);
}

/** A corp's dividend is not read yet: the first 2 minutes after an install (two corp cycles: lobe/corp.js DIV_CYCLES). */
export function dividendUnread(world) {
  const corpPresent = Boolean(world.systems && world.systems.corp && world.systems.corp.present);
  if (!corpPresent) {
    return false;
  }
  const hoursSinceInstall = numberOrZero(fieldIfTruthy(world.time, "sinceInstall"));
  if (!(hoursSinceInstall * 3600 < 120)) {
    return false;
  }
  let corpState = lobeState(world, "corp");
  if (!corpState) {
    corpState = {};
  }
  return !Number.isFinite(corpState.otherIncomePerS);
}

/** The income's 5-minute window is full: just after an install it is seconds long, and one infiltration sale reads as a rate. */
export function incomeWindowFull(world) {
  const hoursSinceInstall = numberOrZero(fieldIfTruthy(fieldIfTruthy(world, "time"), "sinceInstall"));
  return hoursSinceInstall * 3600 >= 300;
}

/** The sleeve hold's node: any BitNode 10 visit while The Covenant still sells us something (every 10.x
 * buys all it can, paid by the corp's dividends): the sleeve lobe's covenant.left (bodies and memory left), unread counts. */
export function isSleeveHoldNode(world) {
  if (bitNodeFacts(world).waitSleeves !== true) {
    return false;
  }
  let sleeveState = lobeState(world, "sleeve");
  if (!sleeveState) {
    sleeveState = {};
  }
  let covenant = sleeveState.covenant;
  if (!covenant) {
    covenant = {};
  }
  return covenant.left !== 0;
}

/** BN8 before the 4S TIX API: the bank is held for 4S (TIX is free in
 * BN8, Prestige.ts:164-167): it rides the book, no other spender takes it, no gain install. */
export function bankHeldFor4S(world) {
  if (bitNodeFacts(world).market !== true) {
    return false;
  }
  let marketState = world.market;
  if (!marketState) {
    marketState = {};
  }
  if (marketState.fourSApi === true) {
    return false;
  }
  return !optionOf(world, "disable4SData");
}

// GAME StockMarket/data/Constants.ts:7-10: TixApiCost, WseAccountCost, MarketData4SCost, MarketDataTixApi4SCost (the buys
// and their payback: brain/market.js)
export const STOCK_ACCESS_PRICES = {
  tix: 5e9,
  wse: 200e6,
  data4s: 1e9,
  api4s: 25e9,
};
/** The 4S TIX API's price on this node: BN8's bank is held for it (TIX is free there). */
export function fourSCost(world) {
  return STOCK_ACCESS_PRICES.api4s * nodeMultiplier(world, "FourSigmaMarketDataApiCost");
}

/** The node has BitNode bitNode's system: played here or its Source-File owned (BitNodeUtils canAccessBitNodeFeature). */
export function hasBitNodeSystem(world, bitNode) {
  return nodeNumber(world) === bitNode || sourceFileLevel(world, bitNode) > 0;
}

/** The corp is a system only where it pays dividends: they reach us as d^(1 - tribute), tribute 1.15 - CorporationSoftcap
 * less 0.15 with both tribute unlocks (GAME Corporation.ts:54, :195, :394-397); true from softcap 0.75. */
export function corpPaysDividends(world) {
  return multOf(world, "CorporationSoftcap") >= 0.75;
}

/** The systems this node has, from SF, node and BitNode options (GAME). */
export function systemsOf(world) {
  return {
    corp: hasBitNodeSystem(world, 3) && !optionOf(world, "disableCorporation") && corpPaysDividends(world), // GAME helpers.ts:40
    gang: nodeNumber(world) === 2 && !optionOf(world, "disableGang"), // BN2 forms it free; elsewhere -54,000 karma takes 17-19 h, longer than a node
    // the node has Bladeburner (GAME PlayerObjectBladeburnerMethods.ts:6-8; BN8 BladeburnerRank 0 refuses the join). No node's
    // route plays it (BN6 and BN7 play factions); only the Eye's ROUTE force takes the blade route
    blade: (hasBitNodeSystem(world, 6) || hasBitNodeSystem(world, 7)) && !optionOf(world, "disableBladeburner") && multOf(world, "BladeburnerRank") > 0,
  };
}

function systemPresent(world, system) {
  return Boolean(world && world.systems && world.systems[system] && world.systems[system].present === true);
}

function ownsAug(world, augName) {
  return installedNames(world).includes(augName);
}

/** A lobe's last state: the live report, else the last seen one (a state stands while the lobe is away). */
export function lobeState(world, name) {
  let report = fieldIfTruthy(fieldIfTruthy(world, "reports"), name);
  if (!report) {
    report = fieldIfTruthy(fieldIfTruthy(world, "lastSeen"), name);
  }
  if (report && report.state) {
    return report.state;
  }
  return null;
}

/** The corp's investment strike is open: its live report's padGb (plan/corp/snipe.js snipePending, bounded by the lobe's
 * snipe_hold_minutes). Every install waits for it (rules.js installRule): an install kills the drone between its offices
 * and its accept, and the spike is lost. A lobe not
 * reporting holds nothing. */
export function corpStrikeOpen(world) {
  if (!systemPresent(world, "corp")) {
    return false;
  }
  let reports = fieldIfTruthy(world, "reports");
  if (!reports) {
    reports = {};
  }
  let corpReport = reports.corp;
  if (!corpReport) {
    corpReport = {};
  }
  let padGb = undefined;
  if (corpReport.state !== null && corpReport.state !== undefined) {
    padGb = corpReport.state.padGb;
  }
  return Number(padGb) > 0;
}

/** The seconds the strike's round still stops an install: to the end of the corp lobe's hold clock (its report's strikeEndsAt, plan/corp/
 * snipe.js: the round is given up then). With no clock running (between rounds, a strike runs several): the lobe's round bound (strikeHoldS). */
export function strikeSecondsLeft(world, now) {
  let reports = world.reports;
  if (!reports) {
    reports = {};
  }
  let corpReport = reports.corp;
  if (!corpReport) {
    corpReport = {};
  }
  let strike = corpReport.state;
  if (!strike) {
    strike = {};
  }
  if (strike.strikeEndsAt === null || strike.strikeEndsAt === undefined) {
    if (strike.strikeHoldS === null || strike.strikeHoldS === undefined) {
      return null;
    }
    return strike.strikeHoldS;
  }
  return Math.max(0, (strike.strikeEndsAt - now) / 1000);
}

/** GAME: Daedalus invites on installed augs only (FactionJoinCondition.ts:130 p.augmentations.length). */
export function daedalusAugsNeeded(world) {
  return multOf(world, "DaedalusAugsRequirement");
}
export function installedCount(world) {
  return installedNames(world).length;
}

function blackOpsDone(world) {
  let bladeState = lobeState(world, "blade");
  if (!bladeState) {
    bladeState = {};
  }
  let blackOps = bladeState.blackOps;
  if (!blackOps) {
    blackOps = {};
  }
  const result = Number(blackOps.done);
  if (result) {
    return result;
  }
  return 0;
}

function daemonHost(world) {
  let hosts = fieldIfTruthy(fieldIfTruthy(world, "net"), "hosts");
  if (!hosts) {
    hosts = [];
  }
  const found = hosts.find((host) => host.name === WORLD_DAEMON);
  if (found) {
    return found;
  }
  return null;
}

/** The world daemon's hacking level, the LEVEL gate (undefined before the crawl reads it). */
function daemonReq(world) {
  let daemon = daemonHost(world);
  if (!daemon) {
    daemon = {};
  }
  return daemon.hackingNeeded;
}

export function hackingLevel(world) {
  const playerSkills = fieldIfTruthy(fieldIfTruthy(world, "player"), "skills");
  const result = Number(fieldIfTruthy(playerSkills, "hacking"));
  if (result) {
    return result;
  }
  return 0;
}

// ---- the level gate ------------------------------------------------------------------------------------

const DAEDALUS_HACK = 2500; // GAME FactionInfo.tsx:141-145: the Daedalus invite's level leg: hacking 2500,
const DAEDALUS_COMBAT = 1500; // or every combat stat 1500

function skillLevel(world, skill) {
  const result = Number(fieldIfTruthy(fieldIfTruthy(world.player, "skills"), skill));
  if (result) {
    return result;
  }
  return 0;
}

/** The Daedalus invite's level leg: hacking DAEDALUS_HACK or every combat stat DAEDALUS_COMBAT. */
export function daedalusLevelMet(world) {
  if (hackingLevel(world) >= DAEDALUS_HACK) {
    return true;
  }
  return COMBAT_SKILLS.every((skill) => skillLevel(world, skill) >= DAEDALUS_COMBAT);
}

/** The step waits on a level: LEVEL (or the blade route after the pill: stepOf's also), or DAEDALUS under hacking 2500. */
function onLevel(step) {
  return step.name === "LEVEL" || step.also === "LEVEL";
}

export function waitsOnLevel(step, world) {
  if (onLevel(step)) {
    return true;
  }
  return step.name === "DAEDALUS" && hackingLevel(world) < DAEDALUS_HACK;
}

/** The level gate L comes before a new cycle would reach it. A new cycle
 * repeats this one's climb x the gain g, so it is at L when this one is at L / g. Hold only at L / g or past it, with the exp L needs
 * (GAME skill.ts, Person.ts:60: the player's mult, IPvGO bonus in it, x the node's) at most twice the exp held (an install sets it to 0).
 * No L, or no climb in the float range: false, the bar decides. */
export function climbHold(step, world, gain) {
  if (!waitsOnLevel(step, world)) {
    return false;
  }
  if (!(hackingLevel(world) >= climbNumbers(step, world).gateLevel / gain)) {
    return false;
  }
  return levelInReach(step, world);
}

/** The step's level gate can be met this cycle: the exp it needs (climbNumbers) is at most twice the exp held. Also the test of the
 * Daedalus $100b hold (rules.js holds). */
export function levelInReach(step, world) {
  const need = climbNumbers(step, world).need;
  let player = world.player;
  if (!player) {
    player = {};
  }
  let exp = player.exp;
  if (!exp) {
    exp = {};
  }
  let heldExp = Number(exp.hacking);
  if (!heldExp) {
    heldExp = 0;
  }
  return need <= 2 * heldExp;
}

/** The player's hacking mult, 1 when absent or 0. */
function playerHackMult(world) {
  let player = world.player;
  if (!player) {
    player = {};
  }
  let playerMults = player.mults;
  if (!playerMults) {
    playerMults = {};
  }
  const result = playerMults.hacking;
  if (result) {
    return result;
  }
  return 1;
}

/** climbHold's numbers, also on the level leg's tick line (sequence.js): gateLevel the gate, need the exp gateLevel needs at the present mult x the
 * next daemon win's (goNextGameMultiplier; NaN with gateLevel unread: world.js writes hackingNeeded null when the read throws, and expForSkill(null) is 0). */
export function climbNumbers(step, world) {
  let gateLevel;
  if (onLevel(step)) {
    gateLevel = daemonReq(world);
  } else {
    gateLevel = DAEDALUS_HACK;
  }
  let levelToReach = NaN;
  if (isFiniteNumber(gateLevel)) {
    levelToReach = gateLevel;
  }
  const hackMult = playerHackMult(world);
  const need = expForSkill(levelToReach, hackMult * nodeMultiplier(world, "HackingLevelMultiplier") * goNextGameMultiplier(world));
  return { gateLevel: gateLevel, need };
}

/** The go lobe's per-opponent stats in its live report; {} with the lobe away. */
function goStatsOf(world) {
  let reports = world.reports;
  if (!reports) {
    reports = {};
  }
  let goReport = reports.go;
  if (!goReport) {
    goReport = {};
  }
  let goState = goReport.state;
  if (!goState) {
    goState = {};
  }
  const result = goState.stats;
  if (result) {
    return result;
  }
  return {};
}

/** The exp the level gate needs after an install that multiplies the hacking mult by g: the install wipes the daemon's IPvGO
 * bonus from the mult (GAME Go/Go.ts:35-46, Go/effects/effect.ts:96-98) and the exp (the climb starts from zero). */
export function expNeededAfterInstall(step, world, gain) {
  const gateLevel = climbNumbers(step, world).gateLevel;
  const daemonStats = goStatsOf(world)[GO_DAEMON];
  let bonusPercent = undefined;
  if (daemonStats !== null && daemonStats !== undefined) {
    bonusPercent = daemonStats.bonusPercent;
  }
  const bonus = numberOrZero(bonusPercent);
  let levelToReach = NaN;
  if (isFiniteNumber(gateLevel)) {
    levelToReach = gateLevel;
  }
  const hackMult = playerHackMult(world);
  return expForSkill(levelToReach, hackMult * nodeMultiplier(world, "HackingLevelMultiplier") * gain / (1 + bonus / 100));
}

/** The IPvGO bonus scale: the node's GoPower, times 2 with SF14 at any level (GAME Go/effects/effect.ts:18). */
export function goBonusScale(world) {
  let sourceFileScale = 1;
  if (sourceFileLevel(world, 14) > 0) {
    sourceFileScale = 2;
  }
  return nodeMultiplier(world, "GoPower") * sourceFileScale;
}

/** With SF14: the mult the next daemon win brings,
 * (1 + b') / (1 + b). GAME Go/effects/effect.ts:17-22: b = ln(P + 1) (P + 1)^0.3 x 0.002 x 2 (the daemon's power, Go/Constants.ts)
 * x GoPower x 2 (SF14), P the node power, read back from the live bonus b; a game adds the cycle's mean so far, P / games (every
 * game adds power, a loss too, GAME Go/boardAnalysis/scoring.ts:86; an install
 * wipes both, GAME Go.ts:39-43). 1 without SF14 (goHold's per-game rule decides there), before a win, or with the lobe away. */
export function goNextGameMultiplier(world) {
  let daemonStats = goStatsOf(world)[GO_DAEMON];
  if (!daemonStats) {
    daemonStats = {};
  }
  const bonus = Number(daemonStats.bonusPercent) / 100;
  const wins = Number(daemonStats.wins);
  const games = wins + numberOrZero(daemonStats.losses);
  if (!(sourceFileLevel(world, 14) > 0)) {
    return 1;
  }
  if (!(wins > 0)) {
    return 1;
  }
  if (!(bonus > 0)) {
    return 1;
  }
  function bonusAtPower(power) {
    return Math.log(power + 1) * (power + 1) ** 0.3 * 0.002 * 2 * goBonusScale(world);
  }
  // find the power that gives the live bonus, by halving the range
  let low = 0;
  let high = 1e15;
  for (let i = 0; i < 100; i++) {
    const middle = (low + high) / 2;
    if (bonusAtPower(middle) < bonus) {
      low = middle;
    } else {
      high = middle;
    }
  }
  return (1 + bonusAtPower(low + low / games)) / (1 + bonus);
}

/** The IPvGO opponent whose bonus multiplies the stat the step's batch gain measures (GAME Go/effects/effect.ts:70-98): Tetrads' the
 * four combat stats on the blade route, else the daemon's the hacking level. */
export function goOpponent(step) {
  if (step.route === "blade") {
    return "Tetrads";
  }
  return GO_DAEMON;
}

/** That opponent's bonus percent in the go lobe's live report. NaN with the lobe away. */
function goLive(world, step) {
  const foeStats = goStatsOf(world)[goOpponent(step)];
  if (foeStats === null || foeStats === undefined) {
    return NaN;
  }
  return Number(foeStats.bonusPercent);
}

/** The step's opponent's bonus as the brain saw it move (os-brain.js keeps it in feats.goRiseMark each pass): {b the bonus percent, at when it took that
 * value, was the value before, gap the ms it stood at that value when it rose (0: a first sight or a fall), foe the opponent}. Another
 * opponent's reading (the route changed mid-node) is a first sight, not a rise. An install wipes the bonus
 * (GAME Go.prestigeAugmentation), so a cycle's first rise has the ms since that fall was seen. With the lobe away nothing moves. */
export function goBonusRise(world, step = {}) {
  const foe = goOpponent(step);
  let now = Number(fieldIfTruthy(world.time, "now"));
  if (!now) {
    now = 0;
  }
  const bonus = goLive(world, step);
  let feats = world.feats;
  if (!feats) {
    feats = {};
  }
  let goUp = feats.goRiseMark;
  if (!goUp) {
    goUp = {};
  }
  let last = undefined;
  if (goUp.foe === foe) {
    last = world.feats.goRiseMark;
  }
  if (!Number.isFinite(bonus)) {
    return last;
  }
  if (last && last.b === bonus) {
    return last;
  }
  let was = 0;
  if (last) {
    was = last.b;
  }
  let gap = 0;
  if (last && bonus > last.b) {
    gap = now - last.at;
  }
  return {
    foe,
    b: bonus,
    at: now,
    was,
    gap,
  };
}

/** LEVEL and the blade route: no gain install while the step's opponent's bonus (goOpponent) is worth more than the batch and still grows
 * (an install wipes the bonus). All three hold: the bonus the install wipes is over the gain it adds;
 * its last rise is no older than twice the gap before it (games that stop, or a lobe away, end the hold); and that rise multiplied the
 * total by more than the gain does (each game's rise falls as 1 / games: GAME Go/effects/effect.ts, so the hold ends at the first game
 * that pays less than the install). Read from the live report only: no report, or one that is not feats.goRiseMark's value, holds nothing. */
export function goHold(step, world, gain) {
  let feats = world.feats;
  if (!feats) {
    feats = {};
  }
  let goUp = feats.goRiseMark;
  if (!goUp) {
    goUp = {};
  }
  if (!(step.name === "LEVEL" || step.route === "blade")) {
    return false;
  }
  if (goLive(world, step) !== goUp.b) {
    return false;
  }
  if (!(gain > 1)) {
    return false;
  }
  if (!(goUp.b / 100 > gain - 1)) {
    return false;
  }
  if (!(goUp.gap > 0)) {
    return false;
  }
  let time = world.time;
  if (!time) {
    time = {};
  }
  if (!(time.now - goUp.at <= 2 * goUp.gap)) {
    return false;
  }
  return (100 + goUp.b) / (100 + goUp.was) > gain;
}

/** A gain install waits for the running black op (the install prices the op it cancels). An install resets the
 * action (GAME Bladeburner/Bladeburner.ts:259-263), so it wipes the seconds done, worth their chance to win: attemptSeconds x chance. The wait
 * delays the install by the seconds left, and a delay of t costs t x (1 - 1 / g) (the graft's measure, rules.js installRule). Hold
 * while the first is more: at g 1.2 and chance 1, past the first 15% of the op. It ends with the attempt: a won or failed one starts
 * the next at 0 s. From the live report only
 * (the lobe's blackOps.attemptSeconds and leftS, null with no black op running): a lobe that is away holds nothing. */
export function bladeOpHold(world, gain) {
  let reports = world.reports;
  if (!reports) {
    reports = {};
  }
  let bladeReport = reports.blade;
  if (!bladeReport) {
    bladeReport = {};
  }
  let bladeState = bladeReport.state;
  if (!bladeState) {
    bladeState = {};
  }
  let op = bladeState.blackOps;
  if (!op) {
    op = {};
  }
  if (!(gain > 1)) {
    return false;
  }
  return op.chance * op.attemptSeconds > op.leftS * (1 - 1 / gain);
}

export const STANEK_GENESIS = "Stanek's Gift - Genesis";

/** The board this node allows is worth Genesis's x0.9 (board.js boardPays: its size from StaneksGiftExtraSize and SF13, the node's
 * StaneksGiftPowerMultiplier, whether a hack pays: ScriptHackMoneyGain). world.fragmentTable: data/os-fragments.txt (os-brain.js); unread, no board is priced and it does not pay. */
function giftPays(world, route) {
  if (!world.fragmentTable) {
    return false;
  }
  let nodeInfo = world.node;
  if (!nodeInfo) {
    nodeInfo = {};
  }
  let mults = nodeInfo.mults;
  if (!mults) {
    mults = {};
  }
  let extraSize = Number(mults.StaneksGiftExtraSize);
  if (!extraSize) {
    extraSize = 0;
  }
  const size = giftSize(extraSize, sourceFileLevel(world, 13));
  return boardPays(
    world.fragmentTable,
    size.width,
    size.height,
    route,
    multOf(world, "StaneksGiftPowerMultiplier"),
    multOf(world, "ScriptHackMoneyGain") > 0,
  );
}

/** Stanek's Gift: "accept" while the node has it (GAME canAccessCotMG: BN13 or SF13) and its
 * window is open (CotMG/Helper.tsx:59-74: no aug but NeuroFlux installed or queued; a new aug shuts it for the node, and so does
 * a refused accept or one that kept failing, feats.giftShut); "place"
 * once Genesis is installed (acceptGift installs it at once, NetscriptFunctions/Stanek.ts:120-138) and no board was read back
 * (feats.stanek: the place drone's active fragments; an install keeps them, a new node wipes both); "charge" with one. route: the
 * route the board is laid for (the step's, the Eye's force in it), the node's own by default. */
export function stanekAction(world, route) {
  if (route === undefined) {
    route = bitNodeFacts(world).route;
    if (!route) {
      route = "factions";
    }
  }
  if (!hasBitNodeSystem(world, 13)) {
    return null;
  }
  if (!ownsAug(world, STANEK_GENESIS)) {
    let feats = world.feats;
    if (!feats) {
      feats = {};
    }
    if (feats.giftShut === true) {
      return null;
    }
    const augNames = [...installedNames(world), ...queuedNames(world)];
    if (!augNames.every((augName) => augName === AUGS.NEUROFLUX)) {
      return null;
    }
    if (!giftPays(world, route)) {
      return null;
    }
    return "accept";
  }
  const placedFragments = fieldIfTruthy(world.feats, "stanek");
  if (Array.isArray(placedFragments) && placedFragments.length) {
    return "charge";
  }
  return "place";
}

/** Each step's done test: one game fact. */
export const STEP_DONE = {
  // home RAM, or the casino capped (live, or kept in feats across reboots)
  OPEN: (world) => {
    if (Number(fieldIfTruthy(world.net, "homeGb")) >= OPEN_HOME_GB) {
      return true;
    }
    if (Number(fieldIfTruthy(world.screen, "casinoWon")) > CASINO_CAP) {
      return true;
    }
    return Array.isArray(fieldIfTruthy(world.feats, "casino"));
  },
  PROGRAMS: (world) => {
    if (!world.net) {
      return world.net;
    }
    if (world.net.tor !== true) {
      return false;
    }
    return PORT_OPENERS.every((program) => {
      let programs = world.net.programs;
      if (!programs) {
        programs = [];
      }
      return programs.includes(program);
    });
  },
  SYSTEMS: (world, route) => {
    const systems = systemsOf(world);
    // the corp blocks the step in BN3 (free), the gang in BN2 (free, its only node); elsewhere the corp starts once its fee allows
    // (corpFound), never holding the step
    const corpDone = !systems.corp || bitNodeFacts(world).corpFree !== true || systemPresent(world, "corp");
    let gangDone = !systems.gang;
    if (!gangDone) {
      gangDone = systemPresent(world, "gang");
    }
    if (!corpDone) {
      return false;
    }
    if (!gangDone) {
      return false;
    }
    if (route === "blade" && !systemPresent(world, "blade")) {
      return false;
    }
    return stanekAction(world, route) !== "accept"; // the gift first
  },
  // the count is for Daedalus's pill (BN2's gang sells it)
  COUNT: (world) => {
    if (installedCount(world) >= daedalusAugsNeeded(world)) {
      return true;
    }
    return ownsAug(world, AUGS.RED_PILL);
  },
  // the pill's install drops Daedalus
  DAEDALUS: (world) => {
    let joined = fieldIfTruthy(world.player, "joinedFactions");
    if (!joined) {
      joined = [];
    }
    if (joined.includes(DAEDALUS)) {
      return true;
    }
    return ownsAug(world, AUGS.RED_PILL);
  },
  PILL: (world) => {
    return ownsAug(world, AUGS.RED_PILL);
  },
  LEVEL: (world) => {
    const daemon = daemonHost(world);
    if (!daemon) {
      return false;
    }
    if (daemon.rooted !== true) {
      return false;
    }
    if (!Number.isFinite(daemon.hackingNeeded)) {
      return false;
    }
    return hackingLevel(world) >= daemon.hackingNeeded;
  },
  BLACKOPS: (world) => {
    return blackOpsDone(world) >= BLACK_OPS_COUNT;
  },
  MAZE: (world) => {
    if (ownsAug(world, AUGS.RED_PILL)) {
      return true;
    }
    return queuedNames(world).includes(AUGS.RED_PILL);
  },
  // never done: canLeaveNode starts the breach
  WIN: () => {
    return false;
  },
};

/** The three routes' checklists. */
export const ROUTE_STEPS = {
  factions: ["OPEN", "PROGRAMS", "SYSTEMS", "COUNT", "DAEDALUS", "PILL", "LEVEL", "WIN"],
  blade: ["OPEN", "PROGRAMS", "SYSTEMS", "BLACKOPS", "WIN"],
  maze: ["OPEN", "PROGRAMS", "SYSTEMS", "MAZE", "PILL", "LEVEL", "WIN"],
};

/** The route: the Eye's force when the node has that system, else the node's row, else factions. */
export function routeOf(world, force = null) {
  const allowed = { factions: true, blade: systemsOf(world).blade, maze: hasBitNodeSystem(world, 15) };
  if (force && allowed[force]) {
    return force;
  }
  const result = bitNodeFacts(world).route;
  if (result) {
    return result;
  }
  return "factions";
}

/** {name, route, list}: the first step of the route whose done test is false. also (the hybrid route): on BLACKOPS
 * with hacking at the Daedalus invite's level, the factions step the node walks beside the black ops, COUNT, DAEDALUS, then PILL;
 * once the pill is installed (at any hacking level), LEVEL: the game takes either door (canLeaveNode), and the daemon's climb holds a gain
 * install as LEVEL's does (a gain install after the pill resets the hacking level). Hacking, not the invite's combat
 * leg: the daemon's door needs hacking, and the blade route meets combat 1500 while cash still binds. */
export function stepOf(world, force = null) {
  const route = routeOf(world, force);
  const list = ROUTE_STEPS[route];
  const name = list.find((stepName) => !STEP_DONE[stepName](world, route));
  let also = undefined;
  if (name === "BLACKOPS") {
    if (hackingLevel(world) >= DAEDALUS_HACK || ownsAug(world, AUGS.RED_PILL)) {
      also = ["COUNT", "DAEDALUS", "PILL", "LEVEL"].find((stepName) => !STEP_DONE[stepName](world));
    }
  }
  const doneList = list.map((stepName) => ({ name: stepName, done: STEP_DONE[stepName](world, route) }));
  return {
    name,
    route,
    also,
    list: doneList,
  };
}

/** The node may be left: LEVEL done, or on the blade route 21 black ops: the game takes either door on every route (GAME
 * NetscriptFunctions/Singularity.ts:1169-1186). WAIT SLEEVES is the pass's switch. */
export function canLeaveNode(world, route) {
  return STEP_DONE.LEVEL(world) || (route === "blade" && STEP_DONE.BLACKOPS(world));
}

/** The Source-File level of a BitNode, the node being played counted at its level. */
function ownedLevel(world, bitNode) {
  const sourceLevel = sourceFileLevel(world, bitNode);
  let levelHere = 0;
  if (nodeNumber(world) === bitNode) {
    levelHere = numberOrZero(world.node.level);
  }
  return Math.max(sourceLevel, levelHere);
}

/** The next node: the first NODE_ORDER entry whose Source-File level is not owned, the node being won counted as owned. */
export function nextNode(world) {
  const row = NODE_ORDER.find((entry) => ownedLevel(world, entry[0]) < entry[1]);
  if (row) {
    return { bitNodeNumber: row[0], level: row[1] };
  }
  return { bitNodeNumber: 12, level: ownedLevel(world, 12) + 1 };
}
