// plan/infil/targets.js: the infiltrate verb's own tactics: which company pays a request best, the
// difficulty cap and the loss backoff. The brain never names a company, city or cap. Market:
// Infiltration/formulas/game.ts + victory.ts (v3.0.1).
// Gotchas: `refused` and `interrupted` move the backoff nowhere; a backoff from before the install starts fresh
// (keep.epoch against the WORLD header's epoch); a trip needs the fare and the keep behind it in the wallet,
// and a trade's trip the fare inside the order's budget too (a sell pays its own).
// Pure, 0 GB (no ns: the lobe reads the player and hands the facts in).

import { TRAVEL_PRICE } from "/core/names.js";
import { isFiniteNumber } from "/core/helpers.js";

export const INFIL_DEFAULTS = {
  // difficulty cap. 3.45: play is Brutal from 3 either way (Difficulty.ts interpolate), only a start at 3.5 fails
  // outright (Infiltration.ts MaxDifficultyForInfiltration). A loss comes from low HP, not the cap, so a loss keeps it
  // (a hospital visit the run's own damage cannot explain is damage from outside the run: `interrupted`, lobe/screen/infil.js)
  cap: 3.45,
  backoffMin: 1, // first pause after a loss or crash, doubling per streak: 1-2-4-8-10
  backoffMaxMin: 10,
  travelKeep: 200e3, // a trip needs the fare plus this behind it
};
/** The cash a trip needs in hand (canFly): the stock book leaves it, so any trip on the node is paid (brain/orders.js). */
export const FARE_FLOAT = TRAVEL_PRICE + INFIL_DEFAULTS.travelKeep;

// ---- the market ---------------------------------------------------------------------------

// Every location with infiltrationData (Locations data): [name, city, maxClearanceLevel, startingSecurityLevel]
const LOCATION_ROWS = [
  ["AeroCorp", "Aevum", 12, 8.18],
  ["Bachman & Associates", "Aevum", 15, 8.19],
  ["Clarke Incorporated", "Aevum", 18, 9.55],
  ["ECorp", "Aevum", 37, 17.02],
  ["Fulcrum Technologies", "Aevum", 25, 15.54],
  ["Galactic Cybersystems", "Aevum", 12, 7.89],
  ["NetLink Technologies", "Aevum", 6, 3.29],
  ["Aevum Police Headquarters", "Aevum", 6, 5.35],
  ["Rho Construction", "Aevum", 5, 5.02],
  ["Watchdog Security", "Aevum", 7, 5.85],
  ["KuaiGong International", "Chongqing", 25, 16.25],
  ["Solaris Space Systems", "Chongqing", 18, 12.59],
  ["Nova Medical", "Ishima", 12, 5.02],
  ["Omega Software", "Ishima", 10, 3.2],
  ["Storm Technologies", "Ishima", 25, 5.38],
  ["DefComm", "New Tokyo", 17, 7.18],
  ["Global Pharmaceuticals", "New Tokyo", 20, 5.9],
  ["Noodle Bar", "New Tokyo", 5, 2.5],
  ["VitaLife", "New Tokyo", 25, 5.52],
  ["Alpha Enterprises", "Sector-12", 10, 3.62],
  ["Blade Industries", "Sector-12", 25, 10.59],
  ["Carmichael Security", "Sector-12", 15, 4.66],
  ["DeltaOne", "Sector-12", 12, 5.9],
  ["Four Sigma", "Sector-12", 25, 8.18],
  ["Icarus Microsystems", "Sector-12", 17, 6.02],
  ["Joe's Guns", "Sector-12", 5, 3.13],
  ["MegaCorp", "Sector-12", 31, 16.36],
  ["Universal Energy", "Sector-12", 12, 5.9],
  ["CompuTek", "Volhaven", 15, 3.59],
  ["Helios Labs", "Volhaven", 18, 7.28],
  ["LexoCorp", "Volhaven", 15, 4.35],
  ["NWO", "Volhaven", 50, 8.53],
  ["OmniTek Incorporated", "Volhaven", 25, 7.74],
  ["Omnia Cybersystems", "Volhaven", 22, 6],
  ["SysCore Securities", "Volhaven", 18, 4.77],
];
export const LOCATIONS = LOCATION_ROWS.map(([name, city, levels, security]) => ({
  name,
  city,
  levels,
  security,
}));

