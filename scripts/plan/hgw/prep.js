// plan/hgw/prep.js: prep and top-up waves, which preys may prep, landing times, desync,
// slow-wave replacement and the level-rate marks.
// A prep holds RAM a whole weaken time at the prey's current security, and goes only when it
// pays back against the ready set. One rule each: prep payback, level wait and wave replace.
// Gotchas: pure, no ns; `now` comes in.

import { SERVER_FORTIFY_AMOUNT, GROW_FORTIFY_AMOUNT, weakenPerThread, growFortify } from "/plan/hgw/formulas.js";
import { expForSkill } from "/core/formulas.js";
import { allocateShadow, shadowSurplus } from "/plan/hgw/alloc.js";
import { numberOrZero, valueOrIfFalsy } from "/core/helpers.js";


// The node's weaken rate when the model has a node, else the missing node itself.
function nodeWeakenRateOf(model) {
  if (model.node) {
    return model.node.weakenRate;
  }
  return model.node;
}

/** Under this share of max, money read after a grow landed is drift, not the dip. */
export const FULL_PHASE_FLOOR = 0.9;

/**
 * A corrective grow for a target that is already batching.
 *
 * Repairs only money, only while batching, and only when the shortfall is real.
 * The trigger is the envelope of batches in flight: money under `1 - dipF * (1 + 2 * margin)` of max, where
 * `opts.dipFraction` is the largest hack fraction in flight and `opts.dipMargin` its margin. desyncReason's floor is
 * 0.9 of this, so a top-up gets a 10% band to fix drift before a drain fires.
 * Wide shapes (past f 0.83) have no envelope. There `opts.phase` (moneyPhase) decides: in the "full" phase money
 * under FULL_PHASE_FLOOR of max is drift, whatever the shape. `by` names the mark that fired.
 *
 * The grow is sized to reach `moneyFloor` of max. `committed` is what prep waves in flight will do; if
 * `committed.moneyTo` already reaches the mark, a fix is on its way and no second one goes out. `moneyAfter`
 * is the grow's start money, as dispatchPrep reads it.
 *
 * Security is left alone: batches carry their own weakens. Only the grow's own fortify is paid for.
 *
 * Returns null when nothing needs doing.
 */
export function planTopUp(model, engine, state, committed, opts) {
  const cores = valueOrIfFalsy(opts.cores, 1);
  const want = model.moneyMax * Math.min(1, opts.moneyFloor);
  const dipF = Math.max(0, numberOrZero(opts.dipFraction));
  const dipMargin = Math.max(0, numberOrZero(opts.dipMargin));
  const envelope = model.moneyMax * Math.max(0, 1 - dipF * (1 + 2 * dipMargin));
  const envelopeMark = Math.min(want, envelope);
  let fullMark = 0;
  if (opts.phase === "full") {
    fullMark = Math.min(want, model.moneyMax * FULL_PHASE_FLOOR);
  }
  if (!(state.money < Math.max(envelopeMark, fullMark))) {
    return null;
  }
  if (Number(valueOrIfFalsy(committed, {}).moneyTo) >= want) {
    return null;
  }

  const growCount = Math.ceil(engine.growThreads(
    state.security,
    state.money,
    want,
    cores,
  ));
  if (!Number.isFinite(growCount) || growCount < 1) {
    return null;
  }

  const weakenEach = weakenPerThread(cores, nodeWeakenRateOf(model));
  const secondWeaken = Math.max(1, Math.ceil(growFortify(growCount) / weakenEach));
  let firedBy = "phase";
  if (state.money < envelopeMark) {
    firedBy = "envelope";
  }
  return {
    w1: 0,
    g: growCount,
    w2: secondWeaken,
    securityAfter: state.security,
    moneyAfter: state.money,
    by: firedBy,
  };
}

/**
 * Where a batching prey's money sits in its window, from the ledger.
 *
 * "dip" while some batch's hack has landed and its grow has not (`anchor` to `growAt`,
 * `slackMs` wider on both sides for the game's lag), "full" otherwise: every landed hack
 * has had its grow, so money should read max until the next hack. A batch with no
 * `growAt` counts as dipped until its end, the answer that fires nothing. Prep waves are
 * ignored; their grow is the fix itself.
 */
