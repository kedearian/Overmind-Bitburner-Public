// plan/blade/data.js: Bladeburner names, the table loader and the base stat maths.
// Every ns.bladeburner call bills about 4 GB; the lobe and the brain answer action, city and skill questions here
// at no cost. Formulas: Bladeburner/*.ts at v3.0.1, line for line. The tables come from data/os-blade.txt, which the
// brain ships in the blade order (a thrall cannot read home). Pure, 0 GB.
// Gotchas: KIND_* are our names, not the game's enum strings. Never name a local `share`.

export function clamp(value, low, high) {
  const number = Number(value);
  if (!Number.isFinite(number)) {
    return low;
  }
  return Math.min(high, Math.max(low, number));
}

/** Number(value), or the fallback when that number is 0 or NaN. */
export function numberOr(value, fallback) {
  const number = Number(value);
  if (number) {
    return number;
  }
  return fallback;
}

/** The constants given, or FALLBACK_CONSTANTS when none are given. */
export function constantsOrFallback(constants) {
  if (constants) {
    return constants;
  }
  return FALLBACK_CONSTANTS;
}

/**
 * The population estimate a projection runs on. A real 0 is a city we emptied and stays 0; null (the lobe's bare report
 * before its first city read; Number(null) is 0) or a non-number is the mean roll, City.ts:19 rolls 1-1.5x.
 */
export function populationEstimate(estimate, constants) {
  if (estimate !== null && Number.isFinite(Number(estimate))) {
    return Math.max(0, Number(estimate));
  }
  return 1.25 * constants.PopulationThreshold;
}

// The four kinds of action as this library names them. startAction wants
// ns.enums.BladeburnerActionType members (no fuzzy matching): the lobe maps.
export const KIND_CONTRACT = "contract";
export const KIND_OPERATION = "operation";
export const KIND_BLACKOP = "blackop";
export const KIND_GENERAL = "general";

/**
 * The six general actions by key, with the enum key each resolves to through the data file
 * (ns.enums has no BladeburnerGeneralActionName). Times: data/GeneralActions.ts; Recruitment
 * depends on charisma (recruitmentSeconds).
 */
export const GENERAL_ACTIONS = Object.freeze({
  training: { enumKey: "Training", seconds: 30 },
  fieldAnalysis: { enumKey: "FieldAnalysis", seconds: 30 },
  recruitment: { enumKey: "Recruitment", seconds: 0 },
  diplomacy: { enumKey: "Diplomacy", seconds: 60 },
  hyperbolicRegen: { enumKey: "HyperbolicRegen", seconds: 60 },
  inciteViolence: { enumKey: "InciteViolence", seconds: 60 },
});

/** Skill mult names, BladeburnerMultName in Bladeburner/Enums.ts (the data file uses the same). */
export const MULTIPLIER_NAMES = Object.freeze({
  successAll: "Total Success Chance",
  successStealth: "Stealth Success Chance",
  successKill: "Retirement Success Chance",
  successContract: "Contract Success Chance",
  successOperation: "Operation Success Chance",
  actionTime: "Action Time",
  effStr: "Effective Strength",
  effDef: "Effective Defense",
  effDex: "Effective Dexterity",
  effAgi: "Effective Agility",
  effCha: "Effective Charisma",
  stamina: "Stamina",
});

/** The seven stats an action weighs, in the game's own key names. */
export const STATS = Object.freeze(["hacking", "strength", "defense", "dexterity", "agility", "charisma", "intelligence"]);

/** Rank that opens the Bladeburners faction (BladeburnerConstants). */
export const RANK_FOR_FACTION = 25;

/** Black operations the win asks for. The table is the authority; this is a check. */
export const BLACK_OPS_TOTAL = 21;

/** Constants used only where the data file lacks a name. */
export const FALLBACK_CONSTANTS = Object.freeze({
  StaminaGainPerSecond: 0.0085,
  BaseStaminaLoss: 0.285,
  MaxStaminaToGainFactor: 70000,
  DifficultyToTimeFactor: 10,
  DiffMultExponentialFactor: 0.28,
  DiffMultLinearFactor: 650,
  EffAgiLinearFactor: 10e3,
  EffDexLinearFactor: 10e3,
  EffAgiExponentialFactor: 0.04,
  EffDexExponentialFactor: 0.035,
  PopulationThreshold: 1e9,
  PopulationExponent: 0.7,
  ChaosThreshold: 50,
  ActionCountGrowthPeriod: 480,
  RankToFactionRepFactor: 2,
});

/** Each entry of a name -> action map as an action with its name and kind. */
function markActions(source, kind) {
  let entries = source;
  if (!entries) {
    entries = {};
  }
  const actions = [];
  for (const [name, entry] of Object.entries(entries)) {
    actions.push({ ...entry, name, kind });
  }
  return actions;
}

/** Sorts black operations by their number, a missing number first. */
function blackOpOrder(first, second) {
  return numberOr(first.n, 0) - numberOr(second.n, 0);
}

/**
 * Read data/os-blade.txt into the shape every function expects. Each action keeps its kind,
 * so one list mixes contracts and operations for scoring. `ok` false = the table is short.
 */
