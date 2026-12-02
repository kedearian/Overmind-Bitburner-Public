// plan/hgw/hackloop.js: the hack loop exp farm: looping hacks on reseeded prey.
// A successful script hack pays the full exp x threads in a quarter of the weaken time, and a quarter only when it
// drains $0 (NetscriptHelpers.tsx:629-653); a 1-thread grow on a $0 prey adds $1 first (Server/formulas/grow.ts:46), so the
// next hack drains > 0 and pays in full; a hack's fortify is 0.002 x min(threads, ceil(1/percent)) (:613), flat in threads.
// Shape: ONE hack loop (worker/xph.js, one host block) a prey, the best prey first: two loops on one prey land at random
// phases and the second finds $0 (slot-locking them loses ~45% to security drift, tools/test-hgw-hackloop.mjs).
// Each prey gets RESEED_COUNT 1-thread grows (worker/xpg.js; one when the loop leaves money: n x percent < 1) and the weakens
// (worker/xp.js) that hold its security; GB past the prey list grows fat on the top prey (its reseed too) with its hold.
// Off: an ask with a fixed verb gets expPlan (plan/hgw/exp.js) untouched. The lobe imports expPlan from here.
// Static RAM: 0 GB (pure).

import { expPlan as basePlan, expPerThread, EXP_GB, KEEP_BAND } from "/plan/hgw/exp.js";
import { hackChance, hackPercent, hackFortify, GROW_FORTIFY_AMOUNT, SERVER_WEAKEN_AMOUNT } from "/plan/hgw/formulas.js";
import { numberOrZero, valueOrIfFalsy, valueOrIfMissing } from "/core/helpers.js";

export const HACK_LOOP_GB = EXP_GB.xh; // worker/xph.js: base 1.6 + hack 0.1
export const RESEED_COUNT = 8; // 1-thread grows a draining loop: a hack finds no reseed (1 - 1/3.2)^8 = 5% of the time
const HOLD_X = 1.1; // weaken threads over the fortify they repair
const FAT_HOLDS = 256; // the weaken processes that hold the fat, however large it is (tools/test-hgw-hackloop.mjs 2b)

/** The player and node figures the loop maths reads, with their defaults. */
function contextOf(input) {
  const mults = valueOrIfFalsy(input.mults, {});
  const node = valueOrIfFalsy(input.nodeMults, {});
  return {
    level: valueOrIfFalsy(Number(input.level), 1),
    expMult: valueOrIfMissing(mults.hackingExp, 1),
    chanceMult: valueOrIfMissing(mults.hackingChance, 1),
    intelligence: valueOrIfMissing(input.intelligence, 0),
    nodeExpGain: valueOrIfMissing(node.HackExpGain, 1),
    weakenRate: valueOrIfMissing(node.ServerWeakenRate, 1),
    moneyMult: valueOrIfMissing(mults.hackingMoney, 1),
    nodeHackMoney: valueOrIfMissing(node.ScriptHackMoney, 1),
  };
}