export function moneyPhase(inflight, now, slackMs = 0) {
  const slack = Math.max(0, numberOrZero(slackMs));
  for (const entry of valueOrIfFalsy(inflight, [])) {
    if (!entry || entry.kind !== "batch") {
      continue;
    }
    if (!(entry.anchor - slack <= now)) {
      continue;
    }
    let growAt = entry.end;
    if (Number.isFinite(entry.growAt)) {
      growAt = entry.growAt;
    }
    if (now < growAt + slack) {
      return "dip";
    }
  }
  return "full";
}

/**
 * Thread counts to bring a target back to minimum security and maximum money.
 *
 * The grow lands between the two weakens, so it's sized at minimum security and the
 * second weaken clears only what the grow added. Effects already in flight are
 * subtracted first.
 */
export function planPrep(model, engine, state, committed, opts) {
  const cores = valueOrIfFalsy(opts.cores, 1);
  const weakenEach = weakenPerThread(cores, nodeWeakenRateOf(model));
  const secAfter = Math.max(model.minSecurity, state.security - valueOrIfFalsy(committed.securityDrop, 0));
  const excess = secAfter - model.minSecurity;
  let firstWeaken = 0;
  if (excess > opts.securitySlack) {
    firstWeaken = Math.ceil(excess / weakenEach);
  }

  const moneyAfter = Math.min(model.moneyMax, Math.max(state.money, valueOrIfFalsy(committed.moneyTo, 0)));
  let growCount = 0;
  let secondWeaken = 0;
  if (moneyAfter < model.moneyMax * opts.moneyFloor) {
    growCount = Math.max(1, Math.ceil(engine.growThreads(
      model.minSecurity,
      moneyAfter,
      model.moneyMax,
      cores,
    )));
    if (!Number.isFinite(growCount)) {
      growCount = 0;
    } else {
      secondWeaken = Math.max(1, Math.ceil(growFortify(growCount) / weakenEach));
    }
  }
  return {
    w1: firstWeaken,
    g: growCount,
    w2: secondWeaken,
    securityAfter: secAfter,
    moneyAfter,
  };
}

// ---- which targets may prep, priced against the ready set ------------------------------

/**
 * Which targets that are not ready may prep, and the one cap on what their waves hold.
 * One cap keeps the preps of any one target from holding the pool a ready target needs.
 * Four rules:
 *  1. Lead. While nothing is ready or producing, the lead (pays soonest, the lobe picks) preps with the whole pool.
 *     Once anything is ready or produces, there is no lead.
 *  2. Level. Duration is fixed at start and ~ 1 / (level + 50). With L the level, r levels a minute and T0 the
 *     wave's minutes (landMs), when r * T0 > L + 50 a later wave lands sooner: denied "level". It clears itself
 *     as the climb slows. No rate never fires it.
 *  3. Price. gain = surplus * max(0, horizonMs - warmupMs) / 1000, surplus = shadowSurplus of the menu at the
 *     allocator's lambda/mu; cost = lambda * prepGb * landMs / 1000 + mu * prepProcs * landMs / 1000. Sent when
 *     gain > cost. With nothing ready the lead's menu prices the pool.
 *  4. Cap. While anything is ready or producing, or a lead preps, the waves of every non-ready target except the
 *     lead hold at most shareMax of the pool, or the batch RAM the ready set's plans leave idle (`idleGb`, plus
 *     what the waves already hold) when that is more. Idle RAM also costs a wave nothing in rule 3.
 *
 * A `priority` target (the keeper, the hash block's, a pushed host) and the lead skip 2 and 3.
 * Both 2 and 3 denying reports "level", the one that clears itself.
 *
 * input: { candidates: [{ key, ready, plan, shapes, warmupMs, prepGb, prepProcs, landMs, heldPrepGb, lead, priority }],
 *   capacityGb, procs, lambda, mu, horizonMs, shareMax, anyProducing, level, levelsPerMinute, idleGb }. `shadow` and
 *   `choice` (ranked inputs) are tolerated and ignored: shadow pricing always.
 * Returns { roles: Map key -> { role, gain, cost, surplus, windowMs, landMs, reason, prepGb }, lead, capOn, capGb,
 *   heldGb, price, priceProcs, idleGb, demand (prepDemand on idleGb), level, levelsPerMinute }.
 *   role: "lead" | "priority" | "priced" | "denied"; reason: "level" | "window" | "no-gain" | "cost".
 */
