// plan/hgw/formulas.js: the hack/grow/weaken maths every thread count starts from.
// These answer for the prey as it will be when a job lands, for 0 GB (hackAnalyze and
// growthAnalyze cost 1 GB each and answer only for the prey as it is).
// Source v3.0.1: Hacking.ts, Server/formulas/grow.ts, Server/ServerHelpers.ts,
// Server/data/Constants.ts, Netscript/NetscriptHelpers.tsx. Probe shows zero error.
// Gotchas: pure, no ns. The int bonus comes from core/formulas.js. Never name a local hack/grow/weaken/share.

import { intelligenceBonus } from "/core/formulas.js";

/** Security removed by one weaken thread on a one-core host in a node with rate 1. */
export const SERVER_WEAKEN_AMOUNT = 0.05;
/** Security added by one successful hack thread. */
export const SERVER_FORTIFY_AMOUNT = 0.002;
/** Security added by one grow thread: processSingleServerGrowth uses twice the hack amount. */
export const GROW_FORTIFY_AMOUNT = 2 * SERVER_FORTIFY_AMOUNT;
export const SERVER_BASE_GROWTH_INCR = 0.03;
export const SERVER_MAX_GROWTH_LOG = 0.00349388925425578;
/** calculatePercentMoneyHacked divides by this. */
export const HACK_BALANCE_FACTOR = 240;
/** Hack takes 1 times the base time, weaken takes 4. */
export const HACK_TIME_RATIO = 1 / 4;

/** getCoreBonus. Each core past the first adds a sixteenth. */
export function coreBonus(cores) {
  let coreCount = Number(cores);
  if (!coreCount) {
    coreCount = 1;
  }
  return 1 + (Math.max(1, coreCount) - 1) / 16;
}

/** getWeakenEffect for one thread. */
export function weakenPerThread(cores = 1, nodeWeakenRate = 1) {
  let nodeRate = 1;
  if (nodeWeakenRate) {
    nodeRate = nodeWeakenRate;
  }
  return SERVER_WEAKEN_AMOUNT * coreBonus(cores) * nodeRate;
}

/** calculatePercentMoneyHacked: the share of current money one thread takes. */
export function hackPercent(security, required, level, moneyMult = 1, nodeHackMoney = 1) {
  if (security >= 100 || level <= 0) {
    return 0;
  }
  const difficultyMult = (100 - security) / 100;
  const skillMult = (level - (required - 1)) / level;
  const percent = (difficultyMult * skillMult * moneyMult * nodeHackMoney) / HACK_BALANCE_FACTOR;
  return Math.min(1, Math.max(percent, 0));
}

/**
 * How much stronger one hack thread gets while a batch is in flight.
 *
 * `h` is fixed at dispatch but hackPercent is read again at landing, and its skill term is
 * `(level - required + 1) / level`. A level gained mid-flight makes the hack take more than
 * its grow was sized to replace, and the prey bleeds a little every batch until it's dry.
 * Near the required level the term moves fast (800 vs 500: fifty levels is 11% stronger);
 * far above it flattens. Returns the fraction to add to the grow margin, never negative.
 */
export function levelDriftMargin(required, level, levelAtLanding) {
  const now = (level - (required - 1)) / level;
  const later = (levelAtLanding - (required - 1)) / levelAtLanding;
  if (!(now > 0) || !(later > 0)) {
    return 0;
  }
  return Math.max(0, later / now - 1);
}

/** calculateHackingChance for a rooted server. */
export function hackChance(security, required, level, chanceMult = 1, intelligence = 0) {
  if (security >= 100) {
    return 0;
  }
  const difficultyMult = (100 - security) / 100;
  const skillMult = Math.max(1, 1.75 * level);
  const skillChance = (skillMult - required) / skillMult;
  const chance = skillChance * difficultyMult * chanceMult * intelligenceBonus(intelligence, 1);
  return Math.min(1, Math.max(chance, 0));
}

/**
 * calculateHackingTime (Hacking.ts:61-95) in ms: 5 (2.5 req sec + 500) / (L + 50) seconds
 * over the speed mults. Fixed at the call (NetscriptHelpers.tsx:544), read it at dispatch.
 */
