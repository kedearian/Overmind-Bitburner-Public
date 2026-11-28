// lobe/gang.js: the gang lobe. It runs the gang on five fixed rules:
// recruit whenever the respect bar allows; Terrorism once a member's stats pass the bar, else
// train; ascend the best member at a fixed gain, one a pass; the weakest cleans while the wanted penalty is
// low; once full, a crew works Territory Warfare in the game chunk of each power update (Terrorism between them)
// while the win chance is in reach over the order's horizon, and
// warfare engages while the clash win chance is high. Gear is bought inside the order's budget. No port reads.
// Takes one order {budget, horizonHours}; spends only `budget` under that ov, or against its recent spend when the order names a fraction (spent survives a restart through keep).
// Reports value (respect), doing. Job: create. Gotchas: the ns.gang namespace throws without BN2/SF2 (mode noApi); read
// member stats as m["hack"]; ascend at most one member a pass (it lowers the respect the recruit bar reads, Gang.ts:393).
// RAM ~29.7 GB: the gang calls (1-4 GB each) + getServerMoneyAvailable + base.

import { startLobe, budgetState } from "/lobe/kit.js";
import { PORT, COMMAND_PORTS, waitForWrite } from "/core/ports.js";
import { DEFAULTS } from "/lobe/gang-cfg.js";
import { MAX_MEMBERS, MEMBER_STATS, CYCLES_PER_SECOND, CYCLES_PER_POWER_UPDATE, wantedPenalty, recruitRespectNeeded } from "/plan/gang/formulas.js";
import { planTasks, planWar, planEquipment, ascendGain, cyclesAfterUpdate, updateInNextChunk } from "/plan/gang/tactics.js";
import { formatNumber as fmt } from "/core/fmt.js";
import { finiteOrNull as finiteOr } from "/core/helpers.js";

/** Recruit names, fixed so they stay stable across restarts; then -2, -3 ... */
const NAMES = ["Agent Alpha", "Proxy Beta", "Vessel Gamma", "Agent Delta", "Proxy Epsilon", "Vessel Zeta",
  "Agent Eta", "Proxy Theta", "Vessel Iota", "Agent Kappa", "Proxy Lambda", "Vessel Mu",
  "Agent Nu", "Proxy Xi", "Vessel Omicron", "Agent Pi", "Proxy Rho", "Vessel Sigma",
  "Agent Tau", "Proxy Upsilon", "Vessel Phi", "Agent Chi", "Proxy Psi", "Vessel Omega"];

export function nextMemberName(taken) {
  const have = new Set(taken);
  for (let round = 1; round <= 100; round += 1) {
    for (const base of NAMES) {
      let name;
      if (round === 1) {
        name = base;
      } else {
        name = `${base}-${round}`;
      }
      if (!have.has(name)) {
        return name;
      }
    }
  }
  return `${NAMES[0]}-${taken.length}`;
}

/** The game's cycle: 200 ms (CONSTANTS.MilliPerCycle). */
const MS_PER_CYCLE = 200;

const IDLE = {
  formatVersion: 1,
  faction: null,
  members: [],
  secondsUp: 0,
};

/** The first order key also seeds ascensionsByMember from keep (the Eye's ASC count rides keep across restarts). */
function seedOnce(gangState) {
  return function seedFromKeep(keep) {
    if (!gangState.seeded && keep) {
      if (keep.ascensionsByMember && typeof keep.ascensionsByMember === "object") {
        gangState.ascensionsByMember = { ...keep.ascensionsByMember };
      } else {
        gangState.ascensionsByMember = {};
      }
    }
    gangState.seeded = true;
  };
}

/** Task and gear tables, read once from the game (tasks depend on the gang kind). */
function readTables(ns, gangState, now, cfg) {
  if (!gangState.tasks) {
    gangState.tasks = {};
    for (const taskName of ns.gang.getTaskNames()) {
      gangState.tasks[taskName] = ns.gang.getTaskStats(taskName);
    }
    gangState.items = ns.gang.getEquipmentNames().map((itemName) => ({
      name: itemName,
      stats: ns.gang.getEquipmentStats(itemName),
      cost: Infinity,
    }));
  }
  if (now - gangState.gearPricedAt >= cfg.priceMs) {
    for (const item of gangState.items) {
      item.cost = ns.gang.getEquipmentCost(item.name);
    }
    gangState.gearPricedAt = now;
  }
}