export function planPrepRoles(input) {
  const capacityGb = Math.max(0, numberOrZero(input.capacityGb));
  let list = [];
  if (Array.isArray(input.candidates)) {
    list = input.candidates;
  }
  const readySet = list.filter((candidate) => candidate.ready && candidate.plan && candidate.plan.income > 0);
  const anyProducing = Boolean(input.anyProducing);
  let lead = null;
  if (!anyProducing && !readySet.length) {
    lead = valueOrIfFalsy(list.find((candidate) => candidate.lead && !candidate.ready), null);
  }
  const capOn = anyProducing || readySet.length > 0 || Boolean(lead);

  let price = Math.max(0, numberOrZero(input.gbShadowPrice));
  let priceProcs = Math.max(0, numberOrZero(input.processShadowPrice));
  const idleGb = Math.min(capacityGb, Math.max(0, numberOrZero(input.idleGb)));
  if (!readySet.length && lead && Array.isArray(lead.shapes) && lead.shapes.length) {
    const leadEntry = { key: lead.key, keep: false, shapes: lead.shapes };
    const result = allocateShadow([leadEntry], { ramGigabytes: capacityGb, procs: numberOrZero(input.procs) });
    price = result.gbShadowPrice;
    priceProcs = result.processShadowPrice;
  }

  const horizonMs = Math.max(0, numberOrZero(input.horizonMs));
  const level = Math.max(0, numberOrZero(input.level));
  const levelsPerMinute = Math.max(0, numberOrZero(input.levelsPerMinute));
  const roles = new Map();
  let heldGb = 0;
  for (const candidate of list) {
    if (candidate.ready) {
      continue;
    }
    if (candidate === lead) {
      roles.set(candidate.key, {
        role: "lead",
        gain: 0,
        cost: 0,
        surplus: 0,
        windowMs: 0,
        reason: "",
        prepGb: Math.max(0, numberOrZero(candidate.prepGb)),
      });
      continue;
    }
    heldGb += Math.max(0, numberOrZero(candidate.heldPrepGb));
    if (candidate.priority) {
      roles.set(candidate.key, {
        role: "priority",
        gain: 0,
        cost: 0,
        surplus: 0,
        windowMs: 0,
        reason: "",
        prepGb: Math.max(0, numberOrZero(candidate.prepGb)),
      });
      continue;
    }
    let shapes = [];
    if (Array.isArray(candidate.shapes)) {
      shapes = candidate.shapes;
    }
    const surplus = shadowSurplus(shapes, price, priceProcs);
    const windowMs = Math.max(0, horizonMs - Math.max(0, numberOrZero(candidate.warmupMs)));
    const landSeconds = Math.max(0, numberOrZero(candidate.landMs)) / 1000;
    const gain = surplus * (windowMs / 1000);
    const gbCost = price * Math.max(0, numberOrZero(candidate.prepGb) - idleGb) * landSeconds;
    const cost = gbCost + priceProcs * Math.max(0, numberOrZero(candidate.prepProcs)) * landSeconds;
    const landMs = Math.max(0, numberOrZero(candidate.landMs));
    // A free wave (idle RAM, no short process) that lands inside the horizon goes even if the
    // prey can't be ready before it ends: the horizon is a guess at the next install.
    const pays = gain > cost || (!(cost > 0) && surplus > 0 && landMs < horizonMs);
    const waits = levelsPerMinute > 0 && levelsPerMinute * (landMs / 60000) > level + 50;
    let reason;
    if (waits) {
      reason = "level";
    }
    else if (pays) {
      reason = "";
    }
    else if (!(windowMs > 0)) {
      reason = "window";
    }
    else if (!(surplus > 0)) {
      reason = "no-gain";
    }
    else {
      reason = "cost";
    }
    let role = "denied";
    if (pays && !waits) {
      role = "priced";
    }
    roles.set(candidate.key, {
      role,
      gain,
      cost,
      surplus,
      windowMs,
      landMs,
      reason,
      prepGb: Math.max(0, numberOrZero(candidate.prepGb)),
    });
  }
  const shareMax = Math.min(1, Math.max(0, numberOrZero(input.shareMax)));
  // the cap is read as capGb - heldGb (state.js prepLimitGb), so the idle room is offered on top of what the waves hold
  const capGb = Math.max(shareMax * capacityGb, Math.min(capacityGb, idleGb + heldGb));
  let leadKey = null;
  if (lead) {
    leadKey = lead.key;
  }
  const demand = prepDemand(roles, idleGb);
  return {
    roles,
    lead: leadKey,
    capOn,
    capGb,
    heldGb,
    price,
    priceProcs,
    idleGb,
    demand,
    level,
    levelsPerMinute,
  };
}

