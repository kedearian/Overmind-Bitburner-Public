// core/formulas.js: the one copy of shared game maths (v3.0.1 source, file:line cited).
// Pure: no ns, no ports, no files, no clock. Node mults and SF levels come in as arguments.
// Names here avoid ns leaf names (the game's donationForRep is moneyForRep here).
// No aug or NeuroFlux prices here. Imports nothing.

/** The value as a number, or 0 when that number is 0 or NaN. */
function numberOrZero(value) {
  const asNumber = Number(value);
  if (asNumber) {
    return asNumber;
  }
  return 0;
}

/** The value as a number, or 1 when that number is 0 or NaN. */
function numberOrOne(value) {
  const asNumber = Number(value);
  if (asNumber) {
    return asNumber;
  }
  return 1;
}

// ---- skills: PersonObjects/formulas/skill.ts ------------------------------------------

/** calculateSkill (skill.ts:7). Mult 0 (BN12, high SF12) pins the level at 1. */
export function skillFromExp(exp, mult = 1) {
  const multiplier = Number(mult);
  if (!(multiplier > 0)) {
    return 1;
  }
  const safeExp = Math.max(0, numberOrZero(exp));
  const level = Math.floor(multiplier * (32 * Math.log(safeExp + 534.6) - 200));
  if (!Number.isFinite(level)) {
    return 1;
  }
  return Math.max(1, level);
}

/**
 * calculateExp (skill.ts:17): exp for a level. Whole levels get the game's float nudge so
 * skillFromExp(expForSkill(n)) === n; result clamps at 0 (level 1 sits below 534.6). An infinite mult needs no exp; the nudge
 * stops at the top of the float range, so the loop always ends.
 */
export function expForSkill(skill, mult = 1) {
  const multiplier = Number(mult);
  const level = Number(skill);
  if (!(multiplier > 0)) {
    return Infinity;
  }
  if (multiplier === Infinity) {
    return 0;
  }
  let exp = Math.exp((level / multiplier + 200) / 32) - 534.6;
  if (level === Math.floor(level) && Number.isFinite(level) && Number.isFinite(exp)) {
    let nudge = Math.abs(exp * Number.EPSILON);
    let nextExp = exp;
    while (skillFromExp(nextExp, multiplier) < level && nextExp < Infinity) {
      nextExp = exp + nudge;
      nudge *= 2;
    }
    exp = nextExp;
  }
  return Math.max(0, exp);
}

/** The level over its multiplier, unfloored (skill.ts:13). */
function levelOverMult(exp) {
  return 32 * Math.log(exp + 534.6) - 200;
}

/**
 * The gain in a stat's level multiplier that pays for a reset to zero exp (an install): at `mult` x the gain, `skill` from
 * zero takes the exp still owed now, at `mult` from `exp`. A larger gain is at `skill` sooner at any one exp rate, a smaller
 * one later. It rises fast with the exp held: the level is the exp's log (skill.ts:13), so the exp a level needs falls as
 * e^(skill / 32 mult). null: no exp held (a reset costs nothing, so nothing is priced), at the level, or a figure unread.
 */
export function breakEvenResetGain(skill, mult, exp) {
  const expNeeded = Math.exp((skill / mult + 200) / 32) - 534.6;
  const expLeft = expNeeded - exp;
  if (exp > 0 && expLeft > 0 && expLeft < Infinity) {
    return levelOverMult(expNeeded) / levelOverMult(expLeft);
  }
  return null;
}

/**
 * Threads one farm process needs to reach the floor: a bleed takes 1.5 x 850 x 105 / (C + 150) / (1 + 0.2 (t - 1))
 * x timeFactor ms (effects.ts:74-89, authTimeFactor), so t = 1 + 5 (133875 x timeFactor / (C + 150) / floorMs - 1).
 * At timeFactor 1: 156 at charisma 0, 17 at 1,000, 4 at 3,000. The lobe shapes its farm on it (lobe/dnet/farm.js farmShape).
 */
export function farmThreadsAtFloor(charisma, floorMs, timeFactor = 1) {
  const safeCharisma = Math.max(0, numberOrZero(charisma));
  const safeFloorMs = Math.max(1, numberOrOne(floorMs));
  const safeFactor = Math.max(0, numberOrOne(timeFactor));
  const threads = Math.ceil(1 + 5 * ((133875 * safeFactor) / (safeCharisma + 150) / safeFloorMs - 1));
  return Math.max(1, threads);
}

