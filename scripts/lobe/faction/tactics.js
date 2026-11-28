// lobe/faction/tactics.js: the faction lobe's tactics (v3/spec/v7.md). Pure, 0 GB, imports nothing.
// In: the brain's order (rep goals, want.facts: what each goal's faction allows) and what WORLD carries (rep readings,
// cash). Out: the donations, and the report's progress per goal (rate measured over our own window, ETA, short).
// The brain picks the work slot and the trades itself (brain/jobs.js slotJob, the screen lobe's infiltration).

import { isFiniteNumber } from "/core/helpers.js";

// rounds to 2 decimals, or null when the value is not a finite number
function roundTo2(value) {
  if (isFiniteNumber(value)) {
    return Math.round(value * 100) / 100;
  }
  return null;
}

// "12.3k" style text, or "?" when the value is not a finite number
function thousandsText(value) {
  if (isFiniteNumber(value)) {
    return `${Math.round(value / 100) / 10}k`;
  }
  return "?";
}

/** Rep samples per faction [[at ms, rep]] inside the window, one per stepS; a fall (an install) starts again, and so does
 * rep we made after the last sample (touch[f] ms: a bribe, a donation, a trade), so the rate is what the faction earns. */
export function sampleRep(was, rep, factions, cfg, touch = {}) {
  const out = {};
  for (const faction of factions) {
    let reading = null;
    if (rep) {
      reading = rep[faction];
    }
    let oldSamples = [];
    if (was && Array.isArray(was[faction])) {
      oldSamples = was[faction];
    }
    // drop the samples taken before our own last rep change
    let samples = oldSamples.filter(([at]) => !(isFiniteNumber(touch[faction]) && at < touch[faction]));
    if (Array.isArray(reading) && isFiniteNumber(reading[0]) && isFiniteNumber(reading[1])) {
      const last = samples[samples.length - 1];
      if (last && reading[0] < last[1]) {
        samples = [];
      }
      const newestSample = samples[samples.length - 1];
      if (!newestSample || reading[1] >= newestSample[0] + cfg.stepS * 1000) {
        samples.push([reading[1], reading[0]]);
      }
    }
    let end = 0;
    if (samples.length) {
      end = samples[samples.length - 1][0];
    }
    out[faction] = samples.filter(([at]) => at >= end - cfg.windowMin * 60e3);
  }
  return out;
}

/** Measured rep per hour over the window, or null under minSpanMin (F6, F7). */
export function repPerHour(samples, cfg) {
  if (!Array.isArray(samples) || samples.length < 2) {
    return null;
  }
  const first = samples[0];
  const last = samples[samples.length - 1];
  const hours = (last[0] - first[0]) / 3600e3;
  if (hours * 60 >= cfg.minSpanMin) {
    return (last[1] - first[1]) / hours;
  }
  return null;
}

function compareById(first, second) {
  if (first.id < second.id) {
    return -1;
  }
  return 1;
}

function isRepGoal(goal) {
  if (!goal || goal.kind !== "rep") {
    return false;
  }
  if (!goal.target || !goal.target.faction) {
    return false;
  }
  return true;
}

/**
 * planDonations(order, seen, mem, cfg) -> {state: {formatVersion, act, donations, donateOwed, rates}, progress, lobeMemory, why}.
 * order: {goals, want: {facts: {f: {joined, invited, donates, usdPerRep, touch}}, cash}}. seen: {rep: {f: [value, at]}, cash}.
 * want.cash: the money the plan can raise for a gift (BN8: the bank, which the book sells for it); absent, the cash in hand.
 * mem: our keep.
 */