/** Value per GB-second of a role's wave: Infinity for lead and priority waves, which always go first. */
function waveValuePerGbS(role) {
  if (role.role !== "priced") {
    return Infinity;
  }
  if (role.landMs > 0) {
    return role.gain / (role.prepGb * (role.landMs / 1000));
  }
  return 0;
}

/**
 * The RAM the prep waves that may go still want, and the GB price they set when it does not fit.
 * Lead and priority waves take `roomGb` first, then priced waves by value per GB-s, which is
 * gain / (prepGb * landMs / 1000), the same terms planPrepRoles prices their cost in. The first
 * priced wave that does not fit prices the GB at its value. All of them fitting prices it at 0.
 * Returns { gb, price }.
 */
export function prepDemand(roles, roomGb) {
  const room = Math.max(0, numberOrZero(roomGb));
  const allRoles = [...valueOrIfFalsy(roles, new Map()).values()];
  const going = allRoles.filter((role) => role.role !== "denied" && role.prepGb > 0);
  const waves = going.map((role) => ({ ramGigabytes: role.prepGb, per: waveValuePerGbS(role) }));
  waves.sort((first, second) => second.per - first.per);
  let gb = 0;
  let price = 0;
  for (const wave of waves) {
    gb += wave.ramGigabytes;
    if (!price && gb > room && Number.isFinite(wave.per)) {
      price = Math.max(0, wave.per);
    }
  }
  return { ramGigabytes: gb, price };
}

// ---- landing schedule ------------------------------------------------------------------

/**
 * When the next batch may land.
 *
 * Completion is natural duration plus additionalMsec, so each leg's delay is landing time
 * minus now minus duration. The anchor is at least one weaken time plus a lead from now
 * (keeps every delay positive) and at least `spacing` after the previous anchor (keeps
 * consecutive batches apart).
 */
export function nextAnchor(now, weakenTime, spacing, lastAnchor, lead) {
  return Math.max(now + weakenTime + lead, valueOrIfFalsy(lastAnchor, 0) + spacing);
}

/**
 * Landing times for the four parts, for workers that compute their own delay.
 * The worker reads its duration in the same call that fixes it, so the lobe only says when each leg must finish.
 */
export function batchLandings(anchor, gap, legs = 4) {
  if (legs === 3) {
    return {
      hk: anchor,
      gr: anchor + gap,
      w2: anchor + 2 * gap,
      end: anchor + 2 * gap,
    };
  }
  return {
    hk: anchor,
    w1: anchor + gap,
    gr: anchor + 2 * gap,
    w2: anchor + 3 * gap,
    end: anchor + 3 * gap,
  };
}

/** Landing times for a prep wave: weaken, grow one gap later, weaken one more. */
export function prepLandings(anchor, gap) {
  return {
    w1: anchor,
    gr: anchor + gap,
    w2: anchor + 2 * gap,
    end: anchor + 2 * gap,
  };
}

/**
 * The longest weaken a healthy pipeline can produce for this plan.
 * Inside a landing window security sits a fortify above minimum, and a worker starting then runs longer. Hack time
 * is linear in required level times security, plus 500, so this is the worst case. The anchor lead is sized from it.
 */
