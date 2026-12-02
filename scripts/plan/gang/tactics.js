// plan/gang/tactics.js: the gang lobe's fixed rules. Pure, 0 GB.
// Task: the respect task (Terrorism) once a member's stats clear it by a margin, else training; the weakest
// member cleans while the wanted penalty is low. Ascension: the best gain over a fixed bar. Gear: value per dollar.
// Gotcha: members are read as m["hack"].

import { MEMBER_STATS, CYCLES_PER_POWER_UPDATE, RIVAL_POWER_FACTORS, TASK_TRAIN_COMBAT, TASK_TRAIN_HACKING, trainTaskFor, cleanTaskFor, wantedPenalty, statWeightOf } from "/plan/gang/formulas.js";
import { numberOrOne, numberOrZero } from "/core/helpers.js";

/** The respect task: a combat gang's Terrorism scales with territory^2, a hacking gang has only Cyberterrorism (tasks.ts:134-146, :315-335). */
export function respectTaskFor(isHacking) {
  if (isHacking) {
    return "Cyberterrorism";
  }
  return "Terrorism";
}

/**
 * Tasks for the whole gang -> Map name -> task. The respect task once statWeight - 4 x difficulty (formulas.ts:18-26)
 * passes opts.terrorMargin: under it a member adds more wanted than respect, so it trains instead.
 * While the wanted penalty is under opts.cleanUnder the weakest member cleans: one cleaner halves wanted every
 * 23 min (Gang.ts:162-172), and strong members on Terrorism add under 1% wanted, so it rarely fires.
 * Only while wanted is above its floor of 1 (Gang.ts:169): a new gang has respect 1 and wanted 1, a penalty of 0.5 that
 * no cleaning lowers, and its cleaner would earn no respect.
 */
export function planTasks(gang, members, tasks, opts) {
  const work = respectTaskFor(opts.isHacking);
  let task = tasks[work];
  if (!task) {
    task = {};
  }

  function marginOf(member) {
    return statWeightOf(member, task) - 4 * numberOrZero(task.difficulty);
  }

  function taskFor(member) {
    if (marginOf(member) > opts.terrorMargin) {
      return work;
    }
    return trainTaskFor(opts.isHacking);
  }

  // each member's [name, task]; members must be a list
  const entries = members.map((member) => [member.name, taskFor(member)]);
  const plan = new Map(entries);
  if (members.length && Number(gang.wantedLevel) > 1 && wantedPenalty(gang) < opts.cleanUnder) {
    let weakest = members[0];
    for (let i = 1; i < members.length; i += 1) {
      if (marginOf(members[i]) < marginOf(weakest)) {
        weakest = members[i];
      }
    }
    plan.set(weakest.name, cleanTaskFor(opts.isHacking, Object.keys(tasks)));
  }
  return plan;
}

/** A rival's expected power gain in one update: half the time 0.5% of its power, at most 0.85, else 0.75 x a roll in
 * [0.5, 1) x its territory x its power factor (Gang.ts:196-210). */
export function rivalGain(rival) {
  let powerFactor = RIVAL_POWER_FACTORS[rival.name];
  if (powerFactor === null || powerFactor === undefined) {
    powerFactor = 1;
  }
  return 0.5 * Math.min(0.85, 0.005 * numberOrZero(rival.power)) + 0.28125 * numberOrZero(rival.territory) * powerFactor;
}

/** Our power gain in one update with `crew` on Territory Warfare: 0.015 x territory (at least 0.002) x each member's stat sum / 95 (Gang.ts:367-374, GangMember.ts:90-92). */
export function crewGain(crew, territory) {
  const territoryPart = 0.015 * Math.max(0.002, numberOrZero(territory));
  function statSumOf(member) {
    let statSum = 0;
    for (const stat of MEMBER_STATS) {
      statSum = statSum + numberOrZero(member[stat]);
    }
    return statSum;
  }

  // each member's stat sum / 95, added in order; crew must be a list
  const crewStats = crew.reduce((total, member) => total + statSumOf(member) / 95, 0);
  return territoryPart * crewStats;
}

/** The territory the winner of a clash takes from the loser. */
function territoryTaken(winner, loser) {
  return Math.min(loser.territory, Math.max(1, 1 + Math.log(winner.power / loser.power) / Math.log(50)) * 0.0001);
}

/**
 * One update of the rivals' expected powers and territory (Gang.ts:175-270), in place. Each gains rivalGain, then the
 * clashes: every gang that holds territory, ours too, attacks one other such gang picked at random (1 / (gangs - 1)),
 * and a clash with us is skipped while our warfare is off. A clash between two rivals is won with chance p / (p + q);
 * the winner takes 0.0001 x max(1, 1 + ln(p / q) / ln 50) of the loser's territory (the roll averages 1), and the loser
 * keeps 1 / 1.01 of its power.
 */