export function planDonations(order, seen, mem, cfg) {
  let want = {};
  if (order && order.want) {
    want = order.want;
  }
  let facts = {};
  if (want.facts) {
    facts = want.facts;
  }
  let rep = {};
  if (seen && seen.rep) {
    rep = seen.rep;
  }
  let was = {};
  if (mem) {
    was = mem;
  }
  let allGoals = [];
  if (order && order.goals) {
    allGoals = order.goals;
  }
  const goals = allGoals.filter(isRepGoal);

  function factOf(faction) {
    if (facts[faction]) {
      return facts[faction];
    }
    return {};
  }
  function repHave(goal) {
    const reading = rep[goal.target.faction];
    if (Array.isArray(reading) && isFiniteNumber(reading[0])) {
      return reading[0];
    }
    return 0;
  }

  const openGoals = goals.filter((goal) => repHave(goal) < goal.target.rep);
  openGoals.sort(compareById);

  // every faction WORLD reads is sampled, so a goal the plan orders next has its window already
  const goalFactions = goals.map((goal) => goal.target.faction);
  const factionsToSample = [...new Set([...goalFactions, ...Object.keys(rep)])];
  const touchByFaction = {};
  for (const [faction, fact] of Object.entries(facts)) {
    let touched = fact;
    if (fact) {
      touched = fact.touch;
    }
    touchByFaction[faction] = touched;
  }
  const samples = sampleRep(
    was.samples,
    rep,
    factionsToSample,
    cfg,
    touchByFaction,
  );

  function isJoined(faction) {
    return factOf(faction).joined === true;
  }
  function goalRate(goal) {
    // no member earns no rep
    if (isJoined(goal.target.faction)) {
      return repPerHour(samples[goal.target.faction], cfg);
    }
    return 0;
  }
  function canDonate(faction) {
    if (!isJoined(faction)) {
      return false;
    }
    return factOf(faction).donates === true;
  }

  // donations: rep bought where favor allows, offered to the money plan (it orders the spend)
  const donations = [];
  let wallet = null;
  if (isFiniteNumber(want.cash)) {
    wallet = want.cash;
  } else if (seen) {
    wallet = seen.cash;
  }
  let walletCash = 0;
  if (isFiniteNumber(wallet)) {
    walletCash = wallet;
  }
  let cash = Math.max(0, walletCash - cfg.donateKeep);
  for (const goal of openGoals) {
    const faction = goal.target.faction;
    const reading = rep[faction];
    const fact = factOf(faction);
    // no reading this install: the owed rep is unknown, not the whole target (F7); a donation since the last reading:
    // that reading is stale, wait for the next
    if (!canDonate(faction) || !isFiniteNumber(fact.usdPerRep) || !Array.isArray(reading)) {
      continue;
    }
    if (isFiniteNumber(fact.touch) && fact.touch > reading[1]) {
      continue;
    }
    const owed = goal.target.rep - repHave(goal);
    const usd = owed * fact.usdPerRep;
    // the cash in hand buys its share of the rep now (rep per dollar is linear): a whole-sum offer would wait for a wallet
    // the money plan empties each pass
    const money = Math.min(usd, cash);
    if (money < cfg.minDonate) {
      continue;
    }
    cash -= money;
    // whole: the offer buys all the owed rep (the brain gives only whole offers: rules.js giftGoes)
    donations.push({
      donateTo: faction,
      money: Math.ceil(money),
      goal: goal.id,
      whole: money >= usd,
    });
  }

  // the report: per goal the measured rate, the ETA at it, and what it lacks when it has none
  const progress = goals.map((goal) => {
    const faction = goal.target.faction;
    const left = Math.max(0, goal.target.rep - repHave(goal));
    const rate = goalRate(goal);
    let etaH = null;
    if (left === 0) {
      etaH = 0;
    } else if (isFiniteNumber(rate) && rate > 0) {
      etaH = left / rate;
    }
    const onTrack = etaH !== null;
    let shownRate = null;
    if (isFiniteNumber(rate)) {
      shownRate = Math.round(rate);
    }
    const row = {
      goal: goal.id,
      rate: shownRate,
      hoursToGoal: roundTo2(etaH),
      onTrack: onTrack,
    };
    if (onTrack) {
      return row;
    }
    const donation = donations.find((item) => item.goal === goal.id);
    let short;
    if (!isJoined(faction)) {
      let reason = "not joined";
      if (factOf(faction).invited) {
        reason = "invited, not joined";
      }
      short = { need: "join", reason: reason };
    } else if (rate === null) {
      short = { need: "window", reason: `no measured ${cfg.windowMin} min window yet` };
    } else {
      short = { need: "rate", reason: `rep rate ${thousandsText(rate)}/h` };
    }
    if (donation) {
      return { ...row, short: { ...short, option: `donate $${donation.money.toPrecision(2)}` } };
    }
    return { ...row, short: short };
  });

  // each faction's top measured rate this install, kept while it is no goal (the brain's door test reads it, rules.js
  // doorPays); a rep fall starts again
  let oldSamplesByFaction = {};
  if (was.samples) {
    oldSamplesByFaction = was.samples;
  }
  function lastRepBefore(faction) {
    let list = [];
    if (oldSamplesByFaction[faction]) {
      list = oldSamplesByFaction[faction];
    }
    const lastOnes = list.slice(-1);
    return lastOnes.map((sample) => sample[1])[0];
  }
  let oldRates = {};
  if (was.rates) {
    oldRates = was.rates;
  }
  const keptRateEntries = Object.entries(oldRates).filter(([faction]) => {
    const reading = rep[faction];
    if (Array.isArray(reading) && reading[0] < lastRepBefore(faction)) {
      return false;
    }
    return true;
  });
  const rates = Object.fromEntries(keptRateEntries);
  for (const goal of goals) {
    const faction = goal.target.faction;
    const rate = goalRate(goal);
    let best = 0;
    if (rates[faction]) {
      best = rates[faction];
    }
    if (rate > best) {
      rates[faction] = Math.round(rate);
    }
  }

  let act = "idle";
  if (openGoals.length) {
    act = "goals";
  }
  return {
    state: {
      formatVersion: 1,
      act: act,
      donations: donations,
      donateOwed: openGoals.some((goal) => canDonate(goal.target.faction)),
      rates: rates,
    },
    progress: progress,
    lobeMemory: { samples: samples, rates: rates },
    why: `open=${openGoals.length} donate=${donations.length}`,
  };
}