export function worstWeakenTime(weakenAtMin, model, plan) {
  // In a three-leg batch both fortifies stack before the weaken, so the sum is the bound.
  let hackThreads = 0;
  let growCount = 0;
  if (plan) {
    hackThreads = plan.h;
    growCount = plan.g;
  }
  const bump = SERVER_FORTIFY_AMOUNT * hackThreads + GROW_FORTIFY_AMOUNT * growCount;
  function timeFactor(security) {
    return 2.5 * model.required * security + 500;
  }
  return weakenAtMin * (timeFactor(model.minSecurity + bump) / timeFactor(model.minSecurity));
}

/** How many batches can be in flight at once when they land one window apart. */
export function slotCap(weakenTime, windowMs) {
  return Math.max(1, Math.floor(weakenTime / windowMs));
}

/**
 * Whether a target that should be mid-pipeline has drifted.
 *
 * In a healthy pipeline security never exceeds minimum plus one batch's two fortifies
 * (each is cleared within a gap or two), and money never drops below what one hack
 * leaves. Either bound broken means a leg landed out of order, was lost to a restart, or
 * was planned for a lower hacking level than landed.
 *
 * The money floor allows twice the grow margin, so a hack the margin still covers isn't a
 * desync. Past a 90% fraction that floor hits zero, and a 2% bound stays as the last check
 * against drained prey.
 */
export function desyncReason(model, state, plan, slack, margin = 0) {
  // A batch planned with a raised margin is checked against that margin.
  if (Number.isFinite(plan.margin)) {
    margin = Math.max(margin, plan.margin);
  }
  const secTolerance = SERVER_FORTIFY_AMOUNT * plan.h + GROW_FORTIFY_AMOUNT * plan.g + slack;
  if (state.security > model.minSecurity + secTolerance) {
    return `security ${state.security.toFixed(2)} is above ${(model.minSecurity + secTolerance).toFixed(2)}`;
  }
  const floor = model.moneyMax * Math.max(0.02, (1 - plan.hackFraction * (1 + 2 * margin)) * 0.9);
  if (state.money < floor) {
    function percentOfMax(money) {
      return Math.round((100 * money) / model.moneyMax);
    }
    return `money ${percentOfMax(state.money)}% is under the ${percentOfMax(floor)}% floor`;
  }
  return null;
}

/**
 * The least a fresh prep wave must save before it replaces one in flight (replaceSlowPreps
 * asks every 200 ms tick).
 */
export const PREP_REPLACE_MIN_MS = 5000;

/** A fresh wave must also save this share of the time the running wave has left. */
export const PREP_REPLACE_SHARE = 0.25;

/**
 * The prep waves on one prey a fresh wave sent now would beat, all or none. Pure; the HGW
 * lobe's replaceSlowPreps asks it every tick.
 *
 * A strike's duration is fixed at launch, and calculateHackingTime (src/Hacking.ts) divides
 * by (level + 50), so a wave sent at a low level (right after an install, or before the
 * first-minute class) can land long after one sent now. `freshMs` is how long a fresh wave
 * takes, weakenNow + 3 gaps. A killed weaken or grow does nothing (effects apply on
 * completion), so the prey is unchanged and the fresh plan starts from what's there.
 *
 * Rule: a wave goes when a fresh one lands sooner than its time left by at least PREP_REPLACE_MIN_MS
 * and at least PREP_REPLACE_SHARE of that time left.
 * 120 s left against a 60 s fresh wave: replace. Against 114 s: keep. Against 245 s: keep.
 *
 * All or none per prey: the fresh plan (planPrep) counts every kept wave as already landed.
 * Every entry must qualify: a prep wave with no worker landed (now < anchor), its full worker
 * list (`pieces`), and beaten. A batch, an adopted wave or a partly landed one keeps the
 * whole prey as it is.
 *
 * Returns the entries to stop (the ledger's own objects), or [].
 */
