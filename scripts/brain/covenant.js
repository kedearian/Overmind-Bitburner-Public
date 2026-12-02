// brain/covenant.js: the WAIT SLEEVES hold on BitNode 10 (The Covenant's bodies and memory) and the graft pick that climbs
// to its combat bar. Pure, 0 GB, no ns. The rules it reads live in brain/rules.js.

import { AUGS, CONGRUITY_IMPLANT, COMBAT_SKILLS, BACKDOOR_FACTIONS, isBribable } from "/core/names.js";
import { expForSkill, graftTimeSeconds, graftSecondsLeft, GRAFT_WAIT_SECONDS, ENTROPY_MULTIPLIER } from "/core/formulas.js";
import {
  isFiniteNumber,
  cashOf,
  nodeMultiplier,
  dollarsPerRep,
  installedNames,
  hasBitNodeSystem,
  lobeState,
  isSleeveHoldNode,
  stanekAction,
  hoursLeft,
  paceHours,
  dividendUnread,
} from "/brain/steps.js";
import { rankTargets, INFIL_DEFAULTS as INFIL } from "/plan/infil/targets.js";
import { graftGain, factionSells, augRepCost, augBatch, neurofluxTarget, installRule, incomeOf, corpBribe, repToUnlockDonations, gangFaction, BRIBE_PER_REP, bribeRepPerSecond } from "/brain/rules.js";
import { covenantChain } from "/lobe/sleeve/shop.js";
import { numberOrZero, valueOrIfFalsy, valueOrIfMissing } from "/core/helpers.js";

// the player's hacking level, or 0
function hackingLevelOf(world) {
  if (!world.player || !world.player.skills) {
    return 0;
  }
  return numberOrZero(world.player.skills.hacking);
}

// the factions the player has joined, or an empty list
function joinedFactionsOf(world) {
  if (world.player && world.player.joinedFactions) {
    return world.player.joinedFactions;
  }
  return [];
}

// a lobe's state, or an empty object
function lobeStateOrEmpty(world, name) {
  return valueOrIfFalsy(lobeState(world, name), {});
}

// the step the WAIT SLEEVES hold plays on its climb (climbStep): `keys` names the weakest combat stat
export const COVENANT_STEP = "COVENANT";

// ---- grafting (BN10, SF10) ------------------------------------------------------------------------------

const CONGRUITY_BASE = 50e12; // GAME Augmentations.ts: its base price (no faction sells it; its table row has no mults)
const GRAFT_X = 3; // GAME Constants.ts AugmentationGraftingCostMult: base x 3, no node mult, no queue step, no rep

/**
 * The next graft {aug, cost}, or null: the node has grafting (GAME canAccessGrafting: BN10 or SF10), and no install comes
 * before it ends (installFiresWithin: an install cancels a running graft and keeps its price, GAME Prestige finishWork). The
 * Congruity Implant first when it passes the time test below at its gain (rules.js graftGain: the stacks it cures) and cash covers
 * it and a stack is held, or covers it and the next graft at its gross gain; else the
 * aug with the most gain, cheapest on a tie, cash covering it, its prerequisites owned, not special (GAME
 * getGraftingAvailableAugs), that neither a joined or invited seller (its rep plus `repPerS`, the run's measured trade rate, over
 * the graft) nor the slot's target buys first. The gain (rules.js graftGain, the install hold's too): the step's measure
 * (batchGain), before the implant x the stack the graft adds (ENTROPY_MULTIPLIER). The time test: the node time the gain saves after the graft ends beats the slot time it
 * takes, (hours left at our pace (steps.js paceHours) - graft hours) x (1 - 1 / gain) > graft hours x the slot's value (while the slot works a rep target, work's
 * share of the rep that comes in there: workShare; else 0: a class). COVENANT_STEP: the gain is the cut in the gym time to The Covenant's bar (combatGymSeconds, so the weakest stat
 * binds and the exp mults count), and only a graft that saves more gym time than it takes.
 */
export function pickGraft(step, world, table, target, cash, repPerS = 0, out = {}) {
  const best = graftBest(step, world, table, target, cash, repPerS, out);
  if (!best) {
    return null;
  }
  // an install cancels a graft and keeps its price: none starts when the install rule would fire before it ends. The climb's own legs weigh its grafts against its installs
  if (step.name === COVENANT_STEP) {
    return best;
  }
  const graftSeconds = graftTimeSeconds(valueOrIfFalsy(table[best.aug], {}));
  const installFirst = installFiresWithin(step, world, table, graftSeconds, best.cost, repPerS, target);
  if (installFirst) {
    out.why = "an install would come first";
    return null;
  }
  return best;
}

