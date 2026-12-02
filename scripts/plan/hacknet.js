// plan/hacknet.js: the hacknet fleet maths the lobe (lobe/hacknet.js) reads: rates, prices, the greedy grow, the payback
// test, the cheapest cache step, the Netburners invite's fleet. Formulas exact to Hacknet/formulas and data/Constants.ts. Pure, 0 GB.

import { DOLLARS_PER_HASH, HASH_COST_PER_LEVEL, lotCost } from "/plan/hacknet/hashes.js";
import { isFiniteNumber } from "/core/helpers.js";
export { DOLLARS_PER_HASH, HASH_COST_PER_LEVEL, lotCost }; // every reader keeps its import (not `export ... from`: the game leaves that path unresolved)

export const HACKNET_NODE = {
  level: 200,
  ram: 64,
  cores: 16,
  base: 1000,
  next: 1.85,
  perLevel: 1.5,
  levelBaseCost: 500,
  levelCostGrowth: 1.04,
  ramCost: 30e3,
  ramMult: 1.28,
  coreCost: 500e3,
  coreMult: 1.48,
};
export const HACKNET_SERVER = {
  level: 300,
  ram: 8192,
  cores: 128,
  cache: 15,
  max: 20,
  base: 50e3,
  next: 3.2,
  perLevel: 0.001,
  ramCost: 200e3,
  ramMult: 1.4,
  coreCost: 1e6,
  coreMult: 1.55,
  cacheCost: 10e6,
  cacheMult: 1.85,
  levelCostGrowth: 1.1,
};

/** HacknetNodes.ts calculateMoneyGainRate: $/s; mult = player hacknet_node_money x node HacknetNodeMoney. */
export function nodeMoneyRate(level, ram, cores, mult = 1) {
  return level * HACKNET_NODE.perLevel * Math.pow(1.035, ram - 1) * ((cores + 5) / 6) * mult;
}

/** HacknetServers.ts calculateHashGainRate: hashes/s at `ramUsed` 0 (no scripts on hash servers). */
export function serverHashRate(level, ram, cores, mult = 1, ramUsed = 0) {
  return HACKNET_SERVER.perLevel * level * Math.pow(1.07, Math.log2(ram)) * (1 + (cores - 1) / 5) * (1 - ramUsed / ram) * mult;
}

/** Next unit's price with `owned` units: calculateNodeCost / calculateServerCost(owned + 1). */
export function unitCost(servers, owned, mult = 1) {
  if (!servers) {
    return HACKNET_NODE.base * Math.pow(HACKNET_NODE.next, owned) * mult;
  }
  if (owned >= HACKNET_SERVER.max) {
    return Infinity;
  }
  return HACKNET_SERVER.base * Math.pow(HACKNET_SERVER.next, owned) * mult;
}

/** Cost of `count` steps of `op` (level|ram|core|cache) from `from`, the game's loops; Infinity past max. */
export function stepCost(servers, op, from, count = 1, mult = 1) {
  if (!(count >= 1)) {
    return 0;
  }
  let limits = HACKNET_NODE;
  if (servers) {
    limits = HACKNET_SERVER;
  }
  let sum = 0;
  if (op === "level") {
    if (from + count > limits.level) {
      return Infinity;
    }
    for (let level = from; level < from + count; level++) {
      if (servers) {
        sum += 10 * HACKNET_SERVER.base * Math.pow(HACKNET_SERVER.levelCostGrowth, level);
      }
      else {
        sum += HACKNET_NODE.levelBaseCost * Math.pow(HACKNET_NODE.levelCostGrowth, level - 1);
      }
    }
  } else if (op === "ram") {
    if (from * Math.pow(2, count) > limits.ram) {
      return Infinity;
    }
    let ram = from;
    let doublings = Math.round(Math.log2(from));
    for (let i = 0; i < count; i++) {
      sum += ram * limits.ramCost * Math.pow(limits.ramMult, doublings);
      ram *= 2;
      doublings++;
    }
  } else if (op === "core") {
    if (from + count > limits.cores) {
      return Infinity;
    }
    for (let core = from; core < from + count; core++) {
      sum += limits.coreCost * Math.pow(limits.coreMult, core - 1);
    }
  } else if (op === "cache") {
    if (!servers || from + count > HACKNET_SERVER.cache) {
      return Infinity;
    }
    for (let cacheLevel = from; cacheLevel < from + count; cacheLevel++) {
      sum += HACKNET_SERVER.cacheCost * Math.pow(HACKNET_SERVER.cacheMult, cacheLevel - 1);
    }
    return sum; // cache has no cost mult (calculateCacheUpgradeCost)
  } else {
    return Infinity;
  }
  return sum * mult;
}

