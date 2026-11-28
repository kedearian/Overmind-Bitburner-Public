// plan/blade/actions.js: what one action costs and pays: chance, time, stamina, rank, counts, skills and Diplomacy.
// Formulas: Action.ts and Bladeburner.ts at v3.0.1, line for line. Pure, 0 GB.
// Gotchas: stamina, not the clock, can cap the rate (effectiveSeconds). BN8 has rankMult 0.

import {
  clamp, STATS, MULTIPLIER_NAMES, KIND_CONTRACT, KIND_OPERATION, KIND_BLACKOP, KIND_GENERAL,
  multiplierByName, effectiveStat, difficultyOf, difficultyMultiplier, populationFactor, chaosFactor,
  numberOr, constantsOrFallback,
} from "/plan/blade/data.js";
import { intelligenceBonus } from "/core/formulas.js";

/** The person's raw skill by name, 0 when the person or the skill is missing. */
function rawSkillOf(person, name) {
  if (person && person.skills) {
    return Math.max(0, numberOr(person.skills[name], 0));
  }
  return 0;
}

/** A player multiplier by key, read as a number; 1 when missing or 0. */
function playerMultOf(person, key) {
  let value = 1;
  if (person.mults && person.mults[key]) {
    value = person.mults[key];
  }
  return Number(value);
}

/** The mults given, or an empty object when none are given. */
function multsOrEmptyIfFalsy(mults) {
  if (mults) {
    return mults;
  }
  return {};
}

/** calculateStaminaPenalty. Full competence at half the maximum, linear below it. */
export function staminaPenalty(stamina, maxStamina) {
  let max = 1;
  if (Number(maxStamina) > 0) {
    max = Number(maxStamina);
  }
  return Math.min(1, Math.max(0, numberOr(stamina, 0)) / (0.5 * max));
}

/** The [stat, weight, decay] terms of an action, for each stat with a weight, in STATS order. */
function termsOf(action) {
  const terms = [];
  for (const stat of STATS) {
    let weight = 0;
    if (action.weights) {
      weight = numberOr(action.weights[stat], 0);
    }
    if (!weight) {
      continue;
    }
    let decay = 0;
    if (action.decays) {
      decay = numberOr(action.decays[stat], 0);
    }
    terms.push([stat, weight, decay]);
  }
  return terms;
}

/**
 * Action.getSuccessChance. env = what the division holds: mults (skillMultsFor), level (1 for
 * a black op), stamina, maxStamina, populationEstimate, chaos, comms (Raid is 0 without one), constants. No team term: the lobe
 * recruits none.
 */
const TERMS = new WeakMap(); // action -> [stat, weight, decay] for each stat with a weight, in STATS order (a cache)
export function successChance(action, person, env = {}) {
  const constants = constantsOrFallback(env.constants);
  const mults = multsOrEmptyIfFalsy(env.mults);
  const level = numberOr(env.level, 1);
  if (action.requiresCommunity && !(Number(env.comms) > 0)) {
    return 0;
  }

  let terms = TERMS.get(action);
  if (!terms) {
    terms = termsOf(action);
    TERMS.set(action, terms);
  }
  let competence = 0;
  for (const [stat, weight, decay] of terms) {
    competence += weight * Math.pow(effectiveStat(person, stat, mults), decay);
  }
  let intelligence = 0;
  if (person.skills && person.skills.intelligence) {
    intelligence = person.skills.intelligence;
  }
  competence *= intelligenceBonus(intelligence, 0.75);
  competence *= staminaPenalty(env.stamina, env.maxStamina);
  competence *= populationFactor(action, env.populationEstimate, constants);
  competence *= multiplierByName(mults, MULTIPLIER_NAMES.successAll);
  if (action.kind === KIND_CONTRACT) {
    competence *= multiplierByName(mults, MULTIPLIER_NAMES.successContract);
  }
  if (action.kind === KIND_OPERATION || action.kind === KIND_BLACKOP) {
    competence *= multiplierByName(mults, MULTIPLIER_NAMES.successOperation);
  }
  if (action.isStealth) {
    competence *= multiplierByName(mults, MULTIPLIER_NAMES.successStealth);
  }
  if (action.isKill) {
    competence *= multiplierByName(mults, MULTIPLIER_NAMES.successKill);
  }
  competence *= playerMultOf(person, "bladeburner_success_chance");

  const difficulty = difficultyOf(action, level) * chaosFactor(action, env.chaos, constants);
  if (!(difficulty > 0) || !Number.isFinite(competence)) {
    return 0;
  }
  return Math.min(1, competence / difficulty);
}

