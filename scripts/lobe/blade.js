// lobe/blade.js: the Bladeburner lobe. It reads the division, picks the action by expected rank per second the attempt
// really costs (plan/blade/tactics.js chooseAction), buys skills and moves city. Every choice is arithmetic in
// plan/blade/ on numbers read here. The route, joins, sleeves and drawing belong elsewhere. The lobe reports
// `factionReady` at rank 25, and drone/blade-join.js presses the faction join the brain orders. The brain asks the
// sleeve lobe for bodies on Infiltrate Synthoids.
// Order want:
//   table: the Bladeburner data table.
//   act: "run" when the brain gives the lobe the work slot; "idle" buys skills and moves city but starts and stops nothing.
//   infil: the brain is running infiltration, so no failure may send the body to hospital.
//   rankMult, skillCostMult: the node's multipliers.
// Supply {rank, rep} is measured.
// Gotchas: the getters throw for a non-member (inBladeburner is free). Autolevel stays on, so each action runs at its
// top level.
// RAM 69.10 GB (ram-walk): 16 bladeburner calls at 4 + getNextBlackOp 2 + getCurrentAction 1 + getPlayer 0.5 + base.
// No stopBladeburnerAction: nothing here stops one.

import { startLobe } from "/lobe/kit.js";
import { DEFAULTS } from "/lobe/blade-cfg.js";
import {
  KIND_CONTRACT,
  KIND_OPERATION,
  KIND_BLACKOP,
  KIND_GENERAL,
  BLACK_OPS_TOTAL,
  RANK_FOR_FACTION,
  loadBladeTable,
  skillMultipliers,
  chaosFactor,
  numberOr,
} from "/plan/blade/data.js";
import { rankGainOf, rankLossOf, staminaCostOf, damageOf, staminaGainPerSecond, countRegenPerSecond, diplomacyPercent, analysisPercent } from "/plan/blade/actions.js";
import { chooseAction } from "/plan/blade/tactics.js";
import { readCities, moveCity } from "/lobe/blade/city.js";
import { spendSkillPoints, skillRows } from "/lobe/blade/skills.js";
import { finiteOrFallback as finiteOr } from "/core/helpers.js";

/** A fresh process's memory; keep fills the meters (the brain scopes keeps by node). */
export function freshState() {
  return {
    seeded: false,
    tableKey: "",
    table: null,
    actionTypes: null,
    CITIES: [],
    namesChecked: false,
    autolevelled: false,
    joined: false,
    rank: 0,
    maxRank: 0,
    skillPoints: 0,
    levels: {},
    stamina: 0,
    maxStamina: 1,
    city: "",
    current: null,
    nextBlackOp: null,
    blackOpsDone: 0,
    blackOp: null,
    player: { skills: {}, exp: {}, mults: {} },
    rankMult: 1,
    skillCostMult: 1,
    cities: [],
    cityAt: 0,
    actions: [],
    resting: false,
    attemptSeconds: 0,
    rankSeen: null,
    rankSeenAt: 0,
    divisionSecondsRan: 0,
    rankNet: 0,
    rankRing: [],
    rankSinceInstall: 0,
    secondsSinceInstall: 0,
    last: "",
    lastErrorText: "",
    errorShownAt: 0,
  };
}

/** What must outlive a restart: the meters. */
export function keepToSave(st) {
  return {
    formatVersion: 1,
    maxRank: st.maxRank,
    rankSinceInstall: st.rankSinceInstall,
    secondsSinceInstall: st.secondsSinceInstall,
    divisionSecondsRan: st.divisionSecondsRan,
    rankNet: st.rankNet,
    rankRing: st.rankRing,
  };
}

/** First order seeds from keep. */
export function seedFromKeep(st, order) {
  if (!st.seeded) {
    st.seeded = true;
    let saved = null;
    if (order.keep && typeof order.keep === "object") {
      saved = order.keep;
    }
    if (saved) {
      st.maxRank = finiteOr(saved.maxRank, 0);
      st.rankSinceInstall = finiteOr(saved.rankSinceInstall, 0);
      st.secondsSinceInstall = finiteOr(saved.secondsSinceInstall, 0);
      st.divisionSecondsRan = finiteOr(saved.divisionSecondsRan, 0);
      st.rankNet = finiteOr(saved.rankNet, 0);
      if (Array.isArray(saved.rankRing)) {
        st.rankRing = saved.rankRing.filter((sample) => sample && Number.isFinite(sample.sampleSeconds) && Number.isFinite(sample.sampleRank));
      } else {
        st.rankRing = [];
      }
    }
  }
}