/**
 * The factor every dark net authentication time carries (effects.ts:79-91): x0.8 with The B00ts of Perseus
 * (installed or queued: hasAugmentation counts the queue), x0.8 with SF15 at level 2 or more, and divided by the
 * intelligence bonus at weight 0.25, which makes the call shorter.
 */
export function authTimeFactor(hasBoots, sourceFile15Level, intelligence) {
  let factor = 1 / intelligenceBonus(intelligence, 0.25);
  if (hasBoots) {
    factor = factor * 0.8;
  }
  if (numberOrZero(sourceFile15Level) >= 2) {
    factor = factor * 0.8;
  }
  return factor;
}

/** calculateIntelligenceBonus (formulas/intelligence.ts:1). Zero int gives exactly 1. */
export function intelligenceBonus(intelligence, weight = 1) {
  const level = Math.max(0, numberOrZero(intelligence));
  return 1 + (weight * Math.pow(level, 0.8)) / 600;
}

// ---- favor and donations: Faction/formulas/favor.ts, donation.ts ----------------------

export const FAVOR_TO_DONATE = 150; // Constants.ts:31 BaseFavorToDonate
export const DONATE_DIVISOR = 1e6; // Constants.ts:33 DonateMoneyToRepDivisor

/** favorNeededToDonate (donation.ts:16): floor(150 * FavorToDonateToFaction). BN8 -> 0. */
export function favorNeededToDonate(nodeMults) {
  let favorMult = 1;
  if (nodeMults && Number.isFinite(nodeMults["FavorToDonateToFaction"])) {
    favorMult = nodeMults["FavorToDonateToFaction"];
  }
  return Math.floor(FAVOR_TO_DONATE * favorMult);
}

const LOG_102 = 0.019802627296179712; // favor.ts log1point02
/** favorToRep (favor.ts): the total rep that favor `f` stands for. */
export function favorToRep(favor) {
  return 25000 * Math.expm1(LOG_102 * favor);
}
/** repToFavor (favor.ts): the favor that total rep `r` stands for. */
export function repToFavor(rep) {
  return Math.max(0, Math.log1p(rep / 25000) / LOG_102);
}

/** donationForRep (donation.ts:12): money for `rep`. Node FactionWorkRepGain divides too. */
export function moneyForRep(rep, repMult = 1, nodeRepGain = 1) {
  return (numberOrZero(rep) * DONATE_DIVISOR) / Math.max(1e-4, repMult) / Math.max(1e-4, nodeRepGain);
}

// ---- BitNode multipliers: BitNode/BitNode.tsx -----------------------------------------

/**
 * One node's multipliers from the data/os-bitnodes.txt table ({defaults, nodes}), parsed
 * by the caller. BN12 rows hold tokens worked out at `level` (BitNode.tsx:924-994):
 * inc = 1.02^level, dec = 1/inc, Daedalus = floor(min(30 + inc, 40)).
 */
export function bitNodeMults(table, node, level = 1) {
  let defaults = {};
  if (table && table["defaults"]) {
    defaults = table["defaults"];
  }
  let nodeRows = {};
  if (table && table["nodes"]) {
    nodeRows = table["nodes"];
  }
  let overrides = {};
  if (nodeRows[String(node)]) {
    overrides = nodeRows[String(node)];
  }
  const out = { ...defaults };
  const inc = Math.pow(1.02, Math.max(1, numberOrOne(level)));
  const dec = 1 / inc;
  for (const [name, value] of Object.entries(overrides)) {
    if (typeof value === "number") {
      out[name] = value;
    }
    else if (value === "inc") {
      out[name] = inc;
    }
    else if (value === "dec") {
      out[name] = dec;
    }
    else if (value === "dec*dec") {
      out[name] = dec * dec;
    }
    else if (value === "daedalus12") {
      let daedalusBase = defaults["DaedalusAugsRequirement"];
      if (!daedalusBase) {
        daedalusBase = 30;
      }
      out[name] = Math.floor(Math.min(daedalusBase + inc, 40));
    }
  }
  return out;
}

// ---- Source-Files: SourceFile/applySourceFile.ts --------------------------------------

/**
 * SF levels as {n: level} from any form the scripts hold: ["1.2", "4.1"], a Map from
 * getResetInfo, or an object. Level 0 means not owned and is dropped.
 */