/** The install rule on the world `seconds` on: the bank less `spend`, plus the income (HGW + dividends) over it, its batch at
 * the rep in hand plus `repPerS` x seconds in every joined faction (an upper bound: a trade goes to one), the bar eased by then.
 * Linear income: an install the rule would take, not a forecast. A gate counts held or not: every hold on a gate ends (the
 * fee's founding, a strike, a gift) and the install fires then, before a graft of hours ends. A faction whose door the
 * level reaches by then (doorNear) is joined in that world, so its names enter the batch.
 * The rep money buys by then counts too, as the install waits for it, where the brain spends it: at the slot's `target`, then at NeuroFlux's
 * (rules.js neurofluxTarget), as orders.js asks. The bribe (rules.js corpBribe: half the corp's funds an ask), then past the donation
 * bar the gift for the whole gap (jobs.js giftOf), paid from the bank the batch then spends: each dollar counts once. While the corp's dividend is unread
 * (dividendUnread: the income reads $0 then) the bank cannot be projected: none starts. */
export function installFiresWithin(step, world, table, seconds, spend = 0, repPerS = 0, target = null) {
  if (dividendUnread(world)) {
    return true;
  }
  const usdPerRepNow = dollarsPerRep(world);
  const rows = { ...valueOrIfFalsy(world.factions, {}) };
  for (const factionName of Object.values(BACKDOOR_FACTIONS)) {
    if (doorNear(world, factionName, seconds)) {
      rows[factionName] = { ...rows[factionName], joined: true };
    }
  }
  // a joined faction's rep grows by the trade rate over the seconds
  function grownRow(row) {
    if (row && row.joined === true) {
      return { ...row, rep: numberOrZero(row.rep) + repPerS * seconds };
    }
    return row;
  }
  const grownEntries = Object.entries(rows).map(([factionName, row]) => [factionName, grownRow(row)]);
  const factions = Object.fromEntries(grownEntries);
  const money = cashOf(world) - spend + incomeOf(world) * seconds;
  const oldTime = valueOrIfFalsy(world.time, {});
  const sinceInstall = numberOrZero(oldTime.sinceInstall) + seconds / 3600;
  const later = {
    ...world,
    factions,
    player: { ...world.player, money },
    time: { ...oldTime, sinceInstall },
  };
  // spend the money on the rep a goal still needs: the corp's bribe first, then a gift for the whole gap
  function payTowards(goal) {
    if (!goal) {
      return;
    }
    const row = factions[goal.faction];
    if (!row || row.joined !== true) {
      return;
    }
    if (isBribable(goal.faction)) {
      const corpOffer = valueOrIfFalsy(corpBribe(later, goal), {});
      row.rep += valueOrIfFalsy(corpOffer.money, 0) / BRIBE_PER_REP;
    }
    const gift = usdPerRepNow * (goal.rep - row.rep);
    if (
      !(gift > 0) ||
      gift > later.player.money ||
      goal.faction === gangFaction(world) ||
      !isFiniteNumber(row.favor) ||
      repToUnlockDonations(world, goal.faction) !== null
    ) {
      return;
    }
    row.rep = goal.rep;
    later.player.money -= gift;
  }
  payTowards(target);
  payTowards(neurofluxTarget(step, later, table));
  const rule = installRule(augBatch(later, step, table), step, later, table);
  if (rule.install) {
    return rule.install;
  }
  return rule.gate !== null;
}

/** The faction's invite is a backdoor the level reaches within `seconds` at HGW's measured level rate (jobs.js sends it the pass the
 * level is met): a seller before the read shows the join. The same form as the rep test (rep + repPerS x the graft's time). */
function doorNear(world, factionName, seconds) {
  const hackingNow = hackingLevelOf(world);
  const hgwState = lobeStateOrEmpty(world, "hgw");
  const levelRate = numberOrZero(hgwState.levelPerS);
  const level = hackingNow + levelRate * seconds;
  let hosts = [];
  if (world.net && world.net.hosts) {
    hosts = world.net.hosts;
  }
  return hosts.some((host) => BACKDOOR_FACTIONS[host.name] === factionName && host.hackingNeeded <= level);
}

/** The slot's share of the rep that comes in at the faction: faction work's measured rate (the faction lobe's) over it plus the
 * trades (repPerS) and the corp's bribes (rules.js bribeRepPerSecond). Work at the faction not measured yet (no rate: the slot has not worked it
 * since the install): 1, the slot's whole hours. */