export const INFIL_STATS = ["strength", "defense", "dexterity", "agility", "charisma"];
const DECAY = -2e-5; // floors decay e^(DECAY ms), ~35 s half-life
const DEMAND = 1e-3; // reward x (1 - DEMAND floors^2)

/** calculateRawDiff (game.ts): start level less what the stat sum and int take off. */
export function rawDifficulty(sum, security, intelligence = 0) {
  let intel = intelligence;
  if (!intel) {
    intel = 0;
  }
  return Math.max(0, security - Math.pow(Math.max(0, sum), 0.9) / 250 - intel / 1600);
}

export const MAX_DIFFICULTY = 3.5; // GAME formulas/game.ts MaxDifficultyForInfiltration
/** Over the cap as the intro shows it (GAME ui/Intro.tsx:159: d x 100 / 3.5 as a whole number, formatNumberNoSuffix): the
 * pick's model and the runner's read compare the same integer (a pick at 3.448 shows 99, which reads back as 3.465, over a 3.45 cap). */
export function overCap(difficulty, cap) {
  return Math.round((difficulty * 100) / MAX_DIFFICULTY) > Math.round((cap * 100) / MAX_DIFFICULTY);
}

/** The five-stat sum the difficulty reads. */
export function statSum(skills) {
  let total = 0;
  for (const statName of INFIL_STATS) {
    let raw = skills;
    if (skills) {
      raw = skills[statName];
    }
    let value = Number(raw);
    if (!value) {
      value = 0;
    }
    total = total + Math.max(0, value);
  }
  return total;
}

// calculateReward: the difficulty at a fixed 465 stat total, at most 3
function rewardDifficulty(security, intelligence) {
  return Math.min(3, rawDifficulty(465, security, intelligence));
}

/** calculateSellInformationCashReward at market mult 1. */
export function sellCeiling(security, levels, intelligence, wks, mult) {
  let wksBonus = 1;
  if (wks) {
    wksBonus = 1.5;
  }
  return Math.pow(rewardDifficulty(security, intelligence) + 1, 2) * Math.pow(security, 3) * 3e3 * levels * Math.pow(1.01, levels) * wksBonus * mult;
}

/** calculateTradeInformationRepReward at market mult 1: raw rep, no faction_rep, no favor. */
export function tradeCeiling(security, levels, intelligence, wks, mult) {
  let balance;
  if (security < 4) {
    balance = 0.45;
  } else if (security < 5) {
    balance = 0.4;
  } else if (security < 7) {
    balance = 0.35;
  } else if (security < 12) {
    balance = 0.3;
  } else if (security < 14) {
    balance = 0.26;
  } else if (security < 15) {
    balance = 0.25;
  } else {
    balance = 0.2;
  }
  let wksBonus = 1;
  if (wks) {
    wksBonus = 1.2;
  }
  return Math.pow(rewardDifficulty(security, intelligence) + 1, 1.1) * Math.pow(security, 1.1) * balance * 30 * levels * Math.pow(1.005, levels) * wksBonus * mult;
}

// a run's length from the walk in to the cash in: 1.6 s a level at every difficulty, plus 1.5 s
function runMsOf(levels) {
  return 1600 * levels + 1500;
}

/** The time the floors take to decay from `demand` after a run back to it. */
function decayMs(levels, demand) {
  const limit = Math.sqrt((1 - demand) / DEMAND);
  if (limit > 0) {
    return Math.log(limit / (limit + Math.max(1, levels))) / DECAY;
  }
  return Infinity;
}

/** Pay per second when run as often as `demand` allows: spacing = decay back to the limit. */
export function pacedRate(pay, levels, demand, runMs) {
  return (Math.max(0, pay) * demand * 1000) / Math.max(decayMs(levels, demand), runMs, 1000);
}

/** The pacing floor that pays most per second, 0.05..0.99 in 0.01 steps. */
export function bestDemand(levels, runMs) {
  let best = 0.05;
  for (let demand = 0.05; demand <= 0.99 + 1e-9; demand += 0.01) {
    if (pacedRate(
      1,
      levels,
      demand,
      runMs,
    ) > pacedRate(
      1,
      levels,
      best,
      runMs,
    )) {
      best = Math.round(demand * 100) / 100;
    }
  }
  return best;
}