/** Realised rank/s over the last rankWindowS division-running seconds, or null. */
export function rankPerSecond(st, cfg) {
  const ring = st.rankRing;
  if (ring.length < 2) {
    return null;
  }
  const first = ring[0];
  const newest = ring[ring.length - 1];
  const span = newest.sampleSeconds - first.sampleSeconds;
  if (span >= cfg.rankMinS) {
    return (newest.sampleRank - first.sampleRank) / span;
  }
  return null;
}

/** Everything the division tells us, once a pass; the rank meters tick here. */
function readDivision(ns, st, cfg, now) {
  const bb = ns.bladeburner;
  const wasRunning = Boolean(st.current);
  st.rank = bb.getRank();
  st.maxRank = Math.max(st.maxRank, st.rank);
  st.skillPoints = bb.getSkillPoints();
  const [staminaNow, staminaMax] = bb.getStamina();
  st.stamina = staminaNow;
  if (staminaMax > 0) {
    st.maxStamina = staminaMax;
  } else {
    st.maxStamina = 1;
  }
  st.city = bb.getCity();
  st.current = bb.getCurrentAction();
  st.attemptSeconds = bb.getActionCurrentTime() / 1000; // the seconds into this attempt: an install wipes them (Bladeburner.ts:259 resetAction)
  for (const skillName of bb.getSkillNames()) {
    st.levels[skillName] = bb.getSkillLevel(skillName);
  }
  const next = bb.getNextBlackOp();
  st.nextBlackOp = next;
  if (next) {
    st.blackOpsDone = Math.max(0, st.table.blackOps.findIndex((op) => op.name === next.name));
  } else {
    st.blackOpsDone = BLACK_OPS_TOTAL;
  }
  const secondsGone = (now - st.rankSeenAt) / 1000;
  if (st.rankSeen !== null && secondsGone > 0 && secondsGone <= cfg.gapMaxS) {
    const moved = st.rank - st.rankSeen; // net: a failed operation's loss counts
    st.secondsSinceInstall += secondsGone;
    st.rankSinceInstall += moved;
    if (wasRunning) {
      st.divisionSecondsRan += secondsGone;
      st.rankNet += moved;
      const ring = st.rankRing;
      let previous = null;
      if (ring.length > 1) {
        previous = ring[ring.length - 2];
      }
      if (previous && st.divisionSecondsRan - previous.sampleSeconds < cfg.rankSampleS) {
        ring[ring.length - 1] = { sampleSeconds: st.divisionSecondsRan, sampleRank: st.rankNet };
      } else {
        ring.push({ sampleSeconds: st.divisionSecondsRan, sampleRank: st.rankNet });
      }
      while (ring.length > 2 && st.divisionSecondsRan - ring[1].sampleSeconds >= cfg.rankWindowS) {
        ring.shift();
      }
    }
  }
  st.rankSeen = st.rank;
  st.rankSeenAt = now;
}

/** Check once that the game knows every action name in the table (startAction refuses an unknown name). -> missing names. */
function checkNames(ns, st) {
  if (st.namesChecked) {
    return [];
  }
  const bb = ns.bladeburner;
  const known = new Set([...bb.getGeneralActionNames(), ...bb.getContractNames(), ...bb.getOperationNames()]);
  const tableNames = [...Object.values(st.table.general), ...st.table.levelable.map((action) => action.name)];
  const missing = tableNames.filter((actionName) => !known.has(actionName));
  st.namesChecked = missing.length === 0;
  return missing;
}

/**
 * Read every action and the next black op, then choose. -> chooseAction's pick. No start here: see startPick.
 * A chance is the middle of the game's range: the game's own number, so Raid without a community reads 0. A black op
 * reads the low end: it has no population factor, so its range is [real r, real] on an estimate over the true
 * population and [real, real r] under it, r the true population over the estimate (Action.ts:144-166). The low end is
 * never over the true chance; the middle at r = 2 passes 0.5 at a true chance of 0.34. While the range straddles the
 * bar, chooseAction runs the action that improves the estimate.
 */