function workShare(world, factionName, repPerS) {
  const factionState = lobeStateOrEmpty(world, "faction");
  const rates = valueOrIfFalsy(factionState.rates, {});
  const rate = Number(rates[factionName]);
  if (!Number.isFinite(rate)) {
    return 1;
  }
  const workRate = Math.max(0, rate / 3600);
  const allRate = workRate + Math.max(0, numberOrZero(repPerS)) + bribeRepPerSecond(world, factionName);
  if (allRate > 0) {
    return workRate / allRate;
  }
  return 1;
}
/** out.why: the reason when none is picked (the Eye's grafting line). */
function graftBest(step, world, table, target, cash, repPerS, out) {
  let gymNow = null;
  if (step.name === COVENANT_STEP) {
    gymNow = combatGymSeconds(world);
  }
  if (!hasBitNodeSystem(world, 10) || stanekAction(world, step.route) === "accept" || (gymNow !== null && !(gymNow > 0))) {
    return null;
  }
  const owned = new Set(installedNames(world));
  const hoursLeftNow = hoursLeft(world, paceHours(world));
  let slotValue = 0;
  if (target) {
    slotValue = workShare(world, target.faction, repPerS);
  }
  // a door's faction may have no row yet
  const factionNames = new Set([...Object.keys(valueOrIfFalsy(world.factions, {})), ...Object.values(BACKDOOR_FACTIONS)]);
  // the node time a gain of `gain` saves after `graftHours` graft hours beats the slot time the graft takes
  function paysOff(gain, graftHours) {
    return (hoursLeftNow - graftHours) * (1 - 1 / gain) > graftHours * slotValue;
  }
  // the best graft at `nerf` (ENTROPY_MULTIPLIER before the implant, 1 after it) that `budget` covers; notes.repFirst: an aug rep buys first
  function bestGraft(nerf, budget, notes) {
    let best = null;
    for (const [augName, row] of Object.entries(table)) {
      const cost = row.moneyPrice * GRAFT_X;
      if (
        owned.has(augName) ||
        row.special === true ||
        !(cost > 0) ||
        cost > budget ||
        !valueOrIfFalsy(row.prerequisites, []).every((prereq) => owned.has(prereq))
      ) {
        continue;
      }
      let targetBuys = false;
      if (target && factionSells(world, target.faction, row, augName)) {
        targetBuys = augRepCost(world, augName, row) <= target.rep;
      }
      // sellers: joined, invited, or behind a door the level reaches within the graft's time
      const sellers = [];
      for (const factionName of factionNames) {
        const factionRows = valueOrIfFalsy(world.factions, {});
        const factionRow = valueOrIfFalsy(factionRows[factionName], {});
        const canBuy = factionRow.joined === true || factionRow.invited === true || doorNear(world, factionName, graftTimeSeconds(row));
        if (canBuy && factionSells(world, factionName, row, augName)) {
          sellers.push([factionName, factionRow]);
        }
      }
      let repAt = -1;
      for (const [, factionRow] of sellers) {
        repAt = Math.max(repAt, numberOrZero(factionRow.rep) + repPerS * graftTimeSeconds(row));
      }
      let gymAfter = 0;
      if (gymNow !== null) {
        gymAfter = combatGymSeconds(world, row.x, nerf);
      }
      if (gymNow !== null && !(gymNow - gymAfter > graftTimeSeconds(row))) {
        continue;
      }
      // the climb: the gym time's cut per graft hour, as a log (the gym time falls by a factor a graft, GAME skill.ts exp ~ e^(1/m))
      let gain;
      if (gymNow !== null) {
        gain = Math.exp(Math.log(gymNow / gymAfter) * 3600 / graftTimeSeconds(row));
      } else {
        gain = graftGain(augName, row.x, step, world, nerf);
      }
      const graftHours = graftTimeSeconds(row) / 3600;
      let worthIt;
      if (gymNow === null) {
        worthIt = paysOff(gain, graftHours);
      } else {
        worthIt = gain > 1;
      }
      if (!worthIt) {
        continue;
      }
      if (targetBuys || repAt >= augRepCost(world, augName, row)) {
        // the Eye's reason
        if (!notes.repFirst) {
          notes.repFirst = augName;
        }
        continue;
      }
      if (!best || gain > best.gain || (gain === best.gain && cost < best.cost)) {
        best = { aug: augName, cost, gain };
      }
    }
    return best;
  }
  // the implant clears every stack (GAME AugmentationHelpers.ts:77-78) and stops new ones (GraftingWork.tsx:61): first when a
  // stack is held, or when the cash also covers the next graft, judged then at its gross gain. Off the climb it takes the
  // time test too, at its gain (graftGain: the stacks it cures, the next graft's at least)
  const implantCost = CONGRUITY_BASE * GRAFT_X;
  let implantPays;
  if (gymNow !== null) {
    implantPays = true;
  } else {
    implantPays = paysOff(graftGain(CONGRUITY_IMPLANT, undefined, step, world), graftTimeSeconds({}) / 3600);
  }
  let entropyNow = NaN;
  if (world.player) {
    entropyNow = Number(world.player.entropy);
  }
  if (
    !owned.has(CONGRUITY_IMPLANT) &&
    implantCost <= cash &&
    implantPays &&
    (entropyNow > 0 || bestGraft(1, cash - implantCost, {}))
  ) {
    return { aug: CONGRUITY_IMPLANT, cost: implantCost };
  }
  let nerf = ENTROPY_MULTIPLIER;
  if (owned.has(CONGRUITY_IMPLANT)) {
    nerf = 1;
  }
  const best = bestGraft(nerf, cash, out);
  if (!best) {
    if (out.repFirst) {
      out.why = `rep reaches ${out.repFirst} first`;
    } else if (gymNow === null) {
      out.why = "no graft saves more time than it takes";
    } else {
      out.why = "no graft pays";
    }
  }
  return best;
}

