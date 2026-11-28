// plan/hgw/exp.js: which verb on which server pays the most hacking exp per GB-second.
// Used by the exp lend (opener and level bars). Exp per thread is
// (3 + 0.3 baseSec) x mults (Hacking.ts:30-37); a script hack pays it on success and a
// quarter on failure or on $0 (NetscriptHelpers.tsx:563-603); grow and weaken pay it in
// full. Times: hack T/4, grow 0.8 T, weaken T (Hacking.ts:61-95). Each verb is priced
// with the weaken threads that repair the security it adds, so the rate holds wave after
// wave. Pure: hosts come in with weakenMs read by the lobe at current security, and rateMs
// at min security: the price uses rateMs (and the hack chance at securityFloor), so the waves' own security moves do not
// move the price.
// Gotcha: grow on a full server fortifies nothing (no cycles used), so it beats weaken;
// hack and grow skip `busy` hosts (a batch prey must not be drained or grown by exp).
// A hack/grow wave holds its GB for the verb plus `waveGapMs` (the lobe's landing grace and
// tick) before the next goes out; a hack wave pays full exp only up to the first process
// big enough to empty the prey, the rest land on $0 and pay a quarter.

import { hackChance, hackPercent, GROW_FORTIFY_AMOUNT, SERVER_FORTIFY_AMOUNT, SERVER_WEAKEN_AMOUNT } from "/plan/hgw/formulas.js";
import { numberOrZero, valueOrIfFalsy, valueOrIfMissing } from "/core/helpers.js";

// every HGW worker's GB, by its use (xg: worker/xpg.js, xh: worker/xph.js)
export const EXP_GB = {
  hk: 1.75,
  gr: 1.8,
  wk: 1.8,
  xp: 1.75,
  xg: 1.75,
  xh: 1.7,
  sh: 4.0,
  ch: 2.0,
};

/** Exp one thread of any verb pays on a server with this baseSec, with player and node mults. */
export function expPerThread(baseSec, expMult = 1, nodeExpGain = 1) {
  return (3 + 0.3 * numberOrZero(baseSec)) * valueOrIfFalsy(Number(expMult), 1) * valueOrIfMissing(nodeExpGain, 1);
}

/**
 * One verb on one host: {verb, host, perGbS, repair, gbPerThread, threadS}.
 * perGbS = exp per GB-second of the verb plus its repair weakens; repair = weaken threads
 * per verb thread; `gbPerThread` counts the repair share too.
 */