/** A unit's output in $/s (hashes at the sell floor). */
export function unitRate(servers, unit, mults) {
  if (servers) {
    return serverHashRate(
      unit.level,
      unit.ram,
      unit.cores,
      mults.prod,
    ) * DOLLARS_PER_HASH;
  }
  return nodeMoneyRate(
    unit.level,
    unit.ram,
    unit.cores,
    mults.prod,
  );
}

/** horizon / payback >= minReturn. The one test the lobe's wants and the brain's price share. */
export function paysEnough(paybackS, horizonS, minReturn = 1) {
  return paybackS > 0 && horizonS > 0 && horizonS / paybackS >= Math.max(0, minReturn);
}

/**
 * Grow the whole fleet greedily: the step with the lowest marginal payback on any unit while it passes paysEnough and the
 * total stays under maxCost. One bundle a unit would spend the allowance on the first unit while
 * the others' next steps paid back sooner. -> {units: [{i, from, to}], cost, gain}.
 */
export function growFleet(servers, fleet, mults, horizonS, minReturn, maxCost = Infinity, cap = 4000) {
  let list = [];
  if (fleet) {
    list = fleet;
  }
  const units = list.map((unit) => ({
    nodeIndex: unit.nodeIndex,
    from: { level: unit.level, ram: unit.ram, cores: unit.cores },
    to: { level: unit.level, ram: unit.ram, cores: unit.cores },
    rate: unitRate(servers, unit, mults),
  }));
  let cost = 0;
  let gain = 0;
  let steps = 0;
  for (; steps < cap; steps++) {
    let best = null;
    for (const unit of units) {
      const choices = [
        ["level", "level", unit.to.level + 1],
        ["ram", "ram", unit.to.ram * 2],
        ["core", "cores", unit.to.cores + 1],
      ];
      for (const [op, key, next] of choices) {
        const price = stepCost(
          servers,
          op,
          unit.to[key],
          1,
          mults[op],
        );
        if (!isFiniteNumber(price)) {
          continue;
        }
        const newRate = unitRate(servers, { ...unit.to, [key]: next }, mults);
        if (newRate > unit.rate) {
          const payback = price / (newRate - unit.rate);
          if (!best || payback < best.pay) {
            best = {
              unitRow: unit,
              key,
              next,
              stepPrice: price,
              newRate: newRate,
              pay: payback,
            };
          }
        }
      }
    }
    if (!best || !paysEnough(best.pay, horizonS, minReturn) || cost + best.stepPrice > maxCost) {
      break;
    }
    best.unitRow.to[best.key] = best.next;
    gain += best.newRate - best.unitRow.rate;
    best.unitRow.rate = best.newRate;
    cost += best.stepPrice;
  }
  const changed = units.filter((unit) => unit.to.level !== unit.from.level || unit.to.ram !== unit.from.ram || unit.to.cores !== unit.from.cores);
  return {
    units: changed,
    cost,
    gain,
    steps,
  };
}

/** The cheapest cache step over the fleet (hash servers only), or null. */
export function cacheStep(fleet) {
  let best = null;
  let list = [];
  if (fleet) {
    list = fleet;
  }
  list.forEach((unit, index) => {
    let cacheLevel = 1;
    if (unit.cache) {
      cacheLevel = unit.cache;
    }
    const price = stepCost(
      true,
      "cache",
      cacheLevel,
      1,
    );
    if (isFiniteNumber(price) && (!best || price < best.cost)) {
      let id = index;
      if (unit.nodeIndex !== null && unit.nodeIndex !== undefined) {
        id = unit.nodeIndex;
      }
      best = { nodeIndex: id, cost: price };
    }
  });
  return best;
}