function readAndChoose(ns, st, mults, want) {
  const bb = ns.bladeburner;
  const constants = st.table.constants;
  const chaos = bb.getCityChaos(st.city);
  const after = chaos * Math.max(0, 1 - diplomacyPercent(st.player) / 100); // the chaos one Diplomacy leaves (Bladeburner.ts:737-745)
  st.chaos = chaos;
  st.actions = st.table.levelable.map((action) => {
    const type = st.actionTypes[action.kind];
    const level = bb.getActionCurrentLevel(type, action.name);
    const [low, high] = bb.getActionEstimatedSuccessChance(type, action.name);
    const chance = (low + high) / 2;
    return {
      kind: action.kind,
      name: action.name,
      count: bb.getActionCountRemaining(type, action.name),
      level,
      chance,
      chanceCalm: Math.min(1, (chance * chaosFactor(action, chaos, constants)) / chaosFactor(action, after, constants)),
      seconds: bb.getActionTime(type, action.name) / 1000,
      rankGain: rankGainOf(action, level, st.rankMult),
      rankLoss: rankLossOf(action, level),
      staminaCost: staminaCostOf(action, level, constants),
      growth: countRegenPerSecond(action, constants) * constants.ActionCountGrowthPeriod,
      damage: damageOf(action, level, constants),
    };
  });
  const next = st.nextBlackOp;
  let opLow = 0;
  let opHigh = 0;
  if (next) {
    [opLow, opHigh] = bb.getActionEstimatedSuccessChance(st.actionTypes[KIND_BLACKOP], next.name);
  }
  if (next) {
    const rankNeeded = numberOr(next.rank, 0);
    st.blackOp = {
      name: next.name,
      rankNeeded: rankNeeded,
      open: st.rank >= rankNeeded,
      chance: opLow,
      high: opHigh,
      seconds: bb.getActionTime(st.actionTypes[KIND_BLACKOP], next.name) / 1000,
    };
  } else {
    st.blackOp = null;
  }
  const gain = staminaGainPerSecond(
    st.player,
    st.maxStamina,
    mults,
    constants,
  );
  // the HP a failure may not take while the body runs infiltration
  let hp = undefined;
  if (want.infil) {
    const playerHp = st.player.hp;
    if (playerHp) {
      hp = playerHp.current;
    }
  }
  const pick = chooseAction({
    stamina: st.stamina,
    maxStamina: st.maxStamina,
    gain,
    resting: st.resting,
    chaos,
    blackOp: st.blackOp,
    analysis: analysisPercent(st.player),
    actions: st.actions,
    hp,
  });
  st.resting = pick.rest === true;
  return pick;
}

/** Start the pick unless it already runs (the game repeats an action by itself; a black op ends after one attempt). -> what happened, for `last`. */
export function startPick(ns, kit, st, pick, want) {
  let row = st.actions.find((action) => action.name === pick.name);
  if (!row) {
    row = null;
  }
  let kind;
  if (pick.blackOp) {
    kind = KIND_BLACKOP;
  } else if (row) {
    kind = row.kind;
  } else {
    kind = KIND_GENERAL;
  }
  const type = st.actionTypes[kind];
  const running = st.current;
  if (running && running.type === type && running.name === pick.name) {
    return "";
  }
  if (want.act !== "run") {
    return `idle order: would start ${pick.name}`;
  }
  if (!ns.bladeburner.startAction(type, pick.name)) {
    return `the game refused ${pick.name}`;
  }
  st.current = { type, name: pick.name };
  st.attemptSeconds = 0;
  let chance;
  if (pick.blackOp) {
    chance = st.blackOp.chance;
  } else if (row) {
    chance = row.chance;
  } else {
    chance = 1;
  }
  let why;
  if (pick.rest) {
    why = "rest";
  } else if (pick.blackOp) {
    why = "blackOp";
  } else if (row) {
    why = "bestRate";
  } else {
    why = "general";
  }
  kit.decide("action", pick.name, { why, chance: Math.round(chance * 1000) / 1000 });
  return `started ${pick.name}`;
}