/** One prey's hack loop in `budget` GB: {host, perGbS, expPerS, used, threads, reseeds, repair, moneyLeftFraction, chance, xh, xr, xw, weakenProcessGb, growLoopMs, weakenLoopMs} or null. */
export function hackLoopRate(server, ctx, budget) {
  const weakenSeconds = Number(valueOrIfFalsy(server.rateMs, server.weakenMs)) / 1000;
  if (!(weakenSeconds > 0) || !(server.hackingNeeded <= ctx.level) || server.busy || !(server.moneyMax > 0)) {
    return null;
  }
  const security = valueOrIfMissing(server.securityFloor, server.securityNow);
  const chance = hackChance(
    security,
    server.hackingNeeded,
    ctx.level,
    ctx.chanceMult,
    ctx.intelligence,
  );
  const percent = hackPercent(
    security,
    server.hackingNeeded,
    ctx.level,
    ctx.moneyMult,
    ctx.nodeHackMoney,
  );
  if (!(chance > 0) || !(percent > 0)) {
    return null;
  }
  const expEach = expPerThread(server.securityBase, ctx.expMult, ctx.nodeExpGain);
  const weakenAmount = SERVER_WEAKEN_AMOUNT * ctx.weakenRate;
  let threads = budget / HACK_LOOP_GB;
  let reseeds = RESEED_COUNT;
  let repair = 0;
  for (let i = 0; i < 6; i += 1) {
    // a loop that leaves money needs no reseed: one grow keeps the prey off $0
    if (threads * percent >= 1) {
      reseeds = RESEED_COUNT;
    }
    else {
      reseeds = 1;
    }
    // fortify a second: chance of the landings each T/4; a 1-thread grow on short money fortifies 0.004 (ServerHelpers.ts:209-213)
    const hackPart = (chance * hackFortify(threads, percent)) / (weakenSeconds / 4);
    const growPart = (reseeds * GROW_FORTIFY_AMOUNT) / (0.8 * weakenSeconds);
    repair = Math.ceil((HOLD_X * weakenSeconds * (hackPart + growPart)) / weakenAmount);
    threads = Math.max(0, (budget - EXP_GB.xp * (reseeds + repair)) / HACK_LOOP_GB);
  }
  threads = Math.floor(threads);
  if (threads < 1) {
    return null;
  }
  // money left, or a reseed landed in the last hack time (a grow takes 3.2 of them)
  let moneyLeft;
  if (threads * percent < 1) {
    moneyLeft = 1;
  }
  else {
    moneyLeft = 1 - (1 - 1 / 3.2) ** reseeds;
  }
  // a landing's pay over exp x threads (a failure: a quarter, no drain)
  const each = chance * (moneyLeft + (1 - moneyLeft) / 4) + (1 - chance) / 4;
  const used = threads * HACK_LOOP_GB + EXP_GB.xp * (reseeds + repair);
  const expPerS = (threads * expEach * each) / (weakenSeconds / 4) + (reseeds * expEach) / (0.8 * weakenSeconds) + (repair * expEach) / weakenSeconds;
  return {
    host: server.host,
    perGbS: expPerS / used,
    expPerS,
    used,
    threads,
    reseeds,
    repair,
    moneyLeftFraction: moneyLeft,
    chance,
    expPerThread: expEach,
    weakenSeconds: weakenSeconds,
    xh: threads * HACK_LOOP_GB,
    xr: reseeds * EXP_GB.xg,
    xw: repair * EXP_GB.xp,
    weakenProcessGb: Math.max(1, Math.ceil(repair / 4)) * EXP_GB.xp,
    growLoopMs: 0.8 * weakenSeconds * 1000,
    weakenLoopMs: weakenSeconds * 1000,
  };
}

/** expPlan(input) as plan/hgw/exp.js; with the verb on auto, the hack loops win when they pay more in all. */
export function expPlan(input) {
  const base = basePlan(input);
  if (!input || (input.verb && input.verb !== "auto")) {
    return base;
  }
  const loop = hackLoopPlan(input, base);
  const gb = Math.max(0, numberOrZero(input.ramGigabytes));
  if (!loop) {
    return base;
  }
  if (!base) {
    return loop;
  }
  let loopWins;
  if (gb > 0) {
    loopWins = loop.perGbS * loop.split.ramGigabytes > base.perGbS * gb;
  }
  else {
    loopWins = loop.perGbS > base.perGbS;
  }
  if (loopWins) {
    return loop;
  }
  return base;
}

/** Best rate first; equal rates by host name. */
function byRateThenName(first, second) {
  const byRate = second[1].perGbS - first[1].perGbS;
  if (byRate) {
    return byRate;
  }
  if (first[0].host < second[0].host) {
    return -1;
  }
  return 1;
}

