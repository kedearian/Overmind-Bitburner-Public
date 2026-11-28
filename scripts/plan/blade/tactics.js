// plan/blade/tactics.js: the blade lobe's decisions: the action, the skill, the city. Pure, 0 GB.
// tools/test-blade.mjs replays the simulator's fixed-seed picks through chooseAction.
// Gotchas: never name a local `share` (2.4 GB) or a field `attempt` (billed as the codingcontract call).

import { populationEstimate, skillMultipliers, numberOr } from "/plan/blade/data.js";
import {
  rankRate, effectiveSeconds, expectedRank, successChance, actionSeconds, rankGainOf, rankLossOf, staminaCostOf, maxStaminaOf,
  staminaGainPerSecond, skillCost, skillCap, surplusSkills, anySkillAffordable, countRegenPerSecond,
} from "/plan/blade/actions.js";

// A black op runs once the low end of its success range reaches this bar.
export const BLACKOP_BAR = 0.5;
// The percent of the gap to the true population one success closes (Bladeburner.ts:803-820). Tracking closes a count of
// 100 to 1000 only, so it is left out.
const ESTIMATE_PERCENT = { Investigation: 0.4, "Undercover Operation": 0.8 };
const FIELD_ANALYSIS_S = 30; // data/GeneralActions.ts

/**
 * Whether only a better population estimate can open the black op: its range straddles the bar. On an estimate over
 * the true population the range is [real r, real], and skills cannot lift the low end past r (Action.ts:144-166).
 * op = {open, chance (the low end), high}.
 */
export function needsBetterEstimate(op) {
  if (!op) {
    return false;
  }
  // a falsy open is returned as it is
  if (!op.open) {
    return op.open;
  }
  if (!(op.chance < BLACKOP_BAR)) {
    return false;
  }
  return Number(op.high) >= BLACKOP_BAR;
}
const COUNT_HORIZON_S = 3600; // a stocked count spreads over this when the skill objective blends actions
const MAX_SKILL_BUYS = 8; // priced buys a pass
const CITY_MARGIN = 0.15; // a move must win by this: only the current city gives chances
const MONEY_SHARE = 0.01; // a contract-money level must add this share of the node's income a second
const CONTRACT_MONEY = "Contract Money"; // BladeburnerMultName.Money (Enums.ts:91)

/** Whether a failure of this action would take the last of the player's HP. */
function couldKill(action, hp) {
  return action.chance < 1 && action.damage >= hp;
}

/**
 * What to do next -> {name (the game's action name), rest?, blackOp?}.
 * situation = {stamina, maxStamina, gain (stamina a second), resting, chaos, blackOp: {name, open, chance, high} | null,
 *   analysis (the percent one Field Analysis moves the estimate, actions.js analysisPercent),
 *   actions: [{name, count, chance, chanceCalm (at the chaos one Diplomacy leaves), seconds, staminaCost, rankGain, rankLoss,
 *   growth (the mean count growth of one period; never `grow`: the name bills ns.grow), damage (actions.js damageOf)}],
 *   hp (the player's HP, given only while the body runs infiltration: at 0 the hospital cancels the run, Infiltration.ts:82-88)}.
 */
export function chooseAction(situation) {
  // 1. Rest under half the tank, up to 90%. The stamina penalty starts under 50% (Bladeburner.ts:167). Every rest is the
  // Chamber, which gives 2 HP and 1% of the tank each 60 s (Bladeburner.ts:1199-1204, Constants.ts:51-52). HP refills
  // nowhere else but a hospital or an install.
  let restShare = 0.5;
  if (situation.resting) {
    restShare = 0.9;
  }
  if (situation.stamina < restShare * situation.maxStamina) {
    return { name: "Hyperbolic Regeneration Chamber", rest: true };
  }
  // 2. The black op, once its chance clears the bar.
  const blackOp = situation.blackOp;
  if (blackOp && blackOp.open && blackOp.chance >= BLACKOP_BAR) {
    return { name: blackOp.name, blackOp: true };
  }
  // 2b. While the black op waits on the estimate, the action that closes the most percent of the gap a second.
  if (needsBetterEstimate(situation.blackOp)) {
    let pick = { name: "Field Analysis", rate: numberOr(situation.analysis, 0) / FIELD_ANALYSIS_S };
    for (const action of situation.actions) {
      if (!ESTIMATE_PERCENT[action.name] || action.count < 1 || couldKill(action, situation.hp)) {
        continue;
      }
      const seconds = effectiveSeconds(action.seconds, action.staminaCost, situation.gain);
      const rate = (ESTIMATE_PERCENT[action.name] * action.chance) / seconds;
      if (rate > pick.rate) {
        pick = { name: action.name, rate };
      }
    }
    return { name: pick.name };
  }
  // 3. The best expected rank a second the attempt really costs, at any chance. An action whose failure takes the last
  // of situation.hp is skipped, as it repeats and a failure ends an infiltration run. The black op above is not skipped:
  // it ends after one attempt.
  let best = null;
  let rate = 0;
  let calm = 0;
  for (const action of situation.actions) {
    if (action.count < 1 || couldKill(action, situation.hp)) {
      continue;
    }
    const actionRate = rankRate(action, situation.gain);
    if (actionRate > rate) {
      rate = actionRate;
      best = action;
    }
    calm = Math.max(calm, rankRate({ ...action, chance: action.chanceCalm }, situation.gain));
  }
  // 4. Diplomacy when an hour of the rate it gives back beats its 60 s (the chaos factor, Action.ts:94-103).
  if (situation.chaos > 50 && (calm - rate) * 3600 > 60 * rate) {
    return { name: "Diplomacy" };
  }
  // 5. Incite Violence adds 3 minutes of growth to all nine counts for 60 s (Bladeburner.ts:1221-1227). Only an empty
  // count gains, valued as what its action pays over the same seconds spent on the best stocked one.
  let incite = 0;
  for (const action of situation.actions) {
    if (action.count < 1) {
      const seconds = effectiveSeconds(action.seconds, action.staminaCost, situation.gain);
      incite += 0.375 * action.growth * Math.max(0, expectedRank(action) - rate * seconds);
    }
  }
  if (incite / 60 > rate) {
    return { name: "Incite Violence" };
  }
  if (best) {
    return { name: best.name };
  }
  return { name: "Training" };
}

