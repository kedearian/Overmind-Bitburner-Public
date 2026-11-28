// lobe/sleeve.js: the sleeve lobe. It sets each duplicate body's task by one rule (lobe/sleeve/assign.js: recover while
// shock is over the switch, else serve the brain's requests) and buys The Covenant's bodies and memory inside the
// order's budget. It buys no sleeve augs. The brain sends requests {stat, rep, karma, blade}, hoursLeft (the node's
// hours left), a budget and the node's facts (want.node). It reads back supply, answers, doing and the wants to price.
// RAM 35.4 GB: getNumSleeves, getSleeve, getTask and five setTo* at 4 GB each, exec 1.3 (the hand drone/sleeve-shop.js
// answers on SLEEVE_REPLY), getPlayer 0.5.
// Gotchas:
//   An install sets every body to recovery; the next pass sets each task back.
//   One sleeve per faction or contract. The game throws "Sleeve n is already working for them"; free n and retry.
//   Use String.match, never RegExp `exec` (billed 1.3 GB as ns.exec).
//   getTask carries a Promise, so only plain fields are copied out.

import { startLobe, budgetState, answerRequests } from "/lobe/kit.js";
import { PORT, drain, openEnvelope, waitForWrite } from "/core/ports.js";
import { DEFAULTS } from "/lobe/sleeve-cfg.js";
import { GYM_TYPES, WORK_TYPES, SKILLS } from "/core/names.js";
import { requestRows, assignSleeves, answerRequest } from "/lobe/sleeve/assign.js";
import { covenantWants, covenantChain, freeSleeves, expRate, sleeveSupply } from "/lobe/sleeve/shop.js";
import { workSummary } from "/lobe/sleeve/rates.js";
import { fieldIfTruthy as fieldOf, finiteOrFallback as finiteOr, isFiniteNumber, textOrEmptyIfFalsy } from "/core/helpers.js";

const SKILL_KEYS = [...SKILLS, "intelligence"];
// "str" -> "strength"
const GYM_STAT = Object.fromEntries(Object.entries(GYM_TYPES).map(([statName, gymType]) => [gymType, statName]));
const CONTRACT_ACTION = "Take on contracts"; // SpecialBladeburnerActionTypeForSleeve values
const SPECIAL = { INFILTRATE: "Infiltrate Synthoids", SUPPORT: "Support main sleeve" };
const COVENANT = "The Covenant";
const SHOP_DRONE = "drone/sleeve-shop.js";

// an error's message as text
function errText(error) {
  let value = "";
  if (error) {
    value = error;
    if (error.message) {
      value = error.message;
    }
  }
  return String(value);
}

/** The state with no bodies read (no sleeve API, or a wait order). */
function unread(runState) {
  return {
    formatVersion: 2,
    count: null,
    sleeves: null,
    applied: [],
    refused: [],
    refusedTypes: runState.refusedTypes,
    wants: [],
    covenant: null,
    secondsUp: 0,
  };
}

/** A game task (getTask) as a task row, plain fields only. */
export function taskRow(task) {
  if (!task || typeof task !== "object") {
    return { kind: "idle" };
  }
  const taskType = task["type"];
  if (taskType === "RECOVERY") {
    return { kind: "recovery" };
  }
  if (taskType === "SYNCHRO") {
    return { kind: "sync" };
  }
  if (taskType === "CRIME") {
    return { kind: "crime", target: textOrEmptyIfFalsy(task.crimeType) };
  }
  if (taskType === "FACTION") {
    return { kind: "faction", target: textOrEmptyIfFalsy(task.factionName), type: textOrEmptyIfFalsy(task.factionWorkType) };
  }
  if (taskType === "COMPANY") {
    return { kind: "company", target: textOrEmptyIfFalsy(task.companyName) };
  }
  const classType = textOrEmptyIfFalsy(task.classType);
  if (taskType === "CLASS") {
    if (GYM_STAT[classType]) {
      return { kind: "gym", target: textOrEmptyIfFalsy(task.location), stat: GYM_STAT[classType] };
    }
    return { kind: "class", target: textOrEmptyIfFalsy(task.location), course: classType };
  }
  if (taskType === "BLADEBURNER") {
    if (task.actionType === "Contracts") {
      return { kind: "blade", action: CONTRACT_ACTION, contract: textOrEmptyIfFalsy(task.actionName) };
    }
    return { kind: "blade", action: textOrEmptyIfFalsy(task.actionName) };
  }
  if (SPECIAL[taskType]) {
    return { kind: "blade", action: SPECIAL[taskType] };
  }
  return { kind: "idle" };
}