/** Job `create {faction}`: re-checks the game first (a repeated id after a restart acts once). */
function create(ns, kit, job) {
  let factionValue = "";
  if (job.data && job.data.faction) {
    factionValue = job.data.faction;
  }
  const faction = String(factionValue);
  if (!faction) {
    return kit.done(job.id, false, "noFaction");
  }
  if (ns.gang.inGang()) {
    const have = ns.gang.getGangInformation().faction;
    let why;
    if (have === faction) {
      why = "already";
    } else {
      why = `inGang=${have}`;
    }
    return kit.done(
      job.id,
      have === faction,
      why,
      { faction: have },
    );
  }
  const ok = ns.gang.createGang(faction) === true;
  if (ok) {
    kit.log({ box: "decisions", line: kit.line("gang", "create", { faction }) });
  }
  let why;
  let joined;
  if (ok) {
    why = `created faction=${faction}`;
    joined = faction;
  } else {
    why = "refused";
    joined = null;
  }
  return kit.done(
    job.id,
    ok,
    why,
    { faction: joined },
  );
}

/**
 * Gear inside the order's budget; every buy re-reads its price so spent never passes budget. It takes every piece
 * the budget covers, best value per dollar first, with no lease or payback test:
 * gear multiplies exp gain and goes on each ascension, so a geared trainee ascends sooner.
 */
function buyGear(ns, kit, gangState, members, plan, money) {
  if (kit.safe) {
    return; // brain down: holds stay, no new spend
  }
  const buys = planEquipment(
    members,
    gangState.items,
    gangState.tasks,
    plan,
    Math.min(money.cash, money.left),
  );
  let spent = 0;
  let pieces = 0;
  for (const buy of buys) {
    const cost = ns.gang.getEquipmentCost(buy.item);
    if (!(cost > 0) || gangState.spent + cost > money.budget) {
      continue;
    }
    if (!ns.gang.purchaseEquipment(buy.member, buy.item)) {
      continue;
    }
    gangState.spent += cost;
    spent += cost;
    pieces += 1;
  }
  if (pieces) {
    gangState.gearPricedAt = 0; // the discount moved with what was bought
    gangState.bought += pieces;
    gangState.lastAction = `bought ${pieces} gear for ${Math.round(spent)}`;
    const fields = {
      pieces,
      spent: Math.round(spent),
      left: Math.round(money.budget - gangState.spent),
    };
    kit.log({ box: "decisions", line: kit.line("gang", "gear", fields) });
  }
}

/** The task stats ascendGain weighs a member by: none while the member is unassigned. */
function taskStatsOf(member, tasks) {
  if (member.task === "Unassigned") {
    return null;
  }
  return tasks[member.task];
}

/** A member's ascension multipliers as one number: the geometric mean of the six, to two places. */
function averageAscMult(member) {
  let logSum = 0;
  for (const stat of MEMBER_STATS) {
    logSum = logSum + Math.log(finiteOr(member[`${stat}_asc_mult`], 1));
  }
  return Math.round(Math.exp(logSum / MEMBER_STATS.length) * 100) / 100;
}

/** One member's row in the report. */
function memberRow(member, gains, ascensionsByMember) {
  let ascensions = ascensionsByMember[member.name];
  if (!ascensions) {
    ascensions = 0;
  }
  return {
    name: member.name,
    task: member.task,
    hack: member["hack"],
    str: member.str,
    def: member.def,
    dex: member.dex,
    agi: member.agi,
    cha: member.cha,
    ascensionMean: averageAscMult(member),
    ascendGain: Math.round(gains.get(member.name) * 1000) / 1000,
    ascensionCount: ascensions, // ascensions this lobe has made (the game keeps no count)
  };
}