// ---- WAIT SLEEVES: The Covenant (BN10) -----------------------------------------------------------------

const COVENANT = "The Covenant";
export const COVENANT_STAT_BAR = 850; // GAME FactionInfo.tsx: the invite needs 20 augs, $75b, hacking 850 and each combat stat 850
const GYM_EXP_S = 10; // GAME ClassWork.tsx + Formulas.ts: a gym's 1 exp a cycle x Powerhouse expMult 10 / 5 cycles, 5 cycles a second
// what one climb install costs the hold besides the gym exp it zeroes (counted by combatGymSeconds): climb installs land
// 30-60 s apart; this is the upper end
export const INSTALL_SECONDS = 60;
// the hold's legs that climb to the bar (the slot trains, the sleeves train, the rep target is NeuroFlux's)
export const CLIMB_LEGS = ["neuroflux", "graft", "combat"];

/** Seconds of gym time to `bar` (The Covenant's by default) in every combat stat (GAME skill.ts, the node's level mult inside), with the mults times
 * `extraMults` and `nerf` (a graft's), the player one stat at a time at the gym's rate, the sleeves' measured share (GAME Sleeve/Work/
 * Work.ts: a body's exp reaches us at its sync; lobe/sleeve/shop.js supplyOf stat, exp an hour) on top. `fresh`: from
 * 0 exp, as after an install (GAME PlayerObjectGeneralMethods.ts:95-100). */
export function combatGymSeconds(world, extraMults = {}, nerf = 1, fresh = false, bar = COVENANT_STAT_BAR) {
  const player = valueOrIfFalsy(world.player, {});
  const playerMults = valueOrIfFalsy(player.mults, {});
  const reports = valueOrIfFalsy(world.reports, {});
  const sleeveReport = valueOrIfFalsy(reports.sleeve, {});
  const sleeveSupply = valueOrIfFalsy(sleeveReport.supply, {});
  const fromSleeves = valueOrIfFalsy(sleeveSupply.stat, {});
  function multOf(key) {
    let extra = 1;
    if (isFiniteNumber(extraMults[key])) {
      extra = extraMults[key];
    }
    return valueOrIfFalsy(playerMults[key], 1) * extra * nerf;
  }
  function levelMultOf(skill) {
    return nodeMultiplier(world, `${skill[0].toUpperCase()}${skill.slice(1)}LevelMultiplier`);
  }
  function expLeft(skill) {
    let expNow = 0;
    if (!fresh) {
      expNow = numberOrZero(valueOrIfFalsy(player.exp, {})[skill]);
    }
    return Math.max(0, expForSkill(bar, multOf(skill) * levelMultOf(skill)) - expNow);
  }
  let total = 0;
  for (const skill of COMBAT_SKILLS) {
    total = total + expLeft(skill) / (GYM_EXP_S * multOf(`${skill}_exp`) + numberOrZero(fromSleeves[skill]) / 3600);
  }
  return total;
}