export function stepRivals(sides) {
  for (const side of sides) {
    side.power += rivalGain(side);
  }
  // the rivals that hold territory and us: gangs - 1 of them
  const holders = sides.filter((side) => side.territory > 0);
  const pick = 1 / holders.length;
  const keep = sides.map(() => 1);
  const land = sides.map(() => 0);
  for (let i = 0; i < sides.length; i += 1) {
    const attacker = sides[i];
    for (let j = 0; j < sides.length; j += 1) {
      const defender = sides[j];
      if (i === j || !(attacker.territory > 0) || !(defender.territory > 0)) {
        continue;
      }
      const win = attacker.power / (attacker.power + defender.power);
      keep[i] *= 1 - pick * (1 - win) * (1 - 1 / 1.01);
      keep[j] *= 1 - pick * win * (1 - 1 / 1.01);
      const moved = pick * (win * territoryTaken(attacker, defender) - (1 - win) * territoryTaken(defender, attacker));
      land[i] += moved;
      land[j] -= moved;
    }
  }
  for (let i = 0; i < sides.length; i += 1) {
    const side = sides[i];
    side.power *= keep[i];
    side.territory = Math.max(0, side.territory + land[i]);
  }
}

/** The first update, within `updates`, at which the expected powers give a win chance of at least `bar` against every rival; -1 if none. */
export function updatesToChance(power, gain, rivals, bar, updates) {
  const ratio = bar / (1 - bar);
  let ourPower = numberOrZero(power);
  const rivalCopies = rivals.map((rival) => ({ ...rival, power: numberOrZero(rival.power) }));
  for (let update = 0; update <= updates; update += 1) {
    if (rivalCopies.every((rival) => ourPower >= ratio * rival.power)) {
      return update;
    }
    ourPower += gain;
    stepRivals(rivalCopies);
  }
  return -1;
}

/**
 * Territory warfare (Gang.ts:175-273). The win chance against a gang is p / (p + q) on the two powers
 * (AllGangs.ts:73-77): warfare engages while it is at least opts.warChance against every other gang that holds territory.
 * While the gang is full and a rival holds territory, the opts.warCrew members on the respect task with the most defence
 * work Territory Warfare, but only when the expected powers reach that chance within opts.updates power updates: only
 * the crew adds power, and only it can die in a clash, at 1% / def^0.6 a lost clash and half that a won one
 * (Gang.ts:286-305). Power and deaths read the crew's task only at the power update, and a task change costs nothing
 * (GangMember.ts:94-101), so the crew works Territory Warfare only while opts.updateNext is not false (the next game chunk
 * holds the power update) and keeps its respect task between updates. Sets the crew's tasks in plan
 * -> {engage, chance, reachIn, crewNames} (chance null with no rival left; reachIn the updates to the chance, -1 out of
 * reach, null while the gang is not full or no member is on the respect task; crewNames the crew while in reach).
 */
export function planWar(info, members, plan, others, opts) {
  const ourPower = numberOrZero(info.power);

  function winChance(rivalPower) {
    if (ourPower + rivalPower > 0) {
      return ourPower / (ourPower + rivalPower);
    }
    return 0;
  }

  const rivals = others.filter((other) => Number(other.territory) > 0);
  if (!rivals.length) {
    return { engage: false, chance: null, reachIn: null, crewNames: [] };
  }
  const chances = rivals.map((rival) => winChance(numberOrZero(rival.power)));
  const chance = Math.min(...chances);
  let reachIn = null;
  let crewNames = [];
  if (opts.full) {
    const work = respectTaskFor(opts.isHacking);
    const onWork = members.filter((member) => plan.get(member.name) === work);
    onWork.sort((first, second) => second.def - first.def);
    const crew = onWork.slice(0, opts.warCrew);
    if (crew.length) {
      const gain = crewGain(crew, info.territory);
      const updates = Math.max(0, numberOrZero(opts.updates));
      reachIn = updatesToChance(
        ourPower,
        gain,
        rivals,
        opts.warChance,
        updates,
      );
      if (reachIn >= 0) {
        crewNames = crew.map((member) => member.name);
      }
      if (reachIn >= 0 && opts.updateNext !== false) {
        for (const member of crew) {
          plan.set(member.name, "Territory Warfare");
        }
      }
    }
  }
  return { engage: chance >= opts.warChance, chance, reachIn, crewNames };
}

/**
 * The gang's power-update clock. The game processes a gang in chunks of 10 to 25 cycles (more under lag, 25 in bonus
 * time) and runs the power update in the chunk that brings its stored cycles to 100 (Gang.ts:101-124, :180-185); every
 * gang's power moves only then. `counted` is the cycles counted since the last update seen, `chunk` the cycles in the
 * last chunk. A power change seen: the count past 100 carries over; when the count was not kept, the most the game can
 * have carried over (chunk - 1), so the crew goes to Territory Warfare early, never late.
 */