/**
 * What the run is short of, as one number a skill can move. A rank-unlocked black op under its bar: its completion
 * rate, chance (to the bar) over time, so Overclock sells while an op waits. Else the rank rate: the actions best
 * first, each held to its supply (regrowth + the stock over COUNT_HORIZON_S), so a count-bound best action leaves time
 * to the next. -> {kind, value}.
 * state.blackOpChance (planSkills): the chance the lobe read for the open black op at the levels held.
 */
export function skillObjective(state = {}, mode = "") {
  const table = state.table;
  let person = state.person;
  if (!person) {
    person = { skills: {}, mults: {} };
  }
  let levels = state.levels;
  if (!levels) {
    levels = {};
  }
  const mults = skillMultipliers(table, levels);
  const constants = table.constants;
  const maxStamina = maxStaminaOf(person, state.staminaBonus, mults);
  let stamina = maxStamina;
  if (Number.isFinite(Number(state.stamina))) {
    stamina = Number(state.stamina);
  }
  const env = {
    mults,
    constants,
    stamina,
    maxStamina,
    populationEstimate: populationEstimate(state.populationEstimate, constants),
    chaos: state.chaos,
    comms: 1,
  };

  let next = table.blackOps[Math.max(0, Math.floor(numberOr(state.blackOpsDone, 0)))];
  if (!next) {
    next = null;
  }
  if (mode !== "rank" && next && numberOr(state.rank, 0) >= numberOr(next.reqdRank, 0)) {
    // state.chanceFix (planSkills): the lobe's read chance over the formula's, so skills and the gate use the same chance
    const formulaChance = successChance(next, person, { ...env, level: 1 });
    const chance = Math.min(1, formulaChance * numberOr(state.chanceFix, 1));
    if (mode === "blackop" || chance < BLACKOP_BAR) {
      const seconds = actionSeconds(next, person, { ...env, level: 1 });
      return { kind: "blackop", chance, value: Math.min(chance, BLACKOP_BAR) / Math.max(1, seconds) };
    }
  }

  const gain = staminaGainPerSecond(
    person,
    maxStamina,
    mults,
    constants,
  );
  const rows = [];
  for (const action of table.levelable) {
    let level = 1;
    if (state.actionLevels) {
      level = numberOr(state.actionLevels[action.name], 1);
    }
    const inner = { ...env, level };
    const candidate = {
      chance: successChance(action, person, inner),
      rankGain: rankGainOf(action, level, state.rankMult),
      rankLoss: rankLossOf(action, level),
      seconds: actionSeconds(action, person, inner),
      staminaCost: staminaCostOf(action, level, constants),
    };
    const rate = rankRate(candidate, gain);
    if (!(rate > 0)) {
      continue;
    }
    let stocked = 0;
    if (state.counts) {
      stocked = Math.max(0, numberOr(state.counts[action.name], 0));
    }
    const supply = countRegenPerSecond(action, constants) + stocked / COUNT_HORIZON_S;
    rows.push({ rate, each: effectiveSeconds(candidate.seconds, candidate.staminaCost, gain), supply });
  }
  let left = 1;
  let value = 0;
  rows.sort((first, second) => second.rate - first.rate);
  for (const row of rows) {
    const part = Math.min(left, row.supply * row.each); // `part`, never `share`: the name bills ns.share
    value += part * row.rate;
    left -= part;
    if (left <= 0) {
      break;
    }
  }
  return { kind: "rank", value };
}

/**
 * Which skill to buy next: rebuild the mults with one more level and re-measure the objective (its kind held once, so
 * the buy that lifts a black op over its bar doesn't switch it mid-compare). Then the surplus fill; a skill that adds
 * only contract money is left out of it when one level's money (given.contractMoneyPerS, at no Midas level,
 * x its % / 100) is under MONEY_SHARE of given.incomePerS.
 * -> buys in order {name, count, cost, gain, why}, consecutive levels folded.
 */