/** The report body's state. */
function stateOf(st, cfg) {
  let currentRow = null;
  if (st.current) {
    currentRow = st.actions.find((action) => action.name === st.current.name);
  }
  // the black op that runs now
  let runningOp = null;
  if (st.blackOp && st.current && st.current.name === st.blackOp.name) {
    runningOp = st.blackOp;
  }
  let chaosNow = null;
  if (st.chaos !== undefined && st.chaos !== null) {
    chaosNow = st.chaos;
  }
  let cityNow = null;
  if (st.city) {
    cityNow = st.city;
  }
  let action = null;
  if (st.current) {
    let level = null;
    if (currentRow) {
      level = currentRow.level;
    }
    action = { type: st.current.type, name: st.current.name, level };
  }
  let nextName = null;
  let nextRank = null;
  let nextChance = null;
  if (st.blackOp) {
    nextName = st.blackOp.name;
    nextRank = st.blackOp.rankNeeded;
    nextChance = st.blackOp.chance;
  }
  let factionReady = st.joined;
  if (st.joined) {
    factionReady = st.rank >= RANK_FOR_FACTION;
  }
  let opRanS = null;
  let opLeftS = null;
  if (runningOp) {
    opRanS = st.attemptSeconds;
    opLeftS = Math.max(0, runningOp.seconds - st.attemptSeconds);
  }
  return {
    formatVersion: 1,
    joined: st.joined,
    rank: st.rank,
    maxRank: st.maxRank,
    // the faction opens at rank 25 (Bladeburner.ts RankNeededForFaction); the brain's drone presses the join
    factionReady,
    rankPerS: rankPerSecond(st, cfg),
    rankSinceInstall: st.rankSinceInstall,
    secondsSinceInstall: st.secondsSinceInstall,
    divisionSecondsRan: st.divisionSecondsRan, // seconds the division ran an action this install
    skillPoints: st.skillPoints,
    levels: { ...st.levels },
    actionLevels: Object.fromEntries(st.actions.map((row) => [row.name, row.level])),
    counts: Object.fromEntries(st.actions.map((row) => [row.name, row.count])),
    skills: skillRows(st.table, st.levels, st.skillCostMult), // the Eye's SKILLS tab
    stamina: { now: st.stamina, max: st.maxStamina },
    city: cityNow,
    chaos: chaosNow,
    action,
    // attemptSeconds, leftS: the running black op's seconds done and left in this attempt (null: none runs): the install's hold (brain/steps.js opHold)
    blackOps: {
      done: st.blackOpsDone,
      next: nextName,
      nextRank: nextRank,
      chance: nextChance,
      attemptSeconds: opRanS,
      leftS: opLeftS,
    },
    resting: st.resting,
    last: st.last,
  };
}

/**
 * supply, measured or null: rank/h over the rank window and the Bladeburners rep that rank pays (Bladeburner.ts
 * changeRank: RankToFactionRepFactor x rank, once the faction is joined; before faction_rep and favor).
 */
export function bladeSupply(st, cfg) {
  const rps = rankPerSecond(st, cfg);
  if (rps === null) {
    return null;
  }
  const repFactor = numberOr(st.table.constants.RankToFactionRepFactor, 0);
  return {
    rank: { perH: rps * 3600 },
    rep: { Bladeburners: rps * 3600 * repFactor },
  };
}

