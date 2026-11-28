// plan/casino/rng.js: the house's dice, read back. Pure, 0 GB: no ns, no DOM, no clock.
// The Wichmann-Hill wheel of Casino/RNG.ts as a plain state (v3.0.1); the roulette seed solver, the
// coin-flip solver, the cap test and the parking bet that lands the counter near $10.36b.
// Gotchas: the cap is strict `>` (Game.ts reachedLimit), checked before a spin, so the spin
// that crosses it pays in full. Roulette seeds at table mount (Roulette.tsx useState), a
// would-be win re-rolls 10% of the time (one or more extra steps). RNG0 is one shared
// instance seeded by Date % 1024 at load: the coin flip has 1024 states, ten flips pin it.

export const GAIN_LIMIT = 10e9; // Game.ts gainLimit
export const ROULETTE_MIN_BET = 1000; // Roulette.tsx initialBet; BetInput takes anything > 0
export const ROULETTE_MAX_BET = 1e7; // Roulette.tsx maxBet
export const COIN_MAX_BET = 10e3; // CoinFlip.tsx maxBet
export const SINGLE_PAYOUT = 36; // Single(n).payout: the counter moves 36x the wager on a win
export const LEARN_NUMBER = 7; // the pocket we bet while learning
export const LEARN_SPINS = 16; // ceiling
export const LEARN_MIN_SPINS = 5; // floor; usually where the wheel locks
export const SEED_BACK_MS = 6000; // mount can precede our clock read by this much
export const SEED_FORWARD_MS = 400;
export const MAX_SKIP_STEPS = 24; // rolls spent before the first learning spin
// 5 spins leave 2.6e-3 wrong wheels in the window, and a lock also needs exactly one wheel standing (the true one is in
// the window), so a wrong lock is rarer still; it costs one betFraction bet and a relearn, never the session
export const FALSE_SEED_LIMIT = 3e-3;

// ---- wheel state as a plain {s1, s2, s3}, cheap to clone a hundred thousand times
export function wheelFromSeed(seedMs) {
  const startValue = (seedMs / 1000) % 30000;
  return { s1: startValue, s2: startValue, s3: startValue };
}
export function wheelStep(wheel) {
  wheel.s1 = (171 * wheel.s1) % 30269;
  wheel.s2 = (172 * wheel.s2) % 30307;
  wheel.s3 = (170 * wheel.s3) % 30323;
}
/** One pocket: Math.floor(rng.random() * 37). */
export function rollFrom(wheel) {
  wheelStep(wheel);
  return Math.floor(((wheel.s1 / 30269 + wheel.s2 / 30307 + wheel.s3 / 30323) % 1) * 37);
}
export function cloneWheel(wheel) {
  return { s1: wheel.s1, s2: wheel.s2, s3: wheel.s3 };
}

/**
 * Wrong seeds that pass `spinCount` learning spins, on average. The window holds
 * (SEED_BACK_MS + SEED_FORWARD_MS + 1) x (MAX_SKIP_STEPS + 1) = 160,025 candidates; a wrong one
 * matches a spin at p = 1/37 straight plus 1/37 x 1/37 through the re-roll path.
 */
export function wheelFalseChance(spinCount) {
  const candidates = (SEED_BACK_MS + SEED_FORWARD_MS + 1) * (MAX_SKIP_STEPS + 1);
  const matchChance = (1 + 1 / 37) / 37;
  let spins = Number(spinCount);
  if (!spins) {
    spins = 0;
  }
  return candidates * Math.pow(matchChance, Math.max(0, spins));
}

/**
 * Brute-force seed and skip around `aroundTime`. A spin advances the wheel once; a re-rolled
 * win twice or more (Roulette.tsx re-rolls WHILE we win), allowed only when the first roll was
 * our number. Two candidates that end on one state are one wheel (a kept first 7 reads as skip
 * s and s - 1 alike). Returns {model: {seed, skip, state, pre} | null, count}.
 */
export function solveWheel(seen, aroundTime) {
  let found = null;
  let count = 0;
  const firstMs = Math.floor(aroundTime - SEED_BACK_MS);
  const lastMs = Math.floor(aroundTime + SEED_FORWARD_MS);
  for (let seedMs = firstMs; seedMs <= lastMs; seedMs += 1) {
    const baseWheel = wheelFromSeed(seedMs);
    for (let skip = 0; skip <= MAX_SKIP_STEPS; skip += 1) {
      if (skip > 0) {
        wheelStep(baseWheel);
      }
      const wheel = cloneWheel(baseWheel);
      let matches = true;
      for (const observed of seen) {
        let roll = rollFrom(wheel);
        if (roll === observed) {
          continue;
        }
        if (roll !== LEARN_NUMBER) {
          matches = false;
          break;
        }
        // the house re-rolls until we lose
        while (roll === LEARN_NUMBER) {
          roll = rollFrom(wheel);
        }
        if (roll !== observed) {
          matches = false;
          break;
        }
      }
      if (!matches) {
        continue;
      }
      if (found) {
        const sameState = found.state.s1 === wheel.s1 && found.state.s2 === wheel.s2 && found.state.s3 === wheel.s3;
        if (sameState) {
          continue;
        }
      }
      count += 1;
      if (!found) {
        found = {
          seed: seedMs,
          skip: skip,
          state: wheel,
          wheelBefore: null,
        };
      }
    }
  }
  let model = null;
  if (count === 1) {
    model = found;
  }
  return { model: model, count: count };
}