// ---- the climb's NeuroFlux install (the money route to 850) --------------------------------------------------

const GYM_USD_S = 2400; // GAME Work/ClassWork.tsx:57 a gym's $120 a cycle x Powerhouse costMult 20 (LocationsMetadata.ts:324), /5 x 5 cycles a second
/** The infiltration gym leg: the combat bar the slot (and spare sleeves, orders.js sleeveAsk) trains to while
 * infiltration sells for money, or 0. The difficulty reads the five-stat sum (plan/infil/targets.js rawDiff); a class keeps
 * training while the body infiltrates and infiltration gives no exp. Each target the sum cannot play yet that pays more than the
 * best now is priced: its sum s (rawDiff at the cap) asks each combat stat ceil((s - cha) / 4). Gain: its paced $/s over the best
 * now, over the horizon left past the gym (combatGymSeconds to that bar). The horizon: the node's time left, at most the last install
 * cycle's length (feats.cycleS: an install zeroes the stats); the gym takes under half of it. Cost: the slot's rep a second at
 * infiltration's rep price (S.infilMoneyPerS over S.infilRepPerS, the measured runs; the faction lobe's rate for the target: none
 * measured yet, no leg) plus the gym's fee for us and each sleeve (the bodies sleeveAsk may seat there), over the gym time.
 * The bar of the largest gain less cost, when above 0, and whose gym bill the cash in hand pays. */
export function infiltrationGymBar(world, target, brainState) {
  let usdPerRepInfil = Infinity;
  if (brainState.infilRepPerS > 0 && brainState.infilMoneyPerS > 0) {
    usdPerRepInfil = brainState.infilMoneyPerS / brainState.infilRepPerS;
  }
  const player = valueOrIfFalsy(world.player, {});
  const skills = valueOrIfFalsy(player.skills, {});
  const intelligence = numberOrZero(skills.intelligence);
  const node = valueOrIfFalsy(world.node, {});
  const nodeMults = valueOrIfFalsy(node.mults, {});
  const moneyMult = Number(valueOrIfMissing(nodeMults.InfiltrationMoney, 1));
  const targetOptions = {
    int: intelligence,
    cap: INFIL.cap,
    city: player.city,
    cash: cashOf(world),
    mode: "sell",
    mult: moneyMult,
  };
  const playableNow = rankTargets({ ...targetOptions, skills });
  let bestRate = 0;
  if (playableNow.length) {
    bestRate = playableNow[0].rate;
  }
  let rate = 0;
  if (target) {
    const factionRates = valueOrIfFalsy(lobeStateOrEmpty(world, "faction").rates, {});
    rate = Number(factionRates[target.faction]);
  }
  if (!isFiniteNumber(rate)) {
    return 0; // the slot's rep not measured yet (the rates restart at an install): no price, no leg
  }
  const bodies = numberOrZero(lobeStateOrEmpty(world, "sleeve").count);
  // what a gym second costs
  let repCostPerS = 0;
  if (rate > 0) {
    repCostPerS = (rate / 3600) * usdPerRepInfil;
  }
  const costPerS = repCostPerS + GYM_USD_S * (1 + bodies);
  const cycle = Number(valueOrIfFalsy(world.feats, {}).cycleS);
  let cycleCap = Infinity;
  if (cycle > 0) {
    cycleCap = cycle;
  }
  const horizon = Math.min(hoursLeft(world) * 3600, cycleCap);
  let pick = { net: 0, bar: 0 };
  // every target in reach of the wallet, by pay
  const reachable = rankTargets({ ...targetOptions, skills: { strength: 1e15 } });
  for (const candidate of reachable) {
    if (!(candidate.rate > bestRate) || playableNow.some((playable) => playable.name === candidate.name)) {
      continue;
    }
    const statSum = Math.ceil(Math.pow(250 * Math.max(0, candidate.security - intelligence / 1600 - INFIL.cap), 1 / 0.9));
    const bar = Math.ceil((statSum - numberOrZero(skills.charisma)) / 4);
    const gymSeconds = combatGymSeconds(world, {}, 1, false, bar);
    const net = (candidate.rate - bestRate) * (horizon - gymSeconds) - costPerS * gymSeconds;
    // the game bills the gym past 0 (ClassWork.tsx): cash pays it
    if (gymSeconds > 0 && gymSeconds < horizon / 2 && GYM_USD_S * (1 + bodies) * gymSeconds <= cashOf(world) && net > pick.net) {
      pick = { net, bar };
    }
  }
  return pick.bar;
}

