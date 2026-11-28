// lobe/dnet/farm.js: the charisma farm's shape, pure, 0 GB. Only lobe/dnet.js imports it.

import { farmThreadsAtFloor } from "/core/formulas.js";
import { dnetFarmExpPerCall } from "/plan/dnet/data.js";
import { valueOrIfFalsy } from "/core/helpers.js";

/** Charisma exp per bleed and its call ms on `threads` (effects.ts:74-89; timeFactor: core/formulas.js authTimeFactor). */
export function bleedPerCall(charisma, threads, timeFactor = 1) {
  const level = Math.max(0, valueOrIfFalsy(charisma, 0));
  const threadCount = Math.max(1, Math.floor(valueOrIfFalsy(threads, 1)));
  const callMs = ((1.5 * 850 * 105) / (level + 150) / (1 + 0.2 * (threadCount - 1))) * timeFactor;
  return { exp: dnetFarmExpPerCall(level), callMsEach: callMs };
}

/** Exp a second for `procs` processes that each earn `bleed.exp` per call, a call taking at least the floor. */
function expPerSecond(procs, bleed, floorMs) {
  return (procs * bleed.exp * 1000) / Math.max(Math.max(0, floorMs), bleed.callMsEach);
}

/**
 * The farm's shape for `gb`: many bleed processes (flat pay per call), each with threads only up to the
 * floor (farmThreadsAtFloor: more threads no longer shorten the call). gb = the RAM it uses. Null when no thread fits.
 */
export function farmShape(gb, ramGb, charisma, config, timeFactor = 1) {
  let totalThreads = 0;
  if (ramGb > 0) {
    totalThreads = Math.floor(Math.max(0, gb) / ramGb);
  }
  if (totalThreads < Math.max(1, config.farmMinThreads)) {
    return null;
  }
  const procs = Math.min(Math.max(1, config.farmMaxProcs), totalThreads);
  const per = Math.min(Math.floor(totalThreads / procs), farmThreadsAtFloor(charisma, config.farmFloorMs, timeFactor));
  const bleed = bleedPerCall(charisma, per, timeFactor);
  return {
    procs,
    per,
    modelExpPerSecond: expPerSecond(procs, bleed, config.farmFloorMs),
    ramGigabytes: procs * per * ramGb,
  };
}

/**
 * True when the farm should swap `cur` ({procs, per}) for `next`: cur no longer fits the grant, next pays
 * farmRegrow times cur's rate at this charisma, or next frees that share of cur's RAM.
 */
export function shouldRegrowFarm(current, next, gb, ramGb, charisma, config, timeFactor = 1) {
  if (!current || !next) {
    return true;
  }
  const currentGb = current.procs * current.per * ramGb;
  if (currentGb > gb + 1e-9) {
    return true;
  }
  const bleed = bleedPerCall(charisma, current.per, timeFactor);
  const currentPerS = expPerSecond(current.procs, bleed, config.farmFloorMs);
  const regrowFactor = Math.max(1, valueOrIfFalsy(Number(config.farmRegrow), 1));
  if (next.modelExpPerSecond >= regrowFactor * currentPerS) {
    return true;
  }
  return next.ramGigabytes * regrowFactor <= currentGb;
}