/**
 * Do the learning spins lock the wheel? {done, model, count}. Done at the first count from
 * LEARN_MIN_SPINS where one wheel stands and the false chance is under the limit; at
 * LEARN_SPINS done either way (model null when no single wheel stands).
 */
export function wheelVerdict(seen, aroundTime) {
  let spinCount = 0;
  if (Array.isArray(seen)) {
    spinCount = seen.length;
  }
  if (spinCount < LEARN_MIN_SPINS) {
    return { done: false, model: null, count: NaN };
  }
  const result = solveWheel(seen, aroundTime);
  const model = result.model;
  const count = result.count;
  if (count === 1 && wheelFalseChance(spinCount) < FALSE_SEED_LIMIT) {
    return { done: true, model: model, count: count };
  }
  let keptModel = null;
  if (count === 1) {
    keptModel = model;
  }
  return { done: spinCount >= LEARN_SPINS, model: keptModel, count: count };
}

/** Next pocket; keeps the pre-spin state for a resync. */
export function predictAndAdvance(model) {
  model.wheelBefore = cloneWheel(model.state);
  return rollFrom(model.state);
}

/**
 * After a miss: the house re-rolled our win (and again while the re-roll still won), so the
 * pocket shown is the first losing roll after it; replay up to 6 extra rolls. False = lost.
 */
export function resyncAfterMiss(model, actual) {
  if (!model) {
    return false;
  }
  if (!model.wheelBefore) {
    return false;
  }
  const testWheel = cloneWheel(model.wheelBefore);
  // the roll that would have won
  const winningRoll = rollFrom(testWheel);
  for (let extra = 1; extra <= 6; extra += 1) {
    const roll = rollFrom(testWheel);
    if (roll === actual) {
      model.state = testWheel;
      return true;
    }
    // a losing roll that is not the one shown: another wheel
    if (roll !== winningRoll) {
      return false;
    }
  }
  return false;
}

// ---- coin flip: x = (341x + 1) % 1024, heads when x/1024 < 0.5
export function coinStep(coinState) {
  return (341 * coinState + 1) % 1024;
}
export function nextCoinIsHeads(coinState) {
  return coinStep(coinState) < 512;
}

/** The one state of 1024 that reproduces every flip (true = heads), else null. */
export function solveCoinState(seen) {
  let found = null;
  for (let seed = 0; seed < 1024; seed += 1) {
    let coinState = seed;
    let matches = true;
    for (const heads of seen) {
      coinState = coinStep(coinState);
      const isHeads = coinState < 512;
      if (isHeads !== heads) {
        matches = false;
        break;
      }
    }
    if (!matches) {
      continue;
    }
    // still ambiguous
    if (found !== null) {
      return null;
    }
    found = coinState;
  }
  return found;
}

/** The house shows the door past the limit, never at it. No reading is no cap. */
export function casinoCapReached(won, limit = GAIN_LIMIT) {
  return Number(won) > limit;
}

/**
 * The bet that parks the counter a dollar (or a few) under `stopAtWon` on a win: one more
 * max bet then crosses it and is paid in full. 0 when no bet fits.
 */
export function parkBet(won, payout = SINGLE_PAYOUT, stopAtWon = GAIN_LIMIT) {
  let payoutRate = SINGLE_PAYOUT;
  if (Number(payout) > 0) {
    payoutRate = Number(payout);
  }
  return Math.max(0, Math.floor((Number(stopAtWon) - Number(won) - 1) / payoutRate));
}

/**
 * The next roulette wager: `betFraction` of cash inside the table limits, swapped for the
 * parking bet when that fits the table and is smaller. {wager, parked}; wager 0 = too thin.
 */
export function rouletteWager({
  cash,
  won,
  payout = SINGLE_PAYOUT,
  betFraction = 0.25,
  stopAtWon = GAIN_LIMIT,
  minBet = ROULETTE_MIN_BET,
  maxBet = ROULETTE_MAX_BET,
}) {
  let wager = Math.max(minBet, Math.min(maxBet, Math.floor(cash * betFraction)));
  let parked = false;
  const park = parkBet(won, payout, stopAtWon);
  if (park >= minBet && park < maxBet && park < wager) {
    wager = park;
    parked = true;
  }
  if (wager > cash) {
    return { wager: 0, parked: false };
  }
  return { wager: wager, parked: parked };
}