const GYM_KEEP = 0.05; // the stat in training stays until another is this share lower
/** The combat stat with the lowest level (the first on a tie); `keep`, the stat in training, stays while none is GYM_KEEP lower. */
export function weakestCombatStat(world, keep = null) {
  let skills = {};
  if (world.player && world.player.skills) {
    skills = world.player.skills;
  }
  function levelOf(skill) {
    return numberOrZero(skills[skill]);
  }
  let lowest = COMBAT_SKILLS[0];
  for (let i = 1; i < COMBAT_SKILLS.length; i++) {
    if (levelOf(COMBAT_SKILLS[i]) < levelOf(lowest)) {
      lowest = COMBAT_SKILLS[i];
    }
  }
  if (COMBAT_SKILLS.includes(keep) && levelOf(lowest) >= levelOf(keep) * (1 - GYM_KEEP)) {
    return keep;
  }
  return lowest;
}

/** The batch step on the climb: combat augs on the weakest stat (its level or exp mult), then NeuroFlux. */
export function climbStep(world) {
  const skill = weakestCombatStat(world);
  return { name: COVENANT_STEP, keys: [skill, `${skill}_exp`] };
}

// the product of the items' mults, key by key
function multiplyMults(items) {
  const product = {};
  for (const item of items) {
    for (const [key, value] of Object.entries(valueOrIfFalsy(item.x, {}))) {
      product[key] = valueOrIfFalsy(product[key], 1) * value;
    }
  }
  return product;
}
/** Gym seconds an install of `items` saves: the gym now less the gym from 0 exp with their mults, less INSTALL_SECONDS. */
function savesS(world, items) {
  return combatGymSeconds(world) - combatGymSeconds(world, multiplyMults(items), 1, true) - INSTALL_SECONDS;
}

/** The batch cash and met rep buy now on the climb (augBatch on climbStep), the gym seconds now and after its install, and
 * what the install saves. */
export function climbInstallPlan(world, table) {
  const batch = augBatch(world, climbStep(world), table);
  return {
    batch,
    gym: combatGymSeconds(world),
    after: combatGymSeconds(world, multiplyMults(batch.items), 1, true),
    saves: savesS(world, batch.items),
  };
}

/** The climb's rep target: NeuroFlux's (rules.js neurofluxTarget: the levels cash buys, a donation counted where favor allows;
 * the corp's bribe fills it, orders.js bribeAsk) only while those levels would save gym time; else null (the step's own). */
export function climbTarget(step, world, table) {
  const nfgGoal = neurofluxTarget(step, world, table);
  if (!nfgGoal) {
    return null;
  }
  if (savesS(world, Array(nfgGoal.n).fill(table[AUGS.NEUROFLUX])) > 0) {
    return nfgGoal;
  }
  return null;
}

/**
 * What the WAIT SLEEVES hold still waits on, or null (the breach may go). Only on the sleeve hold's node (steps.js) with the switch on and
 * The Red Pill installed: "join" on the invite (jobs.js wants() joins it), "neuroflux"
 * while the climb's batch saves gym time past its install, no graft with GRAFT_WAIT_SECONDS or less left, and no graft scores
 * more per hour (os-brain.js installs it), "graft"
 * while a graft saves more gym time than it takes (pickGraft on COVENANT_STEP), "combat" while a stat is under the bar,
 * "invite" (the $75b and hacking 850 still short), "join" until the sleeve lobe reports the membership, then "memory" or
 * "sleeve", the next Covenant buy (covenantNext). os-brain.js holds every other install meanwhile (one drops the membership).
 * Released (null) after an hour with no progress (covenantStalled) with the next buy past the cash.
 */