/** One pass with an order. -> {state, mode, why, value, doing}. */
export function runPass(ns, kit, gangState, order, cfg, now) {
  const money = budgetState(
    gangState,
    order,
    kit.orderBoot,
    seedOnce(gangState),
  );
  if (!gangState.startedAt) {
    gangState.startedAt = now;
  }
  let inGang;
  try {
    inGang = ns.gang.inGang();
  } catch {
    // no BN2/SF2: expected
    return {
      mode: "noApi",
      why: "noApi",
      state: IDLE,
      value: null,
    };
  }
  if (!inGang) {
    return {
      mode: "noGang",
      why: "no gang yet",
      state: IDLE,
      value: null,
    };
  }
  const info = ns.gang.getGangInformation();
  const isHacking = info.isHacking === true;
  readTables(
    ns,
    gangState,
    now,
    cfg,
  );
  // rule 1: recruit whenever the respect bar allows (no cost, Gang.ts:316-323)
  let names = ns.gang.getMemberNames();
  for (let tries = 0; names.length < MAX_MEMBERS && tries < MAX_MEMBERS && ns.gang.canRecruitMember(); tries += 1) {
    const name = nextMemberName(names);
    if (!ns.gang.recruitMember(name)) {
      break;
    }
    names = ns.gang.getMemberNames();
    gangState.lastAction = `recruited ${name}`;
    gangState.gearCheckedAt = 0; // a new recruit is bare: gear this pass
    kit.log({ box: "decisions", line: kit.line("gang", `recruit ${name}`, { members: names.length }) });
  }
  const full = names.length >= MAX_MEMBERS;
  const gang = { respect: info.respect, wantedLevel: info.wantedLevel, territory: info.territory };
  let members = names.map((memberName) => ns.gang.getMemberInformation(memberName));
  // rule 3: the best gain ascends once it reaches the bar, one a pass
  const gains = new Map();
  for (const member of members) {
    gains.set(member.name, ascendGain(member, taskStatsOf(member, gangState.tasks), isHacking));
  }
  let top = null;
  for (const member of members) {
    if (!top || gains.get(member.name) > gains.get(top.name)) {
      top = member;
    }
  }
  if (top && gains.get(top.name) >= cfg.ascendGain && ns.gang.ascendMember(top.name)) {
    const gain = Math.round(gains.get(top.name) * 1000) / 1000;
    gangState.ascended += 1;
    let ascensions = gangState.ascensionsByMember[top.name];
    if (!ascensions) {
      ascensions = 0;
    }
    gangState.ascensionsByMember = { ...gangState.ascensionsByMember, [top.name]: ascensions + 1 };
    gangState.lastAction = `ascended ${top.name} at ${gain}x`;
    gangState.gearCheckedAt = 0; // ascension wiped the gear: rebuy this pass (gear multiplies exp gain)
    kit.log({ box: "decisions", line: kit.line("gang", `ascend ${top.name}`, { gain }) });
    members = names.map((memberName) => ns.gang.getMemberInformation(memberName));
    gang.respect = ns.gang.getGangInformation().respect;
    gains.set(top.name, 1);
  }
  // rules 2 and 4: Terrorism over the bar else train; the weakest cleans while the penalty is low
  const taskOpts = { isHacking, terrorMargin: cfg.terrorMargin, cleanUnder: cfg.cleanUnder };
  const plan = planTasks(
    gang,
    members,
    gangState.tasks,
    taskOpts,
  );
  // rule 5: the crew builds power while the win chance is in reach over the order's horizon; warfare engages only while it is high
  const allGangs = Object.entries(ns.gang.getAllGangInformation());
  const otherGangs = allGangs.filter(([factionName]) => factionName !== info.faction);
  const others = otherGangs.map(([name, gangInfo]) => ({ ...gangInfo, name }));
  // the power update: every gang's power moves at it, so a change since the last pass means one ran in the last chunk
  const powerReading = allGangs.map(([, gangInfo]) => gangInfo.power).join();
  if (gangState.powerReading && powerReading !== gangState.powerReading) {
    gangState.cyclesSinceUpdate = cyclesAfterUpdate(gangState.cyclesSinceUpdate, gangState.chunkCycles);
  }
  gangState.powerReading = powerReading;
  const updates = Math.floor((finiteOr(order.horizonHours, 0) * 3600 * CYCLES_PER_SECOND) / CYCLES_PER_POWER_UPDATE);
  const warOpts = {
    isHacking,
    full,
    warCrew: cfg.warCrew,
    warChance: cfg.warChance,
    updates,
    updateNext: updateInNextChunk(gangState.cyclesSinceUpdate, gangState.chunkCycles),
  };
  const war = planWar(
    info,
    members,
    plan,
    others,
    warOpts,
  );
  if (war.engage !== (info.territoryWarfareEngaged === true)) {
    ns.gang.setTerritoryWarfare(war.engage);
    let switchText;
    if (war.engage) {
      switchText = "warfare on";
    } else {
      switchText = "warfare off";
    }
    let shownChance;
    if (war.chance === null) {
      shownChance = null;
    } else {
      shownChance = Math.round(war.chance * 100) / 100;
    }
    kit.log({ box: "decisions", line: kit.line("gang", switchText, { chance: shownChance }) });
  }
  for (const member of members) {
    const newTask = plan.get(member.name);
    if (newTask === member.task) {
      continue;
    }
    if (ns.gang.setMemberTask(member.name, newTask)) {
      member.task = newTask;
      if (war.crewNames.includes(member.name)) {
        kit.note("task:warCrew", newTask, { crew: war.crewNames.length });
      } else {
        kit.decide(`task:${member.name}`, newTask, { member: member.name });
      }
    }
  }
  // gear: once per gearMs (gear outlives an install)
  if (now - gangState.gearCheckedAt >= cfg.gearMs) {
    gangState.gearCheckedAt = now;
    money.cash = ns.getServerMoneyAvailable("home");
    if (money.left > 0) {
      buyGear(
        ns,
        kit,
        gangState,
        members,
        plan,
        money,
      );
    }
  }
  let respectPerS = null;
  if (finiteOr(info.respectGainRate) !== null) {
    respectPerS = info.respectGainRate * CYCLES_PER_SECOND;
  }
  let moneyPerS = null;
  if (finiteOr(info.moneyGainRate) !== null) {
    moneyPerS = info.moneyGainRate * CYCLES_PER_SECOND;
  }
  let nextRecruit = null;
  let mode;
  let modeWhy;
  if (full) {
    mode = "terror";
    modeWhy = "every member in: respect for the gang faction's rep";
  } else {
    nextRecruit = recruitRespectNeeded(members.length);
    mode = "recruiting";
    modeWhy = `next recruit at ${fmt(nextRecruit)} respect`;
  }
  const state = {
    formatVersion: 1,
    faction: info.faction,
    full,
    members: members.map((member) => memberRow(member, gains, gangState.ascensionsByMember)),
    // the game's rate x5 cycles a second: the money that lands (Player.gainMoney "gang"); null while unread
    respect: info.respect,
    respectPerS,
    moneyPerS,
    otherIncomePerS: moneyPerS, // the money leg reads this; moneyPerS stays the gang.money meter
    wanted: info.wantedLevel,
    wantedPenalty: wantedPenalty(gang),
    territory: info.territory,
    power: info.power,
    warfare: war.engage,
    warChance: war.chance,
    warReachIn: war.reachIn,
    ascended: gangState.ascended,
    bought: gangState.bought,
    budget: money.budget,
    last: gangState.lastAction,
    mode,
    modeWhy,
    secondsUp: Math.round((now - gangState.startedAt) / 1000),
  };
  const taskCounts = {};
  for (const member of members) {
    let count = taskCounts[member.task];
    if (!count) {
      count = 0;
    }
    taskCounts[member.task] = count + 1;
  }
  let why = gangState.lastAction;
  if (!why) {
    why = `members=${members.length}`;
  }
  return {
    mode: "run",
    why,
    state,
    value: info.respect,
    doing: { mode: state.mode, tasks: taskCounts },
  };
}