export function loadBladeTable(raw) {
  let data = {};
  if (raw && typeof raw === "object") {
    data = raw;
  }
  let fileConstants = data.constants;
  if (!fileConstants) {
    fileConstants = {};
  }
  const constants = { ...FALLBACK_CONSTANTS, ...fileConstants };
  const contracts = markActions(data.contracts, KIND_CONTRACT);
  const operations = markActions(data.operations, KIND_OPERATION);
  let blackOpList = [];
  if (Array.isArray(data.blackOps)) {
    blackOpList = data.blackOps;
  }
  const blackOps = blackOpList.map((entry) => ({ ...entry, kind: KIND_BLACKOP }));
  blackOps.sort(blackOpOrder);
  let skillEntries = data.skills;
  if (!skillEntries) {
    skillEntries = {};
  }
  const skills = [];
  for (const [name, entry] of Object.entries(skillEntries)) {
    skills.push({ ...entry, name });
  }
  // GENERAL_ACTIONS key -> the name the game takes, by way of the enum key each names
  const general = {};
  for (const [key, entry] of Object.entries(GENERAL_ACTIONS)) {
    let name;
    if (data.general) {
      name = data.general[entry.enumKey];
    }
    if (name) {
      general[key] = name;
    }
  }
  const complete =
    contracts.length > 0 &&
    operations.length > 0 &&
    blackOps.length === BLACK_OPS_TOTAL &&
    skills.length > 0 &&
    Object.keys(general).length === Object.keys(GENERAL_ACTIONS).length;
  return {
    ok: complete,
    constants,
    general,
    contracts,
    operations,
    levelable: [...contracts, ...operations],
    blackOps,
    skills,
  };
}

/**
 * The multiplier each named effect has at these skill levels. updateSkillMultipliers
 * multiplies, so two skills on one name compound; Overclock's -1 on Action Time is 0.99/level.
 */
const MULT_ENTRIES = new WeakMap(); // skill -> Object.entries(skill.mults) (a cache)
export function skillMultipliers(table, levels = {}) {
  const result = {};
  for (const skill of table.skills) {
    const level = Math.max(0, Math.floor(numberOr(levels[skill.name], 0)));
    if (!level) {
      continue;
    }
    let entries = MULT_ENTRIES.get(skill);
    if (!entries) {
      let skillMults = skill.mults;
      if (!skillMults) {
        skillMults = {};
      }
      entries = Object.entries(skillMults);
      MULT_ENTRIES.set(skill, entries);
    }
    for (const [name, base] of entries) {
      const mult = 1 + (Number(base) * level) / 100;
      let previous = result[name];
      if (previous === undefined || previous === null) {
        previous = 1;
      }
      result[name] = Math.max(0, previous * mult);
    }
  }
  return result;
}

/** getSkillMult: a name with no skill behind it is 1. */
export function multiplierByName(mults, name) {
  // a falsy mults is read as itself: Number(null) is 0, Number(undefined) is NaN
  let picked = mults;
  if (mults) {
    picked = mults[name];
  }
  const value = Number(picked);
  if (Number.isFinite(value)) {
    return value;
  }
  return 1;
}

/** getEffectiveSkillLevel. Only the five stats a skill touches are raised. */
export function effectiveStat(person, stat, mults) {
  let raw = 0;
  if (person && person.skills) {
    raw = Math.max(0, numberOr(person.skills[stat], 0));
  }
  switch (stat) {
    case "strength":
      return raw * multiplierByName(mults, MULTIPLIER_NAMES.effStr);
    case "defense":
      return raw * multiplierByName(mults, MULTIPLIER_NAMES.effDef);
    case "dexterity":
      return raw * multiplierByName(mults, MULTIPLIER_NAMES.effDex);
    case "agility":
      return raw * multiplierByName(mults, MULTIPLIER_NAMES.effAgi);
    case "charisma":
      return raw * multiplierByName(mults, MULTIPLIER_NAMES.effCha);
    default:
      return raw;
  }
}

/** LevelableActionClass.getDifficulty. A black operation has no level, so it is flat. */
export function difficultyOf(action, level = 1) {
  const base = numberOr(action.baseDifficulty, 100);
  const factor = Number(action.difficultyFac);
  if (!(factor > 0) || action.kind === KIND_BLACKOP) {
    return base;
  }
  return base * Math.pow(factor, Math.max(1, level) - 1);
}

/** The factor that scales stamina loss, damage and experience with difficulty. */
export function difficultyMultiplier(difficulty, constants) {
  const gameConstants = constantsOrFallback(constants);
  return Math.pow(difficulty, gameConstants.DiffMultExponentialFactor) + difficulty / gameConstants.DiffMultLinearFactor;
}

/** getPopulationSuccessFactor. A black operation ignores the population. */
export function populationFactor(action, popEst, constants) {
  if (action.kind === KIND_BLACKOP) {
    return 1;
  }
  const gameConstants = constantsOrFallback(constants);
  const population = Math.max(0, numberOr(popEst, 0));
  return Math.pow(population / gameConstants.PopulationThreshold, gameConstants.PopulationExponent);
}

/** getChaosSuccessFactor. Chaos raises the difficulty, and only past the threshold. */
export function chaosFactor(action, chaos, constants) {
  if (action.kind === KIND_BLACKOP) {
    return 1;
  }
  const gameConstants = constantsOrFallback(constants);
  const value = Math.max(0, numberOr(chaos, 0));
  if (value <= gameConstants.ChaosThreshold) {
    return 1;
  }
  return Math.sqrt(1 + (value - gameConstants.ChaosThreshold));
}