/** Whether the game's task already is the row. A body at shock 0 is idle after recovery (the game stops the work): done. */
export function sameTask(task, row, shock) {
  if (row && task && row.kind === "recovery" && task.kind === "idle" && shock <= 0) {
    return true;
  }
  if (!row || !task || task.kind !== row.kind) {
    return false;
  }
  switch (row.kind) {
    case "recovery":
      return true;
    case "crime":
      return task.target === row.target;
    case "faction":
      return task.target === row.target && task.type === row.type;
    case "gym":
      return task.target === row.target && task.stat === row.stat;
    case "blade":
      return task.action === row.action;
    default:
      return false;
  }
}

// one finite number per key from the source table (0 when missing)
function pickNumbers(source, keys) {
  let table = {};
  if (source) {
    table = source;
  }
  return Object.fromEntries(keys.map((key) => [key, finiteOr(table[key], 0)]));
}

/** One sleeve's body for the report (getSleeve + its task). */
function bodyOf(i, info, task) {
  let mults = {};
  if (fieldOf(info, "mults")) {
    mults = fieldOf(info, "mults");
  }
  return {
    bodyIndex: i,
    shock: finiteOr(fieldOf(info, "shock"), 0),
    sync: finiteOr(fieldOf(info, "sync"), 0),
    memory: finiteOr(fieldOf(info, "memory"), 1),
    city: textOrEmptyIfFalsy(fieldOf(info, "city")),
    skills: pickNumbers(fieldOf(info, "skills"), SKILL_KEYS),
    exp: pickNumbers(fieldOf(info, "exp"), SKILL_KEYS),
    mults: { ...mults },
    task: task,
  };
}

/** Read every sleeve: {count, bodies} or null when the API refuses (no SF10). */
function readAll(ns) {
  let count;
  try {
    count = ns.sleeve.getNumSleeves();
  } catch {
    return null;
  }
  const bodies = [];
  for (let i = 0; i < count; i++) {
    try {
      const info = ns.sleeve.getSleeve(i);
      const task = taskRow(ns.sleeve.getTask(i));
      bodies.push(bodyOf(i, info, task));
    } catch {
      bodies.push(null);
    }
  }
  return { count: count, bodies: bodies };
}

/** Press one set* call for a row; true/false as the game answers (throws pass through). */
function press(ns, i, row) {
  const sleeveApi = ns.sleeve;
  switch (row.kind) {
    case "recovery":
      return sleeveApi.setToShockRecovery(i) === true;
    case "crime":
      return sleeveApi.setToCommitCrime(i, row.target) === true;
    case "faction":
      return sleeveApi.setToFactionWork(i, row.target, row.type) === true;
    case "gym": {
      let gymType = row.stat;
      if (GYM_TYPES[row.stat]) {
        gymType = GYM_TYPES[row.stat];
      }
      return sleeveApi.setToGymWorkout(i, row.target, gymType) === true;
    }
    case "blade":
      return sleeveApi.setToBladeburnerAction(i, row.action) === true;
    default:
      return false;
  }
}

