// lobe/blade/skills.js: the skill points and the Eye's SKILLS rows.
// Calls billed by blade.js: upgradeSkill, getSkillPoints.

import { skillMultipliers, KIND_CONTRACT, numberOr } from "/plan/blade/data.js";
import { staminaBonusOf, skillCost, skillCap } from "/plan/blade/actions.js";
import { planSkills } from "/plan/blade/tactics.js";

/** One effect as text, e.g. "successChanceAll +12%". */
function effectText(multName, base, level) {
  const value = Number(base) * level;
  let sign = "";
  if (value >= 0) {
    sign = "+";
  }
  return `${multName} ${sign}${Math.round(value * 10) / 10}%`;
}

/**
 * The SKILLS tab rows: every skill's level, what those levels give (Skills.ts: base% x level on each named effect,
 * Overclock's -1% Action Time included) and the next level's cost. -> [{name, level, effect, next}].
 */
export function skillRows(table, levels, costMult = 1) {
  if (!table || !Array.isArray(table.skills)) {
    return [];
  }
  let levelTable = levels;
  if (!levelTable) {
    levelTable = {};
  }
  return table.skills.map((skill) => {
    const level = Math.max(0, Math.floor(numberOr(levelTable[skill.name], 0)));
    let mults = skill.mults;
    if (!mults) {
      mults = {};
    }
    const effects = Object.entries(mults).map(([multName, base]) => effectText(multName, base, level));
    const effect = effects.join(", ");
    let nextCost;
    if (level + 1 > skillCap(skill)) {
      nextCost = null;
    } else {
      nextCost = skillCost(
        skill,
        level,
        1,
        costMult,
      );
    }
    return {
      name: skill.name,
      level,
      effect,
      next: nextCost,
    };
  });
}

/** The best contract's money a second at no Contract Money level (Bladeburner.ts:936: base x rewardFac^(level-1), on a success). */
function contractMoneyPerS(st) {
  const base = numberOr(st.table.constants.ContractBaseMoneyGain, 0);
  let best = 0;
  for (const action of st.actions) {
    if (!(action.kind === KIND_CONTRACT && action.seconds > 0)) {
      continue;
    }
    let row = st.table.levelable.find((tableAction) => tableAction.name === action.name);
    if (!row) {
      row = {};
    }
    const rewardFac = numberOr(row.rewardFac, 1);
    best = Math.max(best, (action.chance * base * Math.pow(rewardFac, Math.max(1, action.level) - 1)) / action.seconds);
  }
  return best;
}

/** Buy what the points are worth, in planSkills' order, priced at the levels actions run at and at the node's skill cost. */
export function spendSkillPoints(ns, kit, st) {
  if (!(st.skillPoints > 0)) {
    return "";
  }
  let here = st.cities.find((cityRow) => cityRow.name === st.city);
  if (!here) {
    here = {};
  }
  let blackOpChance = null;
  if (st.blackOp && st.blackOp.open) {
    blackOpChance = st.blackOp.chance;
  }
  let blackOpHigh = null;
  if (st.blackOp) {
    blackOpHigh = st.blackOp.high;
  }
  const buys = planSkills({
    table: st.table,
    person: st.player,
    levels: st.levels,
    points: st.skillPoints,
    skillCostMult: st.skillCostMult,
    rankMult: st.rankMult,
    blackOpsDone: st.blackOpsDone,
    rank: st.rank,
    stamina: st.stamina,
    blackOpChance: blackOpChance,
    blackOpHigh: blackOpHigh,
    staminaBonus: staminaBonusOf(st.player, st.maxStamina, skillMultipliers(st.table, st.levels)),
    populationEstimate: here.pop,
    chaos: here.chaos,
    actionLevels: Object.fromEntries(st.actions.map((action) => [action.name, action.level])),
    counts: Object.fromEntries(st.actions.map((action) => [action.name, action.count])), // the rate blends actions by supply
    incomePerS: st.incomePerS,
    contractMoneyPerS: contractMoneyPerS(st),
  });
  let last = "";
  for (const buy of buys) {
    if (!ns.bladeburner.upgradeSkill(buy.name, buy.count)) {
      continue;
    }
    st.levels[buy.name] = numberOr(st.levels[buy.name], 0) + buy.count;
    kit.decide(`skill:${buy.name}`, `${buy.name} ${st.levels[buy.name]}`, { cost: buy.cost, policy: "auto" });
    last = buy.why;
  }
  st.skillPoints = ns.bladeburner.getSkillPoints();
  return last;
}