/** Action.getActionTime, in seconds. A black operation takes half as long again. */
export function actionSeconds(action, person, env = {}) {
  const constants = constantsOrFallback(env.constants);
  const mults = multsOrEmptyIfFalsy(env.mults);
  const level = numberOr(env.level, 1);
  const difficulty = difficultyOf(action, level);
  const effAgi = effectiveStat(person, "agility", mults);
  const effDex = effectiveStat(person, "dexterity", mults);
  const statFac =
    0.5 *
    (Math.pow(effAgi, constants.EffAgiExponentialFactor) +
      Math.pow(effDex, constants.EffDexExponentialFactor) +
      effAgi / constants.EffAgiLinearFactor +
      effDex / constants.EffDexLinearFactor);
  if (!(statFac > 0)) {
    return Infinity;
  }
  const base = Math.max(1, ((difficulty / constants.DifficultyToTimeFactor) * multiplierByName(mults, MULTIPLIER_NAMES.actionTime)) / statFac);
  let penalty = 1;
  if (action.kind === KIND_BLACKOP) {
    penalty = 1.5;
  }
  return Math.ceil(base * penalty);
}

/** The level reward factor: rewardFac per level above 1, flat for a black operation. */
function rewardOf(action, level) {
  if (action.kind === KIND_BLACKOP) {
    return 1;
  }
  return Math.pow(numberOr(action.rewardFac, 1), Math.max(1, level) - 1);
}

/** calculateActionRankGain. The BitNode multiplies it, and BitNode 8 sets it to 0. */
export function rankGainOf(action, level = 1, rankMult = 1) {
  const gain = numberOr(action.rankGain, 0);
  if (!gain) {
    return 0;
  }
  const reward = rewardOf(action, level);
  return gain * reward * numberOr(rankMult, 0);
}

/** calculateActionRankLoss. The BitNode does not soften a loss. */
export function rankLossOf(action, level = 1) {
  const loss = numberOr(action.rankLoss, 0);
  if (!loss) {
    return 0;
  }
  const reward = rewardOf(action, level);
  return loss * reward;
}

/** Stamina one attempt costs, win or lose. A general action reads 0 here, though Training costs 0.5 x BaseStaminaLoss (completeAction); no caller prices one. */
export function staminaCostOf(action, level = 1, constants) {
  const gameConstants = constantsOrFallback(constants);
  if (action.kind === KIND_GENERAL) {
    return 0;
  }
  return gameConstants.BaseStaminaLoss * difficultyMultiplier(difficultyOf(action, level), gameConstants);
}

/** The most HP one failure takes: hpLoss x the difficulty multiplier, +10%, rounded up (Bladeburner.ts:983-985, black operations :1061-1063). */
export function damageOf(action, level = 1, constants) {
  const hpLoss = numberOr(action.hpLoss, 0);
  return Math.ceil(1.1 * hpLoss * difficultyMultiplier(difficultyOf(action, level), constants));
}