export function verbRate(verb, server, ctx) {
  const weakenSeconds = Number(valueOrIfFalsy(server.rateMs, server.weakenMs)) / 1000;
  if (!(weakenSeconds > 0)) {
    return null;
  }
  const expEach = expPerThread(server.securityBase, ctx.expMult, ctx.nodeExpGain);
  const weakenAmount = SERVER_WEAKEN_AMOUNT * valueOrIfMissing(ctx.weakenRate, 1);
  let exp = expEach;
  let verbSeconds = weakenSeconds;
  let gb = EXP_GB.xp;
  let repair = 0;
  const gap = numberOrZero(ctx.waveGapMs) / 1000;
  if (verb === "hack") {
    if (!(server.hackingNeeded <= ctx.level) || server.busy) {
      return null;
    }
    const security = valueOrIfMissing(server.securityFloor, server.securityNow);
    const chance = hackChance(
      security,
      server.hackingNeeded,
      ctx.level,
      valueOrIfMissing(ctx.chanceMult, 1),
      valueOrIfMissing(ctx.intelligence, 0),
    );
    // pieces fill largest first: one of n1 threads with n1 x percent >= 1 takes all the money,
    // every later piece hacks $0 (NetscriptHelpers.tsx:586); n1 below that leaves money for all
    const percent = hackPercent(
      security,
      server.hackingNeeded,
      ctx.level,
      valueOrIfMissing(ctx.moneyMult, 1),
      valueOrIfMissing(ctx.nodeHackMoney, 1),
    );
    const firstPieceThreads = Math.floor(numberOrZero(ctx.pieceGb) / EXP_GB.hk);
    let fullShare = 1;
    if (percent > 0 && firstPieceThreads * percent >= 1) {
      fullShare = firstPieceThreads / Math.max(firstPieceThreads, valueOrIfFalsy(Number(ctx.threads), Infinity));
    }
    if (server.money > 0) {
      exp = chance * (fullShare * expEach + ((1 - fullShare) * expEach) / 4) + ((1 - chance) * expEach) / 4;
    } else {
      exp = expEach / 4;
    }
    verbSeconds = weakenSeconds / 4;
    gb = EXP_GB.hk;
    // a success fortifies 0.002 x min(threads, ceil(1/percent)) per process, $0 drained or not (NetscriptHelpers.tsx:569, 613)
    let fortifyShare = 1;
    if (percent > 0 && firstPieceThreads > 0) {
      fortifyShare = Math.min(1, Math.ceil(1 / percent) / firstPieceThreads);
    }
    repair = (chance * SERVER_FORTIFY_AMOUNT * fortifyShare) / weakenAmount;
  } else if (verb === "grow") {
    if (server.busy) {
      return null;
    }
    verbSeconds = 0.8 * weakenSeconds;
    gb = EXP_GB.gr;
    if (server.money < server.moneyMax) {
      repair = GROW_FORTIFY_AMOUNT / weakenAmount;
    }
    else {
      repair = 0;
    }
  } else if (verb === "growLoop") {
    // a looping grow (worker/xpg.js) on a full prey at min security: no money moves, so no fortify and no
    // repair (ServerHelpers.ts processSingleServerGrowth), and no wave gap: 1.25x the weaken loop
    if (server.busy) {
      return null;
    }
    if (!(server.moneyMax > 0)) {
      return null;
    }
    if (!(server.money >= server.moneyMax)) {
      return null;
    }
    if (!(valueOrIfMissing(server.securityNow, server.securityFloor) <= valueOrIfMissing(server.securityFloor, 0) + 1)) {
      return null;
    }
    verbSeconds = 0.8 * weakenSeconds;
    gb = EXP_GB.xg;
  } else if (verb !== "weaken") {
    return null;
  }
  let waitSeconds = gap;
  if (verb === "weaken" || verb === "growLoop") {
    waitSeconds = 0;
  }
  const gbSeconds = gb * (verbSeconds + waitSeconds) + repair * EXP_GB.wk * weakenSeconds;
  const perGbS = (exp + repair * expEach) / gbSeconds;
  return {
    verb,
    host: server.host,
    perGbS,
    repair,
    gbPerThread: gb + repair * EXP_GB.wk,
    threadS: verbSeconds,
  };
}

/**
 * expPlan({level, hosts, mults, nodeMults, gb, verb, target}) ->
 * {verb, target, threads, repair, expPerS, perGbS (exp per GB-second), why} or null.
 * hosts: [{host, hackingNeeded, securityBase, securityNow, securityFloor, money, moneyMax, weakenMs, rateMs, busy}]; verb "auto" or a
 * fixed one; target null or a fixed host; waveGapMs = idle time between waves; pieceGb =
 * the largest host block a wave piece takes. threads = verb threads that `gb` holds with
 * their repair; `repair` = repair weaken threads to send beside them.
 */
export const KEEP_BAND = 0.03; // a switch must gain 3% exp per GB-second
const PUSH_BAND = 0.05; // a push host's flagged verb wins within 5% of the best (its forecast points are free)
const PUSH_VERB = { L: "grow", S: "hack" };
const LOT_SLACK = 0.25; // security this far over the min (three hash lots on joesguns, 1% of its op time) earns the loop prey a weaken pass

// Hosts in name order.
function byHostName(first, second) {
  if (first.host < second.host) {
    return -1;
  }
  return 1;
}