/** The upgrade rows from `from` to `to`, one per field the game sells. */
export function upgradeRows(from, to, unitIndex) {
  const list = [];
  if (to.level > from.level) {
    list.push({ operationName: "level", nodeIndex: unitIndex, buyCount: to.level - from.level });
  }
  if (to.ram > from.ram) {
    list.push({ operationName: "ram", nodeIndex: unitIndex, buyCount: Math.round(Math.log2(to.ram / from.ram)) });
  }
  if (to.cores > from.cores) {
    list.push({ operationName: "core", nodeIndex: unitIndex, buyCount: to.cores - from.cores });
  }
  return list;
}

// The lobe's want.invite: the Netburners invite's fleet totals. GAME FactionInfo.tsx:674 and FactionJoinCondition.ts:215-264:
// hacknet levels 100, RAM 8 and cores 4 in all, summed over nodes or servers alike (hacking 80 is the player's)
const INVITE = { level: 100, ram: 8, cores: 4 };
const BARE = { level: 1, ram: 1, cores: 1 };

/** How much of the invite total for `field` the units still miss. */
function inviteGap(units, field) {
  let total = 0;
  for (const unit of units) {
    total += unit.to[field];
  }
  return Math.max(0, INVITE[field] - total);
}

/** The cheapest way to the invite totals with `extra` new units: { us, cost }, cost Infinity when it never gets there. */
function planInvite(fleet, servers, mults, extra) {
  const fresh = [];
  for (let i = 0; i < extra; i++) {
    fresh.push({ nodeIndex: "new", from: BARE, to: { ...BARE } });
  }
  const owned = fleet.map((unit) => ({ nodeIndex: unit.nodeIndex, from: unit, to: { level: unit.level, ram: unit.ram, cores: unit.cores } }));
  const units = [...owned, ...fresh];
  let cost = 0;
  for (let i = 0; i < fresh.length; i++) {
    cost += unitCost(servers, fleet.length + i, mults.buy);
  }
  for (;;) {
    const steps = [];
    for (const unit of units) {
      const choices = [
        ["level", "level", unit.to.level + 1, 1],
        ["ram", "ram", unit.to.ram * 2, unit.to.ram],
        ["core", "cores", unit.to.cores + 1, 1],
      ];
      for (const [op, key, next, adds] of choices) {
        let opMult = 1;
        if (mults[op] !== null && mults[op] !== undefined) {
          opMult = mults[op];
        }
        const price = stepCost(
          servers,
          op,
          unit.to[key],
          1,
          opMult,
        );
        steps.push({
          unitRow: unit,
          key,
          next,
          stepPrice: price,
          closes: Math.min(adds, inviteGap(units, key)),
        });
      }
    }
    const useful = steps.filter((step) => step.closes > 0 && isFiniteNumber(step.stepPrice));
    useful.sort((first, second) => first.stepPrice / first.closes - second.stepPrice / second.closes);
    const best = useful[0];
    if (!best) {
      break;
    }
    cost += best.stepPrice;
    best.unitRow.to[best.key] = best.next;
  }
  const short = Object.keys(INVITE).some((field) => inviteGap(units, field) > 0);
  if (short) {
    return { unitList: units, cost: Infinity };
  }
  return { unitList: units, cost };
}

/** The one want that closes the invite's gaps at the least cost, none once the fleet meets the totals. For each count of new
 * units up to the RAM asked (one more never pays): the units, then each time the cheapest step for a unit of gap closed (a
 * level, a GB, a core) on any unit; the cheapest count wins. Nodes: about $0.2m at mult 1. Servers price a unit high (about
 * $140m from none), and a gift server (BN9, SF9.3) meets the levels and cores: RAM alone is left. */
export function inviteWants(fleet, servers, mults) {
  const plans = [];
  for (let extra = 0; extra < INVITE.ram + 1; extra++) {
    plans.push(planInvite(
      fleet,
      servers,
      mults,
      extra,
    ));
  }
  plans.sort((first, second) => first.cost - second.cost);
  const best = plans[0];
  const buys = [];
  for (const unit of best.unitList) {
    if (unit.nodeIndex === "new") {
      buys.push({ operationName: "node" });
      buys.push(...upgradeRows(unit.from, unit.to, "new"));
    } else {
      buys.push(...upgradeRows(unit.from, unit.to, unit.nodeIndex));
    }
  }
  if (buys.length > 0 && isFiniteNumber(best.cost)) {
    const want = {
      what: "upgrade",
      target: "invite:Netburners",
      cost: best.cost,
      gain: 0,
      buys,
    };
    return [want];
  }
  return [];
}
