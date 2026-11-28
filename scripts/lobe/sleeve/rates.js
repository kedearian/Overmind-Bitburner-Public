// lobe/sleeve/rates.js: a sleeve's shock and faction rep rates (the sleeve lobe's own formulas). Transcribed from
// Sleeve.ts, SleeveRecoveryWork.ts and reputation.ts and held to the game by tools/test-oracle-sleeves.mjs. Pure, 0 GB.
// Gotcha: shock scales faction rep (SleeveFactionWork.ts getReputationRate); sync never does.

import { intelligenceBonus } from "/core/formulas.js";
import { SKILLS, WORK_TYPES } from "/core/names.js";
import { numberOrIfFalsy } from "/core/helpers.js";

const CPS = 5; // game cycles a second
const MAX_SKILL = 975;

function clamp(value, low, high) {
  return Math.min(high, Math.max(low, value));
}

// ---- shock (Sleeve.ts:263-275, SleeveRecoveryWork.ts:12-17) ----

export function shockBonus(shock) {
  return clamp((100 - numberOrIfFalsy(shock, 0)) / 100, 0, 1);
}

export function shockRates(intelligenceLevel) {
  return {
    passive: 0.0001 * CPS * intelligenceBonus(intelligenceLevel, 0.75),
    recovery: 0.0002 * CPS * intelligenceBonus(intelligenceLevel, 0.75),
  };
}

// ---- faction rep (reputation.ts) --------------------------------------------

export function skillLevels(person) {
  let skillTable = {};
  if (person && person.skills) {
    skillTable = person.skills;
  }
  const out = {};
  for (const name of SKILLS) {
    out[name] = Math.max(1, numberOrIfFalsy(skillTable[name], 1));
  }
  out["intelligence"] = Math.max(0, numberOrIfFalsy(skillTable["intelligence"], 0));
  return out;
}

export function personMultiplier(person, name) {
  let mults = {};
  if (person && person.mults) {
    mults = person.mults;
  }
  const value = Number(mults[name]);
  if (value > 0) {
    return value;
  }
  return 1;
}

/** Faction rep per second of one work type (FactionWorkRepGain and favor inside). SF15.3 adds the
 * sleeve's own charisma (reputation.ts getDarknetCharismaBonus), as priors.factionRepPerCycle does. */
export function factionRepPerSecond(body, type, favor = 0, nodeRep = 1, sf15 = 0) {
  const bodySkills = skillLevels(body);
  const intelligence = bodySkills["intelligence"];
  let charisma = 0;
  if (sf15 >= 3) {
    charisma = bodySkills["charisma"];
  }
  let perCycle;
  if (type === "hacking") {
    perCycle = (bodySkills["hacking"] + intelligence / 3 + charisma * 0.1) / MAX_SKILL;
  } else if (type === "field") {
    perCycle = (0.9 * (bodySkills["strength"] + bodySkills["defense"] + bodySkills["dexterity"] + bodySkills["agility"]
      + bodySkills["charisma"] + bodySkills["hacking"] + intelligence + charisma * 0.3)) / MAX_SKILL / 5.5;
  } else if (type === "security") {
    perCycle = (0.9 * (bodySkills["strength"] + bodySkills["defense"] + bodySkills["dexterity"] + bodySkills["agility"]
      + bodySkills["hacking"] + intelligence + charisma * 0.3)) / MAX_SKILL / 4.5;
  } else {
    return 0;
  }
  const repMult = personMultiplier(body, "faction_rep");
  const intelligenceMult = intelligenceBonus(intelligence, 1);
  const favorValue = numberOrIfFalsy(favor, 0);
  const nodeRepValue = numberOrIfFalsy(nodeRep, 1);
  return perCycle * repMult * intelligenceMult * (1 + favorValue / 100) * nodeRepValue * CPS * shockBonus(body.shock);
}

/** Best offered, unrefused work type at a faction: {type, perS}. */
export function bestWorkType(body, favor, nodeRep, types = WORK_TYPES, refused = [], sf15 = 0) {
  let best = { type: "", perS: 0 };
  for (const workType of types) {
    if (refused.includes(workType)) {
      continue;
    }
    const option = {
      type: workType,
      perS: factionRepPerSecond(
        body,
        workType,
        favor,
        nodeRep,
        sf15,
      ),
    };
    if (option.perS > best.perS) {
      best = option;
    }
  }
  return best;
}

const TASK_KEY = {
  faction: "onFaction",
  crime: "onCrime",
  gym: "onTraining",
  class: "onTraining",
  blade: "onBlade",
  recovery: "onRecovery",
};
/** The bodies' work this pass, for the brain's tick line: rep {perS, at: {faction: perS}}, the faction rep a second of
 * the bodies on faction work (favor: faction -> favor, 0 when not given), and tasks, the count of bodies per task kind:
 * onFaction, onCrime, onTraining (gym or class), onBlade (Bladeburner or infiltration), onRecovery (shock recovery),
 * onIdle (idle or anything else). */
export function workSummary(bodies, favor = {}, nodeRep = 1, sf15 = 0) {
  const at = {};
  const tasks = {
    onFaction: 0,
    onCrime: 0,
    onTraining: 0,
    onBlade: 0,
    onRecovery: 0,
    onIdle: 0,
  };
  for (const body of bodies) {
    let task = {};
    if (body && body.task) {
      task = body.task;
    }
    let taskKey = "onIdle";
    if (TASK_KEY[task.kind]) {
      taskKey = TASK_KEY[task.kind];
    }
    tasks[taskKey] += 1;
    if (task.kind === "faction") {
      let repSoFar = 0;
      if (at[task.target]) {
        repSoFar = at[task.target];
      }
      at[task.target] = repSoFar + factionRepPerSecond(
        body,
        task.type,
        favor[task.target],
        nodeRep,
        sf15,
      );
    }
  }
  let totalPerS = 0;
  for (const perS of Object.values(at)) {
    totalPerS = totalPerS + perS;
  }
  return { rep: { perS: totalPerS, at: at }, tasks: tasks };
}