export function covenantWait(world, on, table, mark = null) {
  if (!on || !isSleeveHoldNode(world) || !installedNames(world).includes(AUGS.RED_PILL) || covenantStalled(world, mark)) {
    return null;
  }
  const sleeveState = lobeStateOrEmpty(world, "sleeve");
  const joinedFactions = joinedFactionsOf(world);
  if (!joinedFactions.includes(COVENANT)) {
    const covenantRow = valueOrIfFalsy(valueOrIfFalsy(world.factions, {})[COVENANT], {});
    if (covenantRow.invited === true) {
      return "join";
    }
    const graft = pickGraft({ name: COVENANT_STEP }, world, valueOrIfFalsy(table, {}), null, cashOf(world));
    const climb = climbInstallPlan(world, valueOrIfFalsy(table, {}));
    // pickGraft's score: the factor the gym time falls by per hour, here INSTALL_SECONDS an install. The rival: the running graft
    // over the time it has left (the install cancels it), else the next graft
    const score = Math.exp(Math.log(climb.gym / climb.after) * 3600 / INSTALL_SECONDS);
    let rival;
    if (graftSecondsLeft(world, table) < Infinity) {
      rival = runningScore(world, valueOrIfFalsy(table, {}), climb.gym);
    } else if (graft) {
      rival = graft.gain;
    } else {
      rival = 0;
    }
    if (climb.saves > 0 && graftSecondsLeft(world, table) > GRAFT_WAIT_SECONDS && !(rival > score)) {
      return "neuroflux";
    }
    if (graft) {
      return "graft";
    }
    if (combatGymSeconds(world) > 0) {
      return "combat";
    }
    return "invite";
  }
  if (!(sleeveState.covenant && sleeveState.covenant.joined === true)) {
    return "join";
  }
  const next = covenantNext(world);
  if (next) {
    return next.what;
  }
  return null;
}

// a Covenant buy: memory or a body
function isCovenantBuy(want) {
  if (!want) {
    return want;
  }
  return want.what === "memory" || want.what === "sleeve";
}

/** The Covenant buys open now from the sleeve lobe's wants: memory on an owned body, and the next body; the wants after the
 * next body are for bodies not bought yet. */
function openBuys(world) {
  const allWants = valueOrIfFalsy(lobeStateOrEmpty(world, "sleeve").wants, []);
  const wants = allWants.filter(isCovenantBuy);
  const nextBody = wants.findIndex((want) => want.what === "sleeve");
  if (nextBody < 0) {
    return wants;
  }
  return wants.slice(0, nextBody + 1);
}

/** The next whole Covenant buy: the first the cash covers in the lobe's buy order (lobe/sleeve/shop.js covenantChain, no
 * part of a memory step), else the cheapest open one; null when none is listed. */
export function covenantNext(world) {
  const open = openBuys(world);
  const affordable = covenantChain(open, cashOf(world), false)[0];
  if (affordable) {
    return affordable;
  }
  let cheapest = null;
  for (const buy of open) {
    if (!cheapest || buy.cost < cheapest.cost) {
      cheapest = buy;
    }
  }
  return cheapest;
}

/** The cost of the whole Covenant buys `money` covers on a "memory" or "sleeve" wait, in the lobe's buy order
 * (lobe/sleeve/shop.js covenantChain, no part of a memory step), else 0. */
export function covenantBuysCost(world, wait, money) {
  if (wait !== "memory" && wait !== "sleeve") {
    return 0;
  }
  const wants = valueOrIfFalsy(lobeStateOrEmpty(world, "sleeve").wants, []);
  const chain = covenantChain(wants, money, false);
  let total = 0;
  for (const buy of chain) {
    total = total + buy.cost;
  }
  return total;
}

/** The running graft's score on the climb (graftBest's: the factor the gym time falls by per hour) over the seconds it has
 * left (core/formulas.js graftSecondsLeft). The Congruity Implant lifts every mult by the stacks it cures. */
function runningScore(world, table, gymNow) {
  const aug = world.augs.graft.aug;
  const stacks = Math.max(1, numberOrZero(valueOrIfFalsy(world.player, {}).entropy));
  let gymAfter;
  if (aug === AUGS.CONGRUITY) {
    gymAfter = combatGymSeconds(world, {}, ENTROPY_MULTIPLIER ** -stacks);
  } else {
    let nerf = ENTROPY_MULTIPLIER;
    if (installedNames(world).includes(AUGS.CONGRUITY)) {
      nerf = 1;
    }
    gymAfter = combatGymSeconds(world, valueOrIfFalsy(table[aug], {}).x, nerf);
  }
  return Math.exp(Math.log(gymNow / gymAfter) * 3600 / Math.max(1, graftSecondsLeft(world, table)));
}

// ---- the hold's stopping rule -----------------------------------------------------------------------------

const FLAT_MS = 3600e3; // the hold releases after an hour with no progress while the next buy is past the cash

/** How far the climb has left, as [kind, amount]: before the join, while a stat is under the bar, "gym": the gym seconds
 * (combatGymSeconds) plus a running graft's seconds left (core/formulas.js graftSecondsLeft); then "hacking": the levels short of the
 * bar for the invite; after the join, "covenant": the count of bodies and memory steps the sleeve lobe still lists (a
 * body bought, or a body's memory at the target, lowers it), null before the lobe lists them. */