export function hackTimeMs(required, security, level, speedMult = 1, nodeSpeed = 1, intelligence = 0) {
  let skill = Number(level);
  if (!skill) {
    skill = 0;
  }
  const skillFactor = (2.5 * required * security + 500) / (Math.max(0, skill) + 50);
  let playerSpeed = 1;
  if (speedMult) {
    playerSpeed = speedMult;
  }
  let nodeRate = 1;
  if (nodeSpeed) {
    nodeRate = nodeSpeed;
  }
  const divisor = playerSpeed * nodeRate * intelligenceBonus(intelligence, 1);
  return (1000 * 5 * skillFactor) / divisor;
}

/** calculateWeakenTime: 4 hack times. */
export function weakenTimeMs(required, security, level, speedMult = 1, nodeSpeed = 1, intelligence = 0) {
  return 4 * hackTimeMs(
    required,
    security,
    level,
    speedMult,
    nodeSpeed,
    intelligence,
  );
}

/**
 * calculateServerGrowthLog for one thread. Multiply by threads for the exponent.
 * -Infinity for a server that cannot grow, exactly as the game does.
 */
export function growthLog(security, serverGrowth, growMult = 1, nodeGrowthRate = 1, cores = 1) {
  if (!serverGrowth) {
    return -Infinity;
  }
  let adjusted = Math.log1p(SERVER_BASE_GROWTH_INCR / Math.max(1, security));
  if (adjusted >= SERVER_MAX_GROWTH_LOG) {
    adjusted = SERVER_MAX_GROWTH_LOG;
  }
  let nodeRate = 1;
  if (nodeGrowthRate) {
    nodeRate = nodeGrowthRate;
  }
  return adjusted * (serverGrowth / 100) * nodeRate * growMult * coreBonus(cores);
}

/** calculateGrowMoney: the money after `threads` grow threads with log rate `logRate`. */
export function growMoney(logRate, threads, startMoney, moneyMax) {
  const mult = Math.max(1, Math.exp(logRate * threads));
  let after = (Math.max(0, startMoney) + threads) * mult;
  if (!Number.isFinite(after)) {
    after = moneyMax;
  }
  return Math.min(moneyMax, after);
}

/**
 * numCycleForGrowthCorrected, Newton iteration intact. The additive dollar per thread makes
 * this more than a plain log, and the game's own rounding decides whether the last thread
 * is needed: copy the method, don't approximate it, and the grow lands exactly on max.
 */
export function growThreads(logRate, startMoney, targetMoney, moneyMax) {
  if (!Number.isFinite(logRate) || logRate <= 0) {
    return Infinity;
  }
  const start = Math.max(0, startMoney);
  const target = Math.min(targetMoney, moneyMax);
  if (target <= start) {
    return 0;
  }

  const guess = (target - start) / (1 + (target * (1 / 16) + start * (15 / 16)) * logRate);
  let cycles = guess;
  let change;
  do {
    const moneyAtCycles = start + cycles;
    const nextCycles = (cycles - moneyAtCycles * Math.log(moneyAtCycles / target)) / (1 + moneyAtCycles * logRate);
    change = nextCycles - cycles;
    cycles = nextCycles;
  } while (change < -1 || change > 1);

  const roundedUp = Math.ceil(cycles);
  if (roundedUp - cycles > 0.999999) {
    const roundedDown = roundedUp - 1;
    if (target <= (start + roundedDown) * Math.exp(logRate * roundedDown)) {
      return roundedDown;
    }
  }
  if (roundedUp >= cycles + (Math.abs(change) + 0.000001)) {
    return roundedUp;
  }
  if (target <= (start + roundedUp) * Math.exp(logRate * roundedUp)) {
    return roundedUp;
  }
  return roundedUp + 1;
}

/** Security a grow adds. Only the cycles needed count, so an overshoot fortifies less. */
export function growFortify(threads, cyclesNeeded = threads) {
  return GROW_FORTIFY_AMOUNT * Math.min(threads, Math.max(0, Math.ceil(cyclesNeeded)));
}

/** Security a successful hack adds. Capped at the threads that would empty the server. */
export function hackFortify(threads, percentPerThread) {
  let cap = threads;
  if (percentPerThread > 0) {
    cap = Math.ceil(1 / percentPerThread);
  }
  return SERVER_FORTIFY_AMOUNT * Math.min(threads, cap);
}