export function slowPrepsToReplace(entries, settings = {}) {
  const now = numberOrZero(settings.now);
  const freshMs = numberOrZero(settings.freshMs);
  let list = [];
  if (Array.isArray(entries)) {
    list = entries;
  }
  if (!(freshMs > 0) || !list.length) {
    return [];
  }
  const slow = list.every((entry) => {
    if (!entry || entry.kind !== "prep" || !(now < Number(entry.anchor))) {
      return false;
    }
    if (!Array.isArray(entry.pieces) || !entry.pieces.length || entry.pieces.length < numberOrZero(entry.procs)) {
      return false;
    }
    const leftMs = numberOrZero(entry.end) - now;
    const saving = leftMs - freshMs;
    return saving > 0 && saving >= PREP_REPLACE_MIN_MS && saving >= PREP_REPLACE_SHARE * leftMs;
  });
  if (slow) {
    return list.slice();
  }
  return [];
}

// ---- level marks -----------------------------------------------------------------------

/** How long level marks are kept, and how many at most. */
export const LEVEL_MARK_WINDOW_MS = 15 * 60 * 1000;
export const LEVEL_MARK_MAX = 64;

/**
 * Record the hacking level into `marks` ([{ at, level, step }]), in place. A mark is added
 * when the level moves; `step` true means it moved this tick, so `at` is the moment of a
 * level-up to within one tick. The first sight is a mark with `step` false. Old marks
 * leave past LEVEL_MARK_WINDOW_MS, but two always stay. A level that falls (an install)
 * restarts the record.
 */
export function noteLevelMark(marks, level, now) {
  const newLevel = Number(level);
  if (!Number.isFinite(newLevel)) {
    return marks;
  }
  let last = null;
  if (marks.length) {
    last = marks[marks.length - 1];
  }
  if (last && newLevel < last.level) {
    marks.length = 0;
  }
  if (!marks.length) {
    marks.push({ at: now, level: newLevel, step: false });
  } else if (newLevel > marks[marks.length - 1].level) {
    marks.push({ at: now, level: newLevel, step: true });
  }
  while (marks.length > 2 && (marks.length > LEVEL_MARK_MAX || now - marks[0].at > LEVEL_MARK_WINDOW_MS)) {
    marks.shift();
  }
  return marks;
}

/**
 * Levels per ms and exp per second from level marks. Between two level-ups the clock is
 * exact to a tick, so the rate runs from the first step mark to the last. A level overdue since the last step caps the
 * rate at one level more over the whole span, so a plateau reads as slowing. Fewer than
 * two steps: levels gained since the first mark over the time since (coarse).
 * `mult` is the curve multiplier (ours times the node's); exp per second is the exp between
 * the marks' levels on it, 0 without it.
 */
export function levelRates(marks, now, mult = 0) {
  let list = [];
  if (Array.isArray(marks)) {
    list = marks;
  }
  const steps = list.filter((mark) => mark.step);
  const curveMult = Number(mult);
  // Exp per second between two levels over `ms` milliseconds on the curve.
  function expRate(fromLevel, toLevel, ms) {
    if (curveMult > 0 && ms > 0) {
      return ((expForSkill(toLevel, curveMult) - expForSkill(fromLevel, curveMult)) / ms) * 1000;
    }
    return 0;
  }
  if (steps.length >= 2) {
    const firstStep = steps[0];
    const lastStep = steps[steps.length - 1];
    const gained = lastStep.level - firstStep.level;
    const span = lastStep.at - firstStep.at;
    const sinceFirst = now - firstStep.at;
    if (!(span > 0) || !(gained > 0)) {
      return { levelRate: 0, expPerSec: 0 };
    }
    const rate = Math.min(gained / span, (gained + 1) / Math.max(sinceFirst, span));
    const scale = rate / (gained / span);
    return { levelRate: rate, expPerSec: expRate(firstStep.level, lastStep.level, span) * scale };
  }
  const first = list[0];
  if (!first || !(now > first.at)) {
    return { levelRate: 0, expPerSec: 0 };
  }
  const top = list[list.length - 1].level;
  const gained = Math.max(0, top - first.level);
  return { levelRate: gained / (now - first.at), expPerSec: expRate(first.level, top, now - first.at) };
}