/** Apply one row to sleeve i. ctx = {ns, st, bodies, applied}. "" when set, else a refusal word. */
function applyRow(ctx, i, row) {
  const ns = ctx.ns;
  const runState = ctx.runMemory;
  if (!ctx.bodies[i]) {
    return "noSleeve";
  }
  if (row.kind === "faction") {
    let refusedList = [];
    if (runState.refusedTypes[row.target]) {
      refusedList = runState.refusedTypes[row.target];
    }
    if (refusedList.includes(row.type)) {
      return "workTypeRefused";
    }
  }
  for (let round = 0; round < 2; round++) {
    try {
      if (press(ns, i, row)) {
        return "";
      }
      if (row.kind === "faction") {
        // false with no throw: this faction offers no such work. Offers never change.
        if (!runState.refusedTypes[row.target]) {
          runState.refusedTypes[row.target] = [];
        }
        const list = runState.refusedTypes[row.target];
        if (!list.includes(row.type)) {
          list.push(row.type);
        }
        return "workTypeRefused";
      }
      return `${row.kind}Refused`;
    } catch (err) {
      const text = errText(err);
      const held = text.match(/Sleeve (\d+) is already (?:working for them|performing that action)/i);
      let other = -1;
      if (held) {
        other = Number(held[1]);
      }
      if (round === 0 && Number.isInteger(other) && other >= 0 && other !== i) {
        // a reorder: the holder's own row moved on, so free it and take the seat
        try {
          ns.sleeve.setToShockRecovery(other);
        } catch {
          /* the retry says */
        }
        if (ctx.bodies[other]) {
          ctx.bodies[other].task = { kind: "recovery" };
        }
        // the holder is no longer on its set, so it leaves applied
        if (ctx.applied && ctx.applied.includes(other)) {
          ctx.applied.splice(ctx.applied.indexOf(other), 1);
        }
        continue;
      }
      if (/without being a member/i.test(text)) {
        return "notMember";
      }
      if (row.kind === "faction") {
        // for example the gang's own faction
        runState.refusedTypes[row.target] = [...WORK_TYPES];
        return "workTypeRefused";
      }
      return `${row.kind}Refused`;
    }
  }
}

const EXIT_WAIT_MS = 50; // a hand's reply lands before its RAM frees: a noRoom exec waits this and retries once (lobe/corp.js runChild)

/** Exec one hand (on our host, else home: home holds every file) and wait for its done on SLEEVE_REPLY. -> {ok, why, data}. */
async function runDrone(ns, kit, runState, file, args, cfg) {
  runState.requestCount += 1;
  const id = `${kit.pid}-${runState.requestCount}`;
  let pid = 0;
  for (let tries = 0; !pid && tries < 2; tries++) {
    if (tries) {
      await ns.asleep(EXIT_WAIT_MS);
    }
    for (const host of [...new Set([kit.host, "home"])]) {
      try {
        pid = ns.exec(
          file,
          host,
          { threads: 1, temporary: true },
          id,
          JSON.stringify(args),
        );
      } catch {
        pid = 0;
      }
      if (pid) {
        break;
      }
    }
  }
  if (!pid) {
    return { ok: false, why: `noRoom file=${file}`, data: null };
  }
  const end = Date.now() + cfg.droneTimeoutMs;
  for (;;) {
    for (const raw of drain(ns, PORT["SLEEVE_REPLY"])) {
      const msg = openEnvelope(raw, { kinds: ["done"] });
      if (msg && msg.body.id === id) {
        return { ok: msg.body.ok === true, why: textOrEmptyIfFalsy(msg.body.why), data: msg.body.data };
      }
    }
    if (Date.now() >= end) {
      return { ok: false, why: `timeout file=${file}`, data: null };
    }
    await waitForWrite(ns, [PORT["SLEEVE_REPLY"]], end - Date.now());
  }
}

/** The Covenant's buys this pass, inside the budget. Returns the wants the brain should price. */
async function buys(ns, kit, runState, order, money, cfg, factions, list) {
  let want = {};
  if (order.want) {
    want = order.want;
  }
  let node = {};
  if (want.node) {
    node = want.node;
  }
  const wants = [];
  function moneyLeft() {
    return Math.max(0, money.budget - runState.spent);
  }
  const mayBuy = !(kit.safe || order.mode !== "run");
  function spendable() {
    if (!mayBuy) {
      return 0;
    }
    return moneyLeft();
  }
  // The Covenant (BN10 only, once joined): memory on owned bodies first, then the next body and its memory.
  // With want.waitSleeves, every buy the budget covers goes to the hand in one run; otherwise only the first.
  const covenantList = covenantWants(
    list,
    node.bitNodeNumber,
    node.sf10,
    cfg.memoryTarget,
  );
  const joined = factions.includes(COVENANT);
  // listed joined or not: the brain's hold prices its next buy (brain/covenant.js)
  for (const wantItem of covenantList) {
    wants.push(wantItem);
  }
  // a 1e-6 slack on the money, so a budget equal to a price is not blocked by rounding
  let chain = [];
  if (joined && spendable() > 0) {
    chain = covenantChain(covenantList, spendable() + finiteOr(order.budget, 0) * 1e-6);
  }
  if (chain.length) {
    const ops = chain.map((wantItem) => {
      if (wantItem.what === "sleeve") {
        return { operationName: "sleeve" };
      }
      return { operationName: "memory", bodyIndex: wantItem.bodyIndex, buyCount: wantItem.buyCount };
    });
    let droneArgs;
    if (want.waitSleeves === true) {
      droneArgs = { ops: ops };
    } else {
      droneArgs = { ...ops[0] };
    }
    const result = await runDrone(
      ns,
      kit,
      runState,
      SHOP_DRONE,
      droneArgs,
      cfg,
    );
    let got;
    if (result.data && Array.isArray(result.data.got)) {
      got = result.data.got.length;
    } else if (result.ok) {
      got = 1;
    } else {
      got = 0;
    }
    let boughtCost = 0;
    for (const wantItem of chain.slice(0, got)) {
      boughtCost = boughtCost + wantItem.cost;
    }
    runState.spent += boughtCost;
    let line = "refused";
    if (result.ok) {
      line = `bought ${got}`;
    }
    kit.decide("covenant", line, { why: result.why, got: got, spent: runState.spent });
  }
  return wants;
}

