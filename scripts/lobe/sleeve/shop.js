// lobe/sleeve/shop.js: what the sleeve lobe buys and what its bodies supply. The Covenant's bodies and memory
// (SleeveCovenantPurchases.tsx: BN10 only, 5 bodies at $10t x 10^bought, memory 1.02^k x $1t) and the exp the brain's
// climb reads. The brain prices a want in hours and grants a budget; this file says what is for sale. Pure, 0 GB.

import { SKILLS } from "/core/names.js";
import { numberOrIfFalsy } from "/core/helpers.js";

// ---- The Covenant (BN10): the bodies and memory for sale ------------------------------------

export function sleeveCost(bought) {
  if (bought >= 0 && bought < 5) {
    return Math.pow(10, bought) * 10e12;
  }
  return Infinity;
}

export function memoryCost(memory, count) {
  const have = numberOrIfFalsy(memory, 1);
  if (!Number.isInteger(count) || count < 1 || have + count > 100) {
    return Infinity;
  }
  let total = 0;
  for (let i = 0; i < count; i++) {
    total = total + Math.pow(1.02, have - 1 + i);
  }
  return total * 1e12;
}

export function freeSleeves(node, sf10) {
  let nodeBody = 0;
  if (node === 10) {
    nodeBody = 1;
  }
  return Math.min(3, numberOrIfFalsy(sf10, 0) + nodeBody);
}

/**
 * What The Covenant sells us next, in buy order: memory to `target` on each owned body (lowest first), then
 * every body left to buy, each with its memory. An owned body's index is its own (s.bodyIndex), else its place in `bodies`.
 * [] off BN10 or with every body at the target and all five bought.
 * -> [{what: "memory", bodyIndex, from, buyCount, cost} | {what: "sleeve", bodyIndex, cost}] (a body's bodyIndex: the index it lands at; from: its memory now)
 */
export function covenantWants(bodies, node, sf10, target = 100) {
  if (node !== 10) {
    return [];
  }
  const out = [];
  bodies.forEach((body, place) => {
    let have = 1;
    if (body) {
      have = numberOrIfFalsy(body.memory, 1);
    }
    let index = body;
    if (body) {
      index = body.bodyIndex;
    }
    if (index === undefined || index === null) {
      index = place;
    }
    if (have < target) {
      out.push({
        what: "memory",
        bodyIndex: index,
        from: have,
        buyCount: target - have,
        cost: memoryCost(have, target - have),
      });
    }
  });
  const bought = Math.max(0, bodies.length - freeSleeves(node, sf10));
  let index = bodies.length;
  for (let j = bought; j < 5; j++) {
    out.push({ what: "sleeve", bodyIndex: index, cost: sleeveCost(j) });
    // the new body lands at index i, memory 1
    if (target > 1) {
      out.push({
        what: "memory",
        bodyIndex: index,
        from: 1,
        buyCount: target - 1,
        cost: memoryCost(1, target - 1),
      });
    }
    index += 1;
  }
  return out;
}

/** Every want that fits the money: memory past the cash is skipped, a body past it ends the list (the later bodies'
 * prices and indexes assume it bought). With `parts`, the cash left above the price of the body that ended the list then
 * buys part of each skipped memory step, in the same order: the most memory it covers (memoryCost), at least one. */
export function covenantChain(wants, money, parts = true) {
  const out = [];
  const skipped = [];
  let room = Math.max(0, numberOrIfFalsy(money, 0));
  let stopPrice = 0;
  for (const wantItem of wants) {
    if (!(wantItem.cost <= room)) {
      if (wantItem.what === "sleeve") {
        stopPrice = wantItem.cost;
        break;
      }
      skipped.push(wantItem);
      continue;
    }
    room -= wantItem.cost;
    out.push(wantItem);
  }
  if (parts) {
    room = room - stopPrice;
  } else {
    room = 0;
  }
  for (const wantItem of skipped) {
    let count = 0;
    while (wantItem.from >= 1 && count < wantItem.buyCount && memoryCost(wantItem.from, count + 1) <= room) {
      count++;
    }
    if (!count) {
      continue;
    }
    const cost = memoryCost(wantItem.from, count);
    room -= cost;
    out.push({ ...wantItem, buyCount: count, cost: cost });
  }
  return out;
}

// ---- supply: the exp the bodies give us now --------------------

/** Measured exp/s per skill over the window since `from` ({at, exp}), or null before the window is long enough. */
export function expRate(from, body, now, minS) {
  if (!from || !body || !(now - from.at >= minS * 1000)) {
    return null;
  }
  const seconds = (now - from.at) / 1000;
  let bodyExp = {};
  if (body.exp) {
    bodyExp = body.exp;
  }
  let fromExp = {};
  if (from.exp) {
    fromExp = from.exp;
  }
  const out = {};
  for (const skill of SKILLS) {
    out[skill] = Math.max(0, (numberOrIfFalsy(bodyExp[skill], 0) - numberOrIfFalsy(fromExp[skill], 0)) / seconds);
  }
  return out;
}

/**
 * The exp per second that reaches us from the sleeves, per skill. Sleeve/Work/Work.ts applySleeveGains: a body's
 * shocked gain G lands on itself, on us times its sync y, and on each other body times y and that body's shock bonus
 * s. So a body's measured rate is r = G + s(T - yG), with T = sum of yG what we get: G = (r - sT)/(1 - sy), and
 * T = A/(1 + B), A = sum of yr/(1 - sy), B = sum of ys/(1 - sy). A body at sy = 1 receives T exactly (r = T); near 1 the closed form holds.
 * Unmeasured bodies (rates[i] null) are left out. -> {skill: perS} | null.
 */
export function sharedExpPerSecond(bodies, rates) {
  const allRows = bodies.map((body, i) => {
    let syncValue;
    let shockValue;
    if (body) {
      syncValue = body.sync;
      shockValue = body.shock;
    }
    return {
      y: Math.min(100, Math.max(0, numberOrIfFalsy(syncValue, 0))) / 100,
      shockShare: Math.min(1, Math.max(0, (100 - numberOrIfFalsy(shockValue, 0)) / 100)),
      skillRates: rates[i],
    };
  });
  const rows = allRows.filter((row) => row.skillRates);
  if (!rows.length) {
    return null;
  }
  const out = {};
  for (const skill of SKILLS) {
    const whole = rows.find((row) => 1 - row.shockShare * row.y < 1e-9);
    if (whole) {
      out[skill] = Math.max(0, numberOrIfFalsy(whole.skillRates[skill], 0));
      continue;
    }
    let sumA = 0;
    let sumB = 0;
    for (const row of rows) {
      const denominator = 1 - row.shockShare * row.y;
      sumA += (row.y * Math.max(0, numberOrIfFalsy(row.skillRates[skill], 0))) / denominator;
      sumB += (row.y * row.shockShare) / denominator;
    }
    out[skill] = sumA / (1 + sumB);
  }
  return out;
}

/** sleeveSupply(bodies, rates) -> {stat: {skill: perH}} | null: the exp that reaches us an hour (sharedExpPerSecond), measured off
 * the bodies' exp (brain/covenant.js combatGymS reads it). Summing each body's rate times its sync would count the
 * others' share twice. null with no bodies. */
export function sleeveSupply(bodies, rates) {
  if (!bodies.length) {
    return null;
  }
  const shared = sharedExpPerSecond(bodies, rates);
  let stat = null;
  if (shared) {
    const positive = Object.entries(shared).filter(([, perS]) => perS > 0);
    stat = Object.fromEntries(positive.map(([skill, perS]) => [skill, perS * 3600]));
  }
  return { stat: stat };
}