export function cyclesAfterUpdate(counted, chunk) {
  const left = counted - CYCLES_PER_POWER_UPDATE;
  if (left >= 0 && left < chunk) {
    return left;
  }
  return Math.max(0, chunk - 1);
}

/** The most cycles the game processes in one chunk (GangConstants.maxCyclesToProcess). */
const MOST_CYCLES_IN_A_CHUNK = 25;

/**
 * True when the power update can fall in either of the next two chunks: the next one as long as the last, the one
 * after at the most a chunk can hold. Two chunks, so a pass that runs one chunk late still has the crew on Territory
 * Warfare. True while the count is unknown.
 */
export function updateInNextChunk(counted, chunk) {
  if (!(chunk > 0)) {
    return true;
  }
  return counted + chunk + MOST_CYCLES_IN_A_CHUNK >= CYCLES_PER_POWER_UPDATE;
}

/** Ascension multiplier for a number of ascension points. */
function ascMultFor(points) {
  return Math.max(1, Math.sqrt(points / 2000));
}

/** The weight of a stat when the task has none: the stats the training task raises. */
function trainingWeight(stat, isHacking) {
  let trained;
  if (isHacking) {
    trained = stat === "hack";
  } else {
    trained = !["hack", "cha"].includes(stat);
  }
  if (trained) {
    return 1;
  }
  return 0;
}

/**
 * What ascending multiplies a member's stats by on its task (geometric mean, weighted by the task's stat weights; with
 * no weights the training stats): the mult is max(1, sqrt(points / 2000)) and an ascension adds exp - 1000 points
 * (formulas.ts:81-87, GangMember.ts:264-288). getMemberInformation carries both, so no getAscensionResult call.
 */
export function ascendGain(member, task, isHacking) {
  let taskStats = task;
  if (!taskStats) {
    taskStats = {};
  }
  const taskWeights = MEMBER_STATS.map((stat) => numberOrZero(taskStats[`${stat}Weight`]));
  let weights = taskWeights;
  if (!taskWeights.some((weight) => weight > 0)) {
    weights = MEMBER_STATS.map((stat) => trainingWeight(stat, isHacking));
  }

  function logGainOf(stat) {
    const points = numberOrZero(member[`${stat}_asc_points`]);
    const newPoints = Math.max(0, numberOrZero(member[`${stat}_exp`]) - 1000);
    return Math.log(ascMultFor(points + newPoints) / ascMultFor(points));
  }

  let weightedLogs = 0;
  for (let i = 0; i < MEMBER_STATS.length; i += 1) {
    weightedLogs = weightedLogs + weights[i] * logGainOf(MEMBER_STATS[i]);
  }
  let weightTotal = 0;
  for (const weight of weights) {
    weightTotal = weightTotal + weight;
  }
  return Math.exp(weightedLogs / weightTotal);
}

/** How much a gear stat counts for a member on this task. */
function gearWeight(taskName, task, stat) {
  if (taskName === TASK_TRAIN_COMBAT) {
    if (stat === "hack" || stat === "cha") {
      return 0.2;
    }
    return 1;
  }
  if (taskName === TASK_TRAIN_HACKING) {
    if (stat === "hack") {
      return 1;
    }
    return 0;
  }
  return numberOrZero(task[`${stat}Weight`]) / 100;
}

/** Gear to buy this pass inside `cash`, best value per dollar first. Value = stat multipliers added, weighted by the member's task. */
export function planEquipment(members, items, tasks, plan, cash) {
  let budget = Math.max(0, numberOrZero(cash));
  const wants = [];
  for (const member of members) {
    let upgrades = member.upgrades;
    if (!upgrades) {
      upgrades = [];
    }
    let augmentations = member.augmentations;
    if (!augmentations) {
      augmentations = [];
    }
    const owned = new Set([...upgrades, ...augmentations]);
    let taskName = plan.get(member.name);
    if (!taskName) {
      taskName = member.task;
    }
    let task = tasks[taskName];
    if (!task) {
      task = {};
    }
    const weights = MEMBER_STATS.map((stat) => gearWeight(taskName, task, stat));
    for (const item of items) {
      if (owned.has(item.name) || !(item.cost > 0)) {
        continue;
      }
      let gain = 0;
      for (let i = 0; i < MEMBER_STATS.length; i += 1) {
        let statMult = 1;
        if (item.stats) {
          statMult = numberOrOne(item.stats[MEMBER_STATS[i]]);
        }
        gain += weights[i] * (statMult - 1);
      }
      if (gain <= 0) {
        continue;
      }
      wants.push({
        member: member.name,
        item: item.name,
        cost: item.cost,
        value: gain / item.cost,
      });
    }
  }
  wants.sort((first, second) => second.value - first.value);
  const buys = [];
  for (const want of wants) {
    if (want.cost > budget) {
      continue;
    }
    budget -= want.cost;
    buys.push(want);
  }
  return buys;
}