export function planSkills(given = {}) {
  const table = given.table;
  if (!table || !table.skills.length) {
    return [];
  }
  // A range that waits on the estimate says nothing of the true chance, so the formula's chance is used unscaled.
  const bound = needsBetterEstimate({ open: true, chance: given.blackOpChance, high: given.blackOpHigh });
  let read = 0;
  if (!bound) {
    read = Number(given.blackOpChance);
  }
  let formula = 0;
  if (read > 0) {
    formula = skillObjective(given, "blackop").chance;
  }
  let state = given;
  if (formula > 0) {
    state = { ...given, chanceFix: read / formula };
  }
  let costMult = 1;
  if (Number(state.skillCostMult) > 0) {
    costMult = Number(state.skillCostMult);
  }
  let heldLevels = state.levels;
  if (!heldLevels) {
    heldLevels = {};
  }
  const levels = { ...heldLevels };
  let points = Math.max(0, Math.floor(numberOr(state.points, 0)));
  const buys = [];
  const affordable = anySkillAffordable(
    table.skills,
    levels,
    points,
    costMult,
  ); // none: nothing to measure
  let current = null;
  if (affordable) {
    current = skillObjective({ ...state, levels });
  }
  let mode = "";
  if (current) {
    mode = current.kind;
  }
  for (let round = 0; affordable && round < MAX_SKILL_BUYS && points > 0; round++) {
    let pick = null;
    for (const skill of table.skills) {
      const level = Math.max(0, Math.floor(numberOr(levels[skill.name], 0)));
      if (level + 1 > skillCap(skill)) {
        continue;
      }
      const cost = skillCost(
        skill,
        level,
        1,
        costMult,
      );
      if (cost > points) {
        continue;
      }
      const next = skillObjective({ ...state, levels: { ...levels, [skill.name]: level + 1 } }, mode);
      const gain = next.value - current.value;
      if (!(gain > 0)) {
        continue;
      }
      if (!pick || gain / cost > pick.gain / pick.cost) {
        pick = {
          name: skill.name,
          cost,
          gain,
          next,
        };
      }
    }
    if (!pick) {
      break;
    }
    let lift = 100;
    if (current.value > 0) {
      lift = (pick.gain / current.value) * 100;
    }
    points -= pick.cost;
    levels[pick.name] = numberOr(levels[pick.name], 0) + 1;
    current = pick.next;
    let what = "rank for each second";
    if (current.kind === "blackop") {
      what = "the next black operation's chance";
    }
    buys.push({
      name: pick.name,
      count: 1,
      cost: pick.cost,
      gain: pick.gain,
      why: `${pick.name} lifts ${what} by ${lift.toFixed(1)}% for ${pick.cost} point(s)`,
    });
  }

  const folded = [];
  const income = numberOr(state.incomePerS, 0);
  const money = numberOr(state.contractMoneyPerS, 0);
  // A skill that adds only contract money, and too little of it to matter.
  function addsTooLittleMoney(skill) {
    let skillMults = skill.mults;
    if (!skillMults) {
      skillMults = {};
    }
    const entries = Object.entries(skillMults);
    if (!(entries.length > 0)) {
      return false;
    }
    if (!entries.every(([name]) => name === CONTRACT_MONEY)) {
      return false;
    }
    return (money * Number(skill.mults[CONTRACT_MONEY])) / 100 < MONEY_SHARE * income;
  }
  let toFold = buys;
  if (buys.length < MAX_SKILL_BUYS) {
    const surplus = surplusSkills(
      table.skills,
      levels,
      points,
      costMult,
      addsTooLittleMoney,
    );
    toFold = [...buys, ...surplus];
  }
  for (const buy of toFold) {
    const last = folded[folded.length - 1];
    if (last && last.name === buy.name) {
      last.count += buy.count;
      last.cost += buy.cost;
      continue;
    }
    folded.push({ ...buy });
  }
  return folded;
}

/** A city's score: the estimated population^0.7 over the chaos penalty. */
function cityScore(city) {
  let chaosPenalty = 1;
  if (city.chaos > 50) {
    chaosPenalty = Math.sqrt(1 + city.chaos - 50);
  }
  return Math.pow(Math.max(0, numberOr(city.pop, 0)) / 1e9, 0.7) / chaosPenalty;
}

/**
 * Which city to work in: the estimated population^0.7 over the chaos penalty. A move must win by CITY_MARGIN.
 * The true population is not read. -> {city, move, score}.
 */
export function chooseCity(cities = [], current = "") {
  let here = cities.find((city) => city.name === current);
  if (!here) {
    here = null;
  }
  let best = here;
  for (const city of cities) {
    if (!best || cityScore(city) > cityScore(best)) {
      best = city;
    }
  }
  if (!best) {
    return { city: current, move: false, score: 0 };
  }
  let move = false;
  if (best !== here) {
    if (!here) {
      move = true;
    }
    else {
      move = cityScore(best) > (1 + CITY_MARGIN) * cityScore(here);
    }
  }
  let city = current;
  if (move) {
    city = best.name;
  }
  return { city, move, score: cityScore(best) };
}