/** The hack loop plan for the ask, priced, whatever it earns against `base` (expPlan compares). */
export function hackLoopPlan(input, base = null) {
  // blocks: each host's block a loop can take now, largest first (lobe/hgw.js): a loop is one process on one host, so the
  // i-th prey gets the i-th block and the rest grows fat.
  // Without it every prey gets blockGb, else the largest host block (pieceGb)
  let blocks = null;
  if (Array.isArray(input.blocks)) {
    blocks = input.blocks.map((block) => numberOrZero(block));
  }
  const ctx = contextOf(input);
  const gb = Math.max(0, numberOrZero(input.ramGigabytes));
  let piece;
  if (blocks) {
    piece = valueOrIfFalsy(blocks[0], 0);
  }
  else if (input.blockGb !== undefined && input.blockGb !== null) {
    piece = input.blockGb;
  }
  else if (Number(input.pieceGb) > 0) {
    piece = Number(input.pieceGb);
  }
  else {
    piece = valueOrIfFalsy(gb, 1024);
  }
  const totalGb = valueOrIfFalsy(gb, piece);
  // never a pushed stock's host: a loop holds its money at ~$0; a fixed target (the lot pin) stands alone
  function skipHost(name) {
    if (input.avoid instanceof Set && input.avoid.has(name)) {
      return true;
    }
    if (input.push instanceof Map && input.push.has(name)) {
      return true;
    }
    if (input.target && name !== input.target) {
      return true;
    }
    return false;
  }
  const hosts = valueOrIfFalsy(input.hosts, []).filter((server) => !skipHost(server.host));
  const scored = hosts.map((server) => [server, hackLoopRate(server, ctx, Math.min(piece, totalGb))]);
  const rank = scored.filter((pair) => pair[1]);
  rank.sort(byRateThenName);
  if (!rank.length) {
    return null;
  }
  let prevTop = -1;
  if (input.lastExpPlan && input.lastExpPlan.verb === "hackLoop") {
    prevTop = rank.findIndex((pair) => pair[0].host === input.lastExpPlan.target);
  }
  if (prevTop > 0 && rank[prevTop][1].perGbS >= rank[0][1].perGbS * (1 - KEEP_BAND)) {
    const moved = rank.splice(prevTop, 1);
    rank.unshift(...moved);
  }
  const prey = [];
  let left = totalGb;
  for (const [server] of rank) {
    let rate = null;
    if (left >= HACK_LOOP_GB + 2 * EXP_GB.xp) {
      let block = piece;
      if (blocks) {
        block = valueOrIfFalsy(blocks[prey.length], 0);
      }
      rate = hackLoopRate(server, ctx, Math.min(block, left));
    }
    if (rate) {
      prey.push(rate);
      left -= rate.used;
    }
  }
  if (!prey.length) {
    return null;
  }
  // the rest grows fat on the top prey: full exp a grow thread, 0.004 fortify a thread (its money moves every hack), held by weakens
  const top = prey[0];
  const weakenAmount = SERVER_WEAKEN_AMOUNT * ctx.weakenRate;
  const weakensPerGrow = (HOLD_X * GROW_FORTIFY_AMOUNT) / 0.8 / weakenAmount;
  const fat = Math.floor(left / (EXP_GB.xg * (1 + weakensPerGrow)));
  const fatW = Math.ceil(fat * weakensPerGrow);
  let preyUsed = 0;
  let preyExp = 0;
  let preyThreads = 0;
  let preyRepair = 0;
  for (const loop of prey) {
    preyUsed += loop.used;
    preyExp += loop.expPerS;
    preyThreads += loop.threads;
    preyRepair += loop.repair;
  }
  const used = preyUsed + (fat + fatW) * EXP_GB.xg;
  const expPerS = preyExp + (fat * top.expPerThread) / (0.8 * top.weakenSeconds) + (fatW * top.expPerThread) / top.weakenSeconds;
  const perGbS = expPerS / used;
  // the top prey's hold pieces are sized by the fat they hold: at the prey's own piece (a quarter of its own hold, about 19 GB)
  // a PB of fat would be about 5,800 weaken processes outside the process budget
  const fatProc = Math.max(top.weakenProcessGb, Math.ceil(fatW / FAT_HOLDS) * EXP_GB.xp);
  const splitPrey = prey.map((loop, i) => {
    let fatGb = 0;
    let fatWeakenGb = 0;
    let weakenProc = loop.weakenProcessGb;
    if (i === 0) {
      fatGb = fat * EXP_GB.xg;
      fatWeakenGb = fatW * EXP_GB.xp;
      weakenProc = fatProc;
    }
    return {
      host: loop.host,
      xh: loop.xh,
      xr: loop.xr,
      fatGrowGb: fatGb,
      xw: loop.xw + fatWeakenGb,
      weakenProcessGb: weakenProc,
      growLoopMs: loop.growLoopMs,
      weakenLoopMs: loop.weakenLoopMs,
    };
  });
  const split = { ramGigabytes: used, prey: splitPrey };
  let basePerGbS = "none";
  if (base) {
    basePerGbS = base.perGbS.toExponential(3);
  }
  return {
    verb: "hackLoop",
    target: top.host,
    threads: preyThreads,
    repair: preyRepair + fatW,
    perGbS,
    expPerS: perGbS * gb,
    rate: {
      verb: "hackLoop",
      host: top.host,
      perGbS,
      prey,
      fatGrowGb: fat,
      fatWeakenThreads: fatW,
    },
    split,
    why: {
      perGbS: perGbS.toExponential(3),
      basePerGbS,
      level: ctx.level,
      prey: prey.length,
      fatGb: Math.round(fat * EXP_GB.xg),
    },
  };
}