// the target a decision line names: the row's target, else its action, else the fallback
function targetText(row, fallback) {
  if (row.target) {
    return row.target;
  }
  if (row.action) {
    return row.action;
  }
  return fallback;
}

// a body's line in doing: its task kind, and the request it serves
function doingText(plan) {
  let requestText = "";
  if (plan.request) {
    requestText = ` <- ${plan.request}`;
  }
  return `${plan.kind}${requestText}`;
}

/** One pass under an order: read, decide every body's task, apply what differs, buy inside the budget, report. */
export async function runPass(ns, kit, order, cfg, runState, now) {
  const reading = readAll(ns);
  if (!reading) {
    return {
      state: unread(runState),
      why: "noSleeveApi",
      answers: [],
      supply: null,
    };
  }
  const list = reading.bodies.filter(Boolean);
  const player = ns.getPlayer();
  function readKeep(keep) {
    if (keep && keep.refusedTypes && !runState.keepRead) {
      runState.refusedTypes = { ...keep.refusedTypes };
    }
    runState.keepRead = true;
  }
  const money = budgetState(
    runState,
    order,
    kit.orderBoot,
    readKeep,
  );
  let want = {};
  if (order.want) {
    want = order.want;
  }
  let node = {};
  if (want.node) {
    node = want.node;
  }
  let factions = [];
  if (Array.isArray(player.factions)) {
    factions = player.factions;
  }
  let nodeMults = {};
  if (node.mults) {
    nodeMults = node.mults;
  }
  const ctx = {
    hoursLeft: finiteOr(order.hoursLeft, 0),
    nodeRep: nodeMults.FactionWorkRepGain,
    sf15: finiteOr(node.sf15, 0),
    refused: runState.refusedTypes,
    safe: kit.safe,
  };
  const plans = assignSleeves(list, requestRows(order.requests), ctx);
  const applied = [];
  const refused = [];
  const applyContext = {
    ns: ns,
    runMemory: runState,
    bodies: reading.bodies,
    applied: applied,
  };
  let sets = 0;
  for (const [place, row] of plans.entries()) {
    const bodyIndex = list[place].bodyIndex;
    const body = reading.bodies[bodyIndex];
    if (sameTask(body.task, row, body.shock)) {
      applied.push(bodyIndex);
      continue;
    }
    if (sets >= cfg.maxSetsPerTick) {
      break;
    }
    sets += 1;
    const why = applyRow(applyContext, bodyIndex, row);
    if (why) {
      refused.push({ bodyIndex: bodyIndex, why: why });
      kit.decide(`refuse:${bodyIndex}`, `skip ${row.kind} ${bodyIndex}`, { why: why, target: targetText(row, "none") });
      continue;
    }
    const { request, why: _why, ...task } = row;
    body.task = task;
    applied.push(bodyIndex);
    let requestText = "none";
    if (request) {
      requestText = request;
    }
    kit.decide(`set:${bodyIndex}`, `${row.kind} ${bodyIndex}`, { target: targetText(row, row.kind), request: requestText });
  }
  // measured exp per body since first sight; a drop in exp (an install) restarts it. The rate feeds supply.stat.
  const rates = list.map((body) => {
    const firstSight = runState.firstExpSeen[body.bodyIndex];
    if (!firstSight || SKILLS.some((skill) => finiteOr(body.exp[skill], 0) < finiteOr(firstSight.exp[skill], 0))) {
      runState.firstExpSeen[body.bodyIndex] = { at: now, exp: { ...body.exp } };
      return null;
    }
    return expRate(
      firstSight,
      body,
      now,
      cfg.measureS,
    );
  });
  const wants = await buys(
    ns,
    kit,
    runState,
    order,
    money,
    cfg,
    factions,
    list,
  );
  const state = {
    formatVersion: 2,
    count: reading.count,
    sleeves: reading.bodies,
    applied: applied,
    refused: refused,
    refusedTypes: runState.refusedTypes,
    wants: wants,
    covenant: {
      joined: factions.includes(COVENANT),
      bought: Math.max(0, reading.count - freeSleeves(node.bitNodeNumber, node.sf10)),
      left: covenantWants(
        list,
        node.bitNodeNumber,
        node.sf10,
        cfg.memoryTarget,
      ).length,
    },
    secondsUp: Math.round((now - runState.startedAt) / 1000),
    plans: plans.map((plan, place) => ({
      bodyIndex: list[place].bodyIndex,
      kind: plan.kind,
      request: plan.request,
      why: plan.why,
    })),
  };
  // the supply also carries the bodies' faction rep a second and their task counts (rates.js workSummary)
  const factionRows = requestRows(order.requests).filter((row) => row.kind === "faction");
  const favor = Object.fromEntries(factionRows.map((row) => [row.faction, row.favor]));
  const expSupply = sleeveSupply(list, rates);
  let supply = expSupply;
  if (expSupply) {
    supply = {
      ...expSupply,
      ...workSummary(
        list,
        favor,
        ctx.nodeRep,
        ctx.sf15,
      ),
    };
  }
  const doing = Object.fromEntries(plans.map((plan, place) => [list[place].bodyIndex, doingText(plan)]));
  const handlers = {};
  for (const kind of ["stat", "rep", "karma", "blade"]) {
    handlers[kind] = (request) => answerRequest(request, plans);
  }
  const answers = answerRequests(order, handlers);
  return {
    state: state,
    why: `applied=${applied.length} refused=${refused.length} spent=${Math.round(runState.spent)}`,
    answers: answers,
    supply: supply,
    doing: doing,
  };
}