/** calculateMaxStamina. Agility carries it, and Cyber's Edge multiplies it. */
export function maxStaminaOf(person, staminaBonus, mults) {
  const base = Math.pow(effectiveStat(person, "agility", multsOrEmptyIfFalsy(mults)), 0.8);
  const playerMult = playerMultOf(person, "bladeburner_max_stamina");
  // multiplierByName gets mults as given: a null mults reads as 0 there
  return Math.max(1e-9, (base + numberOr(staminaBonus, 0)) * multiplierByName(mults, MULTIPLIER_NAMES.stamina) * playerMult);
}

/**
 * The division's staminaBonus, read back out of getStamina's maximum (maxStaminaOf inverted).
 * Training adds 0.04 a completion and no getter reports it. 0 when nothing to invert.
 */
export function staminaBonusOf(person, maxStamina, mults) {
  const max = Number(maxStamina);
  if (!(max > 0) || !person) {
    return 0;
  }
  const playerMult = playerMultOf(person, "bladeburner_max_stamina");
  const scale = multiplierByName(multsOrEmptyIfFalsy(mults), MULTIPLIER_NAMES.stamina) * playerMult;
  if (!(scale > 0)) {
    return 0;
  }
  const base = Math.pow(effectiveStat(person, "agility", multsOrEmptyIfFalsy(mults)), 0.8);
  return Math.max(0, max / scale - base);
}

/** calculateStaminaGainPerSecond. */
export function staminaGainPerSecond(person, maxStamina, mults, constants) {
  const gameConstants = constantsOrFallback(constants);
  const effAgi = effectiveStat(person, "agility", multsOrEmptyIfFalsy(mults));
  const bonus = numberOr(maxStamina, 0) / gameConstants.MaxStaminaToGainFactor;
  const gain = (gameConstants.StaminaGainPerSecond + bonus) * Math.pow(effAgi, 0.17);
  const playerMult = playerMultOf(person, "bladeburner_stamina_gain");
  // multiplierByName gets mults as given: a null mults reads as 0 there
  return Math.max(0, gain * multiplierByName(mults, MULTIPLIER_NAMES.stamina) * playerMult);
}

/** How fast the count of one contract or operation grows back, per second. */
export function countRegenPerSecond(action, constants) {
  const gameConstants = constantsOrFallback(constants);
  let growth = action.growth;
  if (!growth) {
    growth = {};
  }
  const min = numberOr(growth.min, 0);
  const max = numberOr(growth.max, 0);
  const divisor = numberOr(growth.div, 1);
  if (!max) {
    return 0;
  }
  return (min + max) / 2 / divisor / gameConstants.ActionCountGrowthPeriod;
}

/** Skill.calculateCost, for count levels above the level held now. */
export function skillCost(skill, currentLevel = 0, count = 1, costMult = 1) {
  const base = numberOr(skill.baseCost, 1);
  const increase = numberOr(skill.costInc, 1);
  const level = Math.max(0, Math.floor(numberOr(currentLevel, 0)));
  const levelsToBuy = Math.max(1, Math.floor(numberOr(count, 1)));
  const multiplier = numberOr(costMult, 1);
  return Math.round(levelsToBuy * multiplier * (base + increase * (level + (levelsToBuy - 1) / 2)));
}

/** The level cap of a skill. Only Overclock has one, at 90. */
export function skillCap(skill) {
  const cap = Number(skill.maxLvl);
  if (Number.isFinite(cap) && cap > 0) {
    return cap;
  }
  return Infinity;
}

/** Whether some skill's next level fits in `points`. */
export function anySkillAffordable(skills, levels, points, costMult = 1) {
  if (!(points > 0)) {
    return false;
  }
  return skills.some((skill) => {
    const level = Math.max(0, Math.floor(numberOr(levels[skill.name], 0)));
    if (level + 1 > skillCap(skill)) {
      return false;
    }
    return skillCost(
      skill,
      level,
      1,
      costMult,
    ) <= points;
  });
}

/** The default skip for surplusSkills: no skill is left out. */
function skipNone() {
  return false;
}