/** One pass with an order. -> {mode, why, state, answers, supply, value}. */
export function runPass(ns, kit, st, order, cfg, now) {
  let want = {};
  if (order.want && typeof order.want === "object") {
    want = order.want;
  }
  seedFromKeep(st, order);

  function bareResult(mode, why) {
    return {
      mode,
      why,
      state: stateOf(st, cfg),
      answers: [],
      supply: null,
      value: null,
    };
  }

  let inDivision;
  try {
    inDivision = ns.bladeburner.inBladeburner();
  } catch {
    return bareResult("noApi", "noApi"); // no API outside BN6/7 without SF6/7
  }
  const tableKey = `${kit.orderBoot}:${order.orderVersion}`;
  if (st.tableKey !== tableKey) {
    st.tableKey = tableKey;
    if (want.table && typeof want.table === "object") {
      st.table = loadBladeTable(want.table);
    } else {
      st.table = null;
    }
  }
  if (!st.table || !st.table.ok) {
    st.table = null;
    let why = "no table";
    if (want.table) {
      why = "table not ok";
    }
    return bareResult("noTable", why);
  }
  st.joined = inDivision === true;
  if (!st.joined) {
    return bareResult("notJoined", "waiting for drone/blade-join");
  }
  if (!st.actionTypes) {
    const actionTypes = ns.enums.BladeburnerActionType;
    st.actionTypes = {
      [KIND_CONTRACT]: actionTypes.Contract,
      [KIND_OPERATION]: actionTypes.Operation,
      [KIND_BLACKOP]: actionTypes.BlackOp,
      [KIND_GENERAL]: actionTypes.General,
    };
    st.CITIES = Object.values(ns.enums.CityName);
  }
  const rankMult = Number(want.rankMult);
  if (rankMult > 0) {
    st.rankMult = rankMult;
  } else {
    st.rankMult = 1;
  }
  const skillCostMult = Number(want.skillCostMult);
  if (skillCostMult > 0) {
    st.skillCostMult = skillCostMult;
  } else {
    st.skillCostMult = 1;
  }
  st.incomePerS = numberOr(want.incomePerS, 0);
  st.player = ns.getPlayer();
  readDivision(
    ns,
    st,
    cfg,
    now,
  );
  readCities(
    ns,
    st,
    cfg,
    now,
  );
  const missing = checkNames(ns, st);
  if (missing.length) {
    kit.decide("names", "halt", { unknown: missing.join(",") });
    return bareResult("error", `unknownNames=${missing.join(",")}`);
  }
  if (!st.autolevelled) {
    for (const action of st.table.levelable) {
      ns.bladeburner.setActionAutolevel(st.actionTypes[action.kind], action.name, true);
    }
    st.autolevelled = true;
  }
  const last = [];
  last.push(moveCity(ns, kit, st));
  const pick = readAndChoose(
    ns,
    st,
    skillMultipliers(st.table, st.levels),
    want,
  );
  last.push(spendSkillPoints(ns, kit, st)); // priced on this pass's reads; the next pass picks on the new levels
  last.push(startPick(
    ns,
    kit,
    st,
    pick,
    want,
  ));
  const said = last.filter(Boolean);
  if (said.length) {
    st.last = said[said.length - 1];
  }
  let mode = "idle";
  if (want.act === "run") {
    mode = "run";
  }
  return {
    mode,
    why: pick.name,
    state: stateOf(st, cfg),
    answers: [],
    supply: bladeSupply(st, cfg),
    value: st.rank,
  };
}

/** What the report says the lobe is doing, or null before the join. */
function doingOf(state) {
  if (!state || !state.joined) {
    return null;
  }
  let actionName = "idle";
  if (state.action) {
    actionName = state.action.name;
  }
  let city = null;
  if (state.city) {
    city = state.city;
  }
  let ops = null;
  if (state.blackOps) {
    ops = state.blackOps.done;
  }
  return { action: actionName, city, ops };
}

/** @param {NS} ns */
export async function main(ns) {
  const kit = startLobe(ns, { name: "blade", reportMs: DEFAULTS.reportMs });
  let cfg = { ...DEFAULTS };
  const st = freshState();
  for (;;) {
    let waitMs = cfg.passMs;
    if (kit.order && (st.joined || !st.seeded)) {
      waitMs = cfg.tickMs; // first pass at once
    }
    await kit.tick(waitMs);
    const order = kit.order;
    if (kit.stopping || (order && order.mode === "stop")) {
      let stopWhy = kit.stopWhy;
      if (!stopWhy) {
        stopWhy = "stop";
      }
      kit.bye(stopWhy);
      return;
    }
    if (order) {
      let orderCfg = order.configuration;
      if (!orderCfg) {
        orderCfg = {};
      }
      cfg = { ...DEFAULTS, ...orderCfg };
    }
    for (const job of kit.jobs) {
      kit.done(job.id, false, "unknownCmd"); // join is drone/blade-join's
    }
    if (!order) {
      continue;
    }
    try {
      const result = runPass(
        ns,
        kit,
        st,
        order,
        cfg,
        Date.now(),
      );
      kit.report(result.state, {
        mode: result.mode,
        why: result.why,
        keep: keepToSave(st),
        value: result.value,
        supply: result.supply,
        answers: result.answers,
        doing: doingOf(result.state),
      });
    } catch (err) {
      let message = err;
      if (err && err.message) {
        message = err.message;
      }
      const text = String(message);
      if (text !== st.lastErrorText || Date.now() - st.errorShownAt > 60000) {
        kit.error("pass", err); // one a minute per message
      }
      st.lastErrorText = text;
      st.errorShownAt = Date.now();
      kit.report(stateOf(st, cfg), { mode: "error", why: "throw", keep: keepToSave(st) });
    }
  }
}