export function sourceFileLevels(source) {
  const out = {};
  if (!source) {
    return out;
  }
  function addLevel(sfNumber, sfLevel) {
    if (Number(sfNumber) > 0 && Number(sfLevel) > 0) {
      out[Number(sfNumber)] = Number(sfLevel);
    }
  }
  if (source instanceof Map) {
    for (const [sfNumber, sfLevel] of source) {
      addLevel(sfNumber, sfLevel);
    }
  } else if (Array.isArray(source)) {
    for (const entry of source) {
      const parts = String(entry).split(".");
      addLevel(parts[0], parts[1]);
    }
  } else {
    for (const [sfNumber, sfLevel] of Object.entries(source)) {
      addLevel(sfNumber, sfLevel);
    }
  }
  return out;
}

// ---- home upgrades: PersonObjects/Player/PlayerObjectServerMethods.ts -----------------

export const HOME_RAM_MAX = 1073741824; // Server/data/Constants.ts:6, 2^30 GB
export const HOME_GB_PRICE = 32000; // Server/data/Constants.ts:3 BaseCostFor1GBOfRamHome

/**
 * getUpgradeHomeRamCost (:30): next doubling from `gb` held = gb * 32000 * 1.58^log2(gb)
 * * HomeComputerRamCost. Infinity at the cap. Missing or non-positive node mult reads 1.
 */
export function homeRamPrice(gb, nodeMults) {
  const held = Math.max(1, numberOrOne(gb));
  if (held >= HOME_RAM_MAX) {
    return Infinity;
  }
  let rawMult = 1;
  if (nodeMults) {
    rawMult = Number(nodeMults["HomeComputerRamCost"]);
  }
  let costMult = 1;
  if (rawMult > 0) {
    costMult = rawMult;
  }
  return held * HOME_GB_PRICE * Math.pow(1.58, Math.log2(held)) * costMult;
}

/** GAME: PlayerObjectServerMethods getUpgradeHomeCoresCost: $1b x 7.5^cores, no BitNode mult; 8 cores at most (CoresButton). */
export function homeCorePrice(cores) {
  if (cores >= 8) {
    return Infinity;
  }
  return 1e9 * Math.pow(7.5, cores);
}

// ---- grafting: PersonObjects/Grafting/GraftableAugmentation.ts ------------------------

// GAME Constants.ts:104 EntropyEffect: each graft finished before the Congruity Implant adds a stack (GraftingWork.tsx:61-64);
// every player mult x0.98^stacks (EntropyAccumulation.ts:6-47, hacknet costs /), re-applied at each install (Prestige.ts:131),
// cleared only by the implant (AugmentationHelpers.ts:46-48) or the node's end (PlayerObjectGeneralMethods.ts:144)
export const ENTROPY_MULTIPLIER = 0.98;

/** GAME GraftableAugmentation.ts time: (1 h x log2(the sum of the aug's non-1 mults, at least 1) + 30 min) / 2, focused (the
 * brain grafts focused, jobs.js; a screen job leaves the focus for its run, lobe/screen/host.js, and gives it back after), the
 * intelligence bonus left out: the time is an upper bound. Seconds. row: an os-augs.txt row ({x}). */
export function graftTimeSeconds(row) {
  let multTable = row.x;
  if (!multTable) {
    multTable = {};
  }
  const mults = Object.values(multTable);
  let multSum = 0;
  for (const mult of mults) {
    if (mult !== 1) {
      multSum = multSum + mult;
    }
  }
  return (3600 * Math.log2(Math.max(1, multSum)) + 1800) / 2;
}

export const GRAFT_WAIT_SECONDS = 900; // an install waits for a running graft with 15 minutes or less left
/** Seconds left on the running graft (w.augs.graft {aug, cycles, at}, the read's): graftTimeSeconds less 0.2 s a cycle worked (GAME
 * GraftingWork.tsx: each 200 ms cycle adds 200 ms x focus of the time) less the time since the read; Infinity with none.
 * The Congruity Implant has no table row and no mults: 30 min / 2. */
export function graftSecondsLeft(world, table) {
  let graft = undefined;
  if (world.augs) {
    graft = world.augs.graft;
  }
  if (!graft) {
    return Infinity;
  }
  let worldNow = undefined;
  if (world.time) {
    worldNow = world.time.now;
  }
  let nowMs = Number(worldNow);
  if (!nowMs) {
    nowMs = graft.at;
  }
  const sinceMs = nowMs - graft.at;
  let augTable = {};
  if (table) {
    augTable = table;
  }
  let row = {};
  if (augTable[graft.aug]) {
    row = augTable[graft.aug];
  }
  return graftTimeSeconds(row) - graft.cycles * 0.2 - sinceMs / 1000;
}