/**
 * The surplus: once no level prices a gain, points over twice the dearest next level fill
 * the cheapest levels, the reserve kept for the next priced one.
 * skip(s): a skill the fill leaves out (planSkills: contract money the income dwarfs). Mutates levels. -> [{name, count, cost, gain: 0, why}].
 */
export function surplusSkills(skills, levels, points, costMult = 1, skip = skipNone) {
  function levelOf(skill) {
    return Math.floor(numberOr(levels[skill.name], 0));
  }
  function openSkills() {
    return skills.filter((skill) => levelOf(skill) + 1 <= skillCap(skill) && !skip(skill));
  }
  function nextCost(skill) {
    return skillCost(
      skill,
      levelOf(skill),
      1,
      costMult,
    );
  }
  let dearest = 0;
  for (const skill of openSkills()) {
    dearest = Math.max(dearest, nextCost(skill));
  }
  const reserve = 2 * dearest;
  const fill = {};
  for (let round = 0; round < 2000 && points > reserve; round++) {
    const candidates = openSkills();
    candidates.sort((first, second) => nextCost(first) - nextCost(second));
    const skill = candidates[0];
    if (!skill || nextCost(skill) > points - reserve) {
      break;
    }
    points -= nextCost(skill);
    let filled = fill[skill.name];
    if (!filled) {
      filled = 0;
    }
    fill[skill.name] = filled + 1;
    levels[skill.name] = levelOf(skill) + 1;
  }
  return Object.entries(fill).map(([name, count]) => {
    const skill = skills.find((entry) => entry.name === name);
    return {
      name,
      count,
      cost: skillCost(
        skill,
        levels[name] - count,
        count,
        costMult,
      ),
      gain: 0,
      why: `${name} +${count}: surplus points (over 2x the dearest next level)`,
    };
  });
}

/**
 * getDiplomacyPercentage: chaos percent one Diplomacy takes off, charisma^0.045 + cha/1000 on
 * RAW charisma (no effective skill). ~1-2% per 60 s under charisma 1000.
 */
export function diplomacyPercent(person) {
  const charisma = rawSkillOf(person, "charisma");
  if (!(charisma > 0)) {
    return 0;
  }
  return Math.pow(charisma, 0.045) + charisma / 1e3;
}

/** Field Analysis: the percent one run moves the city's estimate toward the true population (Bladeburner.ts:1126-1143). */
export function analysisPercent(person) {
  let mult = 1;
  if (person && person.mults) {
    mult = numberOr(person.mults.bladeburner_analysis, 1);
  }
  const hackingPart = 0.04 * Math.pow(rawSkillOf(person, "hacking"), 0.3);
  const intelligencePart = 0.04 * Math.pow(rawSkillOf(person, "intelligence"), 0.9);
  const charismaPart = 0.02 * Math.pow(rawSkillOf(person, "charisma"), 0.3);
  return (hackingPart + intelligencePart + charismaPart) * mult;
}

/** The time one attempt really costs: the longer of its seconds and its stamina's return. */
export function effectiveSeconds(seconds, staminaCost, gainPerSecond) {
  const time = Math.max(0, numberOr(seconds, 0));
  const cost = Math.max(0, numberOr(staminaCost, 0));
  const gain = numberOr(gainPerSecond, 0);
  if (!(cost > 0) || !(gain > 0)) {
    return Math.max(1, time);
  }
  return Math.max(1, time, cost / gain);
}

/** Expected rank from one attempt, the loss on a failure included. */
export function expectedRank(candidate) {
  const chance = clamp(numberOr(candidate.chance, 0), 0, 1);
  return chance * numberOr(candidate.rankGain, 0) - (1 - chance) * numberOr(candidate.rankLoss, 0);
}

/** Rank for each second the attempt really costs. */
export function rankRate(candidate, gainPerSecond) {
  const seconds = effectiveSeconds(candidate.seconds, candidate.staminaCost, gainPerSecond);
  return expectedRank(candidate) / seconds;
}