/** Start to start after a won run of `levels` that pays most per second: the brain's pace between runs. */
export function spacingMs(levels) {
  const runMs = runMsOf(levels);
  return Math.max(decayMs(levels, bestDemand(levels, runMs)), runMs);
}

/**
 * Targets playable now, best paced rate first: difficulty under `cap`, in our city or a trip the wallet
 * (fare + travelKeep) covers; a trade's trip also needs the order's budget (`fareBudget`, the fare left to spend).
 * mode "trade" (rep) or "sell" ($, less the fare). [] when none.
 */
export function rankTargets(options) {
  const sum = statSum(options.skills);
  // a sell's pay nets its own fare (below), so only a trade spends the order's budget on the trip
  let canFly = false;
  if (isFiniteNumber(options.cash)) {
    let travelKeep = options.travelKeep;
    if (travelKeep === undefined || travelKeep === null) {
      travelKeep = INFIL_DEFAULTS.travelKeep;
    }
    if (options.cash >= TRAVEL_PRICE + travelKeep) {
      if (options.mode === "sell" || options.fareBudget === undefined || options.fareBudget >= TRAVEL_PRICE) {
        canFly = true;
      }
    }
  }
  const ranked = [];
  for (const location of LOCATIONS) {
    const difficulty = rawDifficulty(sum, location.security, options.int);
    const away = location.city !== options.city;
    if (overCap(difficulty, options.cap)) {
      continue;
    }
    if (away && !canFly) {
      continue;
    }
    // a target the game read over the cap at a stat sum we have not passed yet (the lobe's tooHard) stays off the pick
    if (options.tooHard && isFiniteNumber(options.tooHard[location.name]) && sum <= options.tooHard[location.name]) {
      continue;
    }
    let pay;
    if (options.mode === "sell") {
      let fare = 0;
      if (away) {
        fare = TRAVEL_PRICE;
      }
      pay = sellCeiling(
        location.security,
        location.levels,
        options.int,
        options.hasWksHarmonizer,
        options.mult,
      ) - fare;
    } else {
      pay = tradeCeiling(
        location.security,
        location.levels,
        options.int,
        options.hasWksHarmonizer,
        options.mult,
      );
    }
    const runMs = runMsOf(location.levels);
    const demand = bestDemand(location.levels, runMs);
    const rate = pacedRate(
      pay,
      location.levels,
      demand,
      runMs,
    );
    ranked.push({
      ...location,
      difficulty,
      away,
      pay,
      demand,
      rate,
    });
  }
  return ranked.sort((first, second) => second.rate - first.rate);
}

// ---- the backoff: a pause after a loss or crash that doubles per streak ---------------------

export function freshHistory() {
  return {
    losses: 0,
    lastAt: null,
    backoffUntil: 0,
  };
}

/**
 * The history after one run of class `runClass` at `at`. Loss or crash: streak+1, backoff 1, 2, 4, 8, 10 min. A single loss has
 * none: a run that starts with HP one failed game takes heals at the Hospital first (lobe/screen/infil.js). A crash waits
 * from the first. Win: streak 0. Refused or interrupted say nothing. Returns a copy.
 */
export function nextHistory(previousHist, runClass, at, config = INFIL_DEFAULTS) {
  let previous = {};
  if (previousHist && typeof previousHist === "object") {
    previous = previousHist;
  }
  const history = { ...freshHistory(), ...previous };
  if (runClass === "win") {
    history.losses = 0;
    history.backoffUntil = 0;
  } else if (runClass === "loss" || runClass === "crash") {
    history.losses += 1;
    let freeLosses = 1;
    if (runClass === "loss") {
      freeLosses = 2;
    }
    const streak = history.losses - freeLosses;
    if (streak < 0) {
      history.backoffUntil = 0;
    } else {
      const minutes = Math.min(config.backoffMaxMin, config.backoffMin * Math.pow(2, Math.min(streak, 10)));
      history.backoffUntil = at + minutes * 60000;
    }
  } else {
    return history;
  }
  history.lastAt = at;
  return history;
}