/**
 * Counts every game chunk: each wait re-opens the moment a chunk resolves it, before the game can run the next, so no
 * chunk goes uncounted. When no wait can open, the count is unknown and the crew stays on Territory Warfare.
 */
function waitForChunk(ns, gangState) {
  try {
    gangState.chunkWait = ns.gang.nextUpdate().then((chunkMs) => {
      gangState.chunkCycles = chunkMs / MS_PER_CYCLE;
      gangState.cyclesSinceUpdate += gangState.chunkCycles;
      if (gangState.inGang) {
        waitForChunk(ns, gangState);
      } else {
        gangState.chunkWait = null;
        gangState.cyclesSinceUpdate = Infinity;
      }
    });
  } catch {
    gangState.chunkWait = null;
    gangState.cyclesSinceUpdate = Infinity;
  }
}

/** @param {NS} ns */
export async function main(ns) {
  const kit = startLobe(ns, { name: "gang", reportMs: DEFAULTS.reportMs });
  let cfg = { ...DEFAULTS };
  const gangState = {
    key: "",
    spent: 0,
    seeded: false,
    tasks: null,
    items: [],
    gearPricedAt: 0,
    startedAt: 0,
    gearCheckedAt: 0,
    ascended: 0,
    ascensionsByMember: {},
    bought: 0,
    lastAction: "",
    lastErrorText: "",
    errorShownAt: 0,
    inGang: false,
    chunkWait: null, // the nextUpdate promise in flight
    chunkCycles: 0, // cycles in the last game chunk, 0 before the first nextUpdate
    cyclesSinceUpdate: Infinity, // cycles since the last power update seen; unknown until one is seen
    powerReading: "",
  };
  for (;;) {
    // in a gang, a pass runs right after each game chunk (nextUpdate, 0 GB), so tasks set now hold for the next chunk;
    // an order or job written meanwhile still wakes the lobe at once
    let waitMs = cfg.passMs;
    if (gangState.inGang) {
      if (!gangState.chunkWait) {
        waitForChunk(ns, gangState);
      }
      if (gangState.chunkWait) {
        await Promise.race([gangState.chunkWait, waitForWrite(ns, [COMMAND_PORTS["gang"], PORT["WORLD"]], cfg.passMs)]);
        waitMs = 0;
      } else {
        gangState.inGang = false;
      }
    }
    await kit.tick(waitMs);
    const order = kit.order;
    if (kit.stopping || (order && order.mode === "stop")) {
      let stopWhy = kit.stopWhy;
      if (!stopWhy) {
        stopWhy = "stop";
      }
      gangState.inGang = false;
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
      try {
        if (job.commandName === "create") {
          create(ns, kit, job);
        } else {
          kit.done(job.id, false, "unknownCmd");
        }
      } catch (err) {
        kit.error(`job:${job.commandName}`, err);
        kit.done(job.id, false, "noApi");
      }
    }
    if (!order || order.mode === "wait") {
      continue;
    }
    try {
      const result = runPass(
        ns,
        kit,
        gangState,
        order,
        cfg,
        Date.now(),
      );
      gangState.inGang = result.mode === "run";
      let doing = result.doing;
      if (!doing) {
        doing = { mode: result.mode, tasks: {} };
      }
      kit.report(result.state, {
        mode: result.mode,
        why: result.why,
        spent: gangState.spent,
        value: result.value,
        doing,
        keep: { key: gangState.key, spent: gangState.spent, ascensionsByMember: gangState.ascensionsByMember },
      });
    } catch (err) {
      let errorValue = err;
      if (err && err.message) {
        errorValue = err.message;
      }
      const msg = String(errorValue);
      if (msg !== gangState.lastErrorText || Date.now() - gangState.errorShownAt > 60000) {
        kit.error("pass", err); // one a minute per message
      }
      gangState.lastErrorText = msg;
      gangState.errorShownAt = Date.now();
      kit.report(IDLE, { mode: "error", why: "throw", spent: gangState.spent });
    }
  }
}