export function expPlan(input) {
  const mults = valueOrIfFalsy(input.mults, {});
  const node = valueOrIfFalsy(input.nodeMults, {});
  const ctx = {
    level: valueOrIfFalsy(Number(input.level), 1),
    expMult: valueOrIfMissing(mults.hackingExp, 1),
    chanceMult: valueOrIfMissing(mults.hackingChance, 1),
    intelligence: valueOrIfMissing(input.intelligence, 0),
    nodeExpGain: valueOrIfMissing(node.HackExpGain, 1),
    weakenRate: valueOrIfMissing(node.ServerWeakenRate, 1),
    moneyMult: valueOrIfMissing(mults.hackingMoney, 1),
    nodeHackMoney: valueOrIfMissing(node.ScriptHackMoney, 1),
    waveGapMs: numberOrZero(input.waveGapMs),
    pieceGb: numberOrZero(input.pieceGb),
    threads: numberOrZero(input.ramGigabytes) / EXP_GB.hk, // 0 = size unknown: priced as a big wave
  };
  let verbs;
  if (!input.verb || input.verb === "auto") {
    verbs = ["hack", "grow", "growLoop", "weaken"];
  }
  else {
    verbs = [input.verb];
  }
  // avoid: a live push's hosts (lobe/hgw.js); a fixed target there falls back to the best other host
  let avoid = new Set();
  if (input.avoid instanceof Set) {
    avoid = input.avoid;
  }
  let target = input.target;
  if (avoid.has(input.target)) {
    target = null;
  }
  const hosts = valueOrIfFalsy(input.hosts, []).filter((server) => !avoid.has(server.host) && (!target || server.host === target));
  hosts.sort(byHostName);
  let best = null;
  let weakenBest = null;
  let kept = null;
  let pushBest = null;
  // host -> "L"/"S" (the HGW lobe's ctx.push)
  function pushSideOf(host) {
    if (input.push instanceof Map) {
      return input.push.get(host);
    }
    return null;
  }
  for (const server of hosts) {
    // A fixed target is the brain's word: it stands even on a busy host.
    let checked = server;
    if (target) {
      checked = { ...server, busy: false };
    }
    for (const verb of verbs) {
      // a hash lot lowers the min and leaves the security where it was (Server.ts changeMinimumSecurity), and worker/xpg.js never
      // weakens: the loop is priced at the min it could have, and a pick over it sends one weaken pass first (else the lots buy nothing)
      const overMin = verb === "growLoop" && verbs.includes("weaken") && checked.securityNow > valueOrIfMissing(checked.securityFloor, checked.securityNow) + LOT_SLACK;
      let priced = checked;
      if (overMin) {
        priced = { ...checked, securityNow: checked.securityFloor };
      }
      const rate = verbRate(verb, priced, ctx);
      if (!rate || !(rate.perGbS > 0)) {
        continue;
      }
      if (overMin) {
        rate.pass = verbRate("weaken", checked, ctx);
      }
      if (!best || rate.perGbS > best.perGbS + 1e-15) {
        best = rate;
      }
      if (PUSH_VERB[pushSideOf(server.host)] === verb && (!pushBest || rate.perGbS > pushBest.perGbS)) {
        pushBest = rate;
      }
      if (input.lastExpPlan && verb === input.lastExpPlan.verb && server.host === input.lastExpPlan.target) {
        kept = rate;
      }
      if (verb === "weaken" && (!weakenBest || rate.perGbS > weakenBest.perGbS)) {
        weakenBest = rate;
      }
    }
  }
  if (!best) {
    return null;
  }
  // the running pick stays within keepBand of the best: two near-equal targets swapped every wave;
  // a pick whose host left this tick's list stands on its own last rate
  let prevRate = input.lastExpPlan;
  if (input.lastExpPlan) {
    prevRate = input.lastExpPlan.rate;
  }
  // only when its host left the list: a host still listed but refused this tick (a grow loop's prey went busy) is no pick
  if (!kept && prevRate && verbs.includes(prevRate.verb) && (!target || target === prevRate.host) && !avoid.has(prevRate.host)) {
    if (Number(prevRate.gbPerThread) > 0 && !hosts.some((server) => server.host === prevRate.host)) {
      kept = prevRate;
    }
  }
  if (kept && kept.perGbS >= best.perGbS * (1 - KEEP_BAND)) {
    best = kept;
  }
  if (pushBest && pushBest.perGbS >= best.perGbS * (1 - PUSH_BAND)) {
    best = pushBest; // spare.js sendWave flags it
  }
  if (best.pass) {
    best = best.pass;
  }
  const gb = Math.max(0, numberOrZero(input.ramGigabytes));
  let verbGb;
  if (best.verb === "hack") {
    verbGb = EXP_GB.hk;
  }
  else if (best.verb === "grow") {
    verbGb = EXP_GB.gr;
  }
  else {
    verbGb = EXP_GB.xp;
  }
  let threads = Math.floor(gb / best.gbPerThread);
  while (threads > 0 && threads * verbGb + Math.ceil(threads * best.repair - 1e-9) * EXP_GB.wk > gb + 1e-9) {
    threads -= 1;
  }
  const repair = Math.ceil(threads * best.repair - 1e-9);
  let weakenPerGbS = "none";
  if (weakenBest) {
    weakenPerGbS = weakenBest.perGbS.toExponential(3);
  }
  return {
    verb: best.verb,
    target: best.host,
    threads,
    repair,
    perGbS: best.perGbS,
    expPerS: best.perGbS * gb,
    rate: best,
    why: { perGbS: best.perGbS.toExponential(3), weakenPerGbS, level: ctx.level },
  };
}