/** @param {NS} ns */
export async function main(ns) {
  const kit = startLobe(ns, { name: "sleeve", reportMs: DEFAULTS.reportMs });
  let cfg = { ...DEFAULTS };
  const runState = {
    key: "",
    spent: 0,
    refusedTypes: {},
    keepRead: false,
    firstExpSeen: {},
    requestCount: 0,
    startedAt: Date.now(),
  };
  for (;;) {
    await kit.tick(cfg.intervalMs);
    const order = kit.order;
    if (kit.stopping || (order && order.mode === "stop")) {
      let stopReason = "stop";
      if (kit.stopWhy) {
        stopReason = kit.stopWhy;
      }
      kit.bye(stopReason);
      return;
    }
    for (const job of kit.jobs) {
      kit.done(job.id, false, "unknownCmd");
    }
    if (!order) {
      continue;
    }
    let orderCfg = {};
    if (order.configuration) {
      orderCfg = order.configuration;
    }
    cfg = { ...DEFAULTS, ...orderCfg };
    try {
      if (order.mode === "wait") {
        kit.report(unread(runState), { why: "wait" });
        continue;
      }
      const out = await runPass(
        ns,
        kit,
        order,
        cfg,
        runState,
        Date.now(),
      );
      const keep = { key: runState.key, spent: runState.spent, refusedTypes: runState.refusedTypes };
      let doing = null;
      if (out.doing) {
        doing = out.doing;
      }
      kit.report(out.state, {
        why: out.why,
        spent: runState.spent,
        supply: out.supply,
        answers: out.answers,
        doing: doing,
        keep: keep,
      });
    } catch (err) {
      kit.error("pass", err);
    }
  }
}