/** The infiltrator's keep slice for this install: a history from another epoch (an install between) starts fresh. */
export function keepForEpoch(keep, epoch) {
  let saved = null;
  if (keep && typeof keep === "object") {
    saved = keep;
  }
  if (saved && (!epoch || !saved.epoch || saved.epoch === epoch)) {
    let keptEpoch = epoch;
    if (!keptEpoch) {
      keptEpoch = saved.epoch;
    }
    if (!keptEpoch) {
      keptEpoch = 0;
    }
    let savedHist = saved.hist;
    if (!savedHist) {
      savedHist = {};
    }
    let savedValue = saved.value;
    if (!savedValue) {
      savedValue = {};
    }
    return {
      epoch: keptEpoch,
      hist: { ...freshHistory(), ...savedHist },
      value: { rep: 0, money: 0, ...savedValue },
    };
  }
  let freshEpoch = epoch;
  if (!freshEpoch) {
    freshEpoch = 0;
  }
  return {
    epoch: freshEpoch,
    hist: freshHistory(),
    value: { rep: 0, money: 0 },
  };
}

// ---- requests: the pick, the supply and the answers -----------------------------------------

/** The player facts the pick reads, off ns.getPlayer() (null when unread). */
export function playerFacts(player) {
  if (!player || !player.skills) {
    return null;
  }
  const skills = player.skills;
  let intelligence = Number(player.skills.intelligence);
  if (!intelligence) {
    intelligence = 0;
  }
  let city = player.city;
  if (!city) {
    city = "";
  }
  let cash = 0;
  if (isFiniteNumber(player.money)) {
    cash = player.money;
  }
  let factions = [];
  if (Array.isArray(player.factions)) {
    factions = player.factions.map(String);
  }
  return {
    skills,
    int: intelligence,
    city,
    cash,
    factions,
  };
}

// the ranking mode for a request kind: "sell" for money, "trade" for rep, null for anything else
function modeOf(kind) {
  if (kind === "money") {
    return "sell";
  }
  if (kind === "rep") {
    return "trade";
  }
  return null;
}

// the node's infil multiplier for this mode, 1 when the order does not give one
function multOf(want, mode) {
  let mults = null;
  if (want && want.node) {
    mults = want.node.mults;
  }
  let multName = "InfiltrationRep";
  if (mode === "sell") {
    multName = "InfiltrationMoney";
  }
  if (mults && isFiniteNumber(mults[multName])) {
    return mults[multName];
  }
  return 1;
}

/**
 * The ranked targets for a request kind at these facts (want: the order's node mults and hasWksHarmonizer).
 */
export function targetsFor(kind, facts, want, hist, fareBudget, config = INFIL_DEFAULTS) {
  const mode = modeOf(kind);
  if (!mode || !facts) {
    return [];
  }
  let tooHard = hist;
  if (hist) {
    tooHard = hist.tooHard;
  }
  let wks = false;
  if (want && want.hasWksHarmonizer) {
    wks = true;
  }
  return rankTargets({
    skills: facts.skills,
    int: facts.int,
    cap: config.cap,
    tooHard,
    city: facts.city,
    cash: facts.cash,
    mode,
    mult: multOf(want, mode),
    hasWksHarmonizer: wks,
    travelKeep: config.travelKeep,
    fareBudget,
  });
}

/**
 * The target for one request: {target, why} where why names a refusal (noPlayer, badRequest, backoff, noTarget)
 * and target is null, or the best ranked row. The backoff is ours, the brain never sees a fixed delay.
 */
export function pickTarget(request, facts, want, hist, now, fareBudget, config = INFIL_DEFAULTS) {
  if (!request || !modeOf(request.kind)) {
    return { target: null, why: "badRequest" };
  }
  if (!facts) {
    return { target: null, why: "noPlayer" };
  }
  let history = hist;
  if (!history) {
    history = freshHistory();
  }
  if (isFiniteNumber(history.backoffUntil) && now < history.backoffUntil) {
    const seconds = Math.ceil((history.backoffUntil - now) / 1000);
    return { target: null, why: `backoff s=${seconds} losses=${history.losses}` };
  }
  const list = targetsFor(
    request.kind,
    facts,
    want,
    history,
    fareBudget,
    config,
  );
  if (!list.length) {
    return { target: null, why: `noTarget cap=${config.cap} sum=${statSum(facts.skills)}` };
  }
  return { target: list[0], why: "" };
}