function legLeft(world, table) {
  const joinedFactions = joinedFactionsOf(world);
  if (joinedFactions.includes(COVENANT)) {
    const wants = lobeStateOrEmpty(world, "sleeve").wants;
    if (!Array.isArray(wants)) {
      return null;
    }
    return ["covenant", wants.filter(isCovenantBuy).length];
  }
  const gym = combatGymSeconds(world);
  const graftLeft = graftSecondsLeft(world, table);
  if (gym > 0) {
    let graftSeconds = 0;
    if (graftLeft < Infinity) {
      graftSeconds = Math.max(0, graftLeft);
    }
    return ["gym", gym + graftSeconds];
  }
  const hacking = hackingLevelOf(world);
  return ["hacking", Math.max(0, COVENANT_STAT_BAR - hacking)];
}

/** legLeft in words. */
function legSays(leg) {
  if (leg[0] === "gym") {
    return `gym down to ${(leg[1] / 3600).toFixed(1)} h`;
  }
  if (leg[0] === "covenant") {
    return `Covenant buys down to ${leg[1]}`;
  }
  return `hacking up to ${Math.round(COVENANT_STAT_BAR - leg[1])}/${COVENANT_STAT_BAR}`;
}

/** The hold's one remembered reading {at, profitAtReading, round, corp, leg, reset, why} (os-brain.js keeps it in the node's feats, so it
 * outlives a brain restart and an install). profitAtReading: the corp's profit a second (lobe/corp.js profitPerS), the income (rules.js
 * incomeOf) with no corp. leg: legLeft, taken afresh on the first reading after an install (reset: the install's time)
 * without a new hour. A new reading on progress: p doubled (or turned positive), the corp's round moved, the corp founded,
 * or the climb's leg moved on or has less left; why names it. */
export function covenantMark(world, mark, now, table = {}) {
  const hasCorp = Boolean(world.systems && world.systems.corp && world.systems.corp.present === true);
  let corpState = {};
  if (hasCorp) {
    corpState = lobeStateOrEmpty(world, "corp");
  }
  let rawProfit;
  if (hasCorp) {
    rawProfit = corpState.profitPerS;
  } else {
    rawProfit = incomeOf(world);
  }
  const profit = numberOrZero(rawProfit);
  let round = null;
  if (hasCorp) {
    round = valueOrIfMissing(corpState.round, null);
  }
  let reset = valueOrIfMissing(world.time, null);
  if (world.time) {
    reset = valueOrIfMissing(world.time.lastAugReset, null);
  }
  const leg = legLeft(world, table);
  let previousLeg = mark;
  if (mark) {
    previousLeg = mark.leg;
  }
  const fresh = Boolean(mark) && mark.reset !== reset;
  const climbed = Boolean(leg) && !fresh && (!previousLeg || previousLeg[0] !== leg[0] || leg[1] < previousLeg[1]);
  const money = !mark || (profit > 0 && profit >= 2 * mark.profitAtReading) || round !== mark.round || hasCorp !== mark.corp;
  let minutes = 0;
  if (mark) {
    minutes = Math.round((now - mark.at) / 60e3);
  }
  if (!money && !climbed) {
    if (fresh) {
      return { ...mark, leg, reset };
    }
    return mark;
  }
  if (!money) {
    return {
      ...mark,
      at: now,
      leg,
      reset,
      why: legSays(leg),
    };
  }
  let what = null;
  if (mark) {
    if (hasCorp !== mark.corp) {
      what = "corporation founded";
    } else if (round !== mark.round) {
      const roundName = valueOrIfMissing(round, "public");
      what = `corporation round ${roundName}`;
    } else {
      let source = "income";
      if (hasCorp) {
        source = "corporation profit";
      }
      what = `${source} x2`;
    }
  }
  let why = what;
  if (what) {
    why = `${what} in ${minutes} min`;
  }
  return {
    at: now,
    profitAtReading: profit,
    round,
    corp: hasCorp,
    leg,
    reset,
    why,
  };
}

/** No progress reading for FLAT_MS and the next Covenant buy (covenantNext) past the cash; none listed counts as past it. */
function covenantStalled(world, mark) {
  const next = covenantNext(world);
  if (!mark) {
    return false;
  }
  let nowMs = 0;
  if (world.time) {
    nowMs = numberOrZero(world.time.now);
  }
  if (!(nowMs - mark.at > FLAT_MS)) {
    return false;
  }
  const nextAffordable = Boolean(next) && next.cost <= cashOf(world);
  return !nextAffordable;
}
