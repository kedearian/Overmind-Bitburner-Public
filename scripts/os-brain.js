// os-brain.js: the brain, a fixed checklist over the engines.
// One pass every 2 s or on a doorbell: hear the bus, read the world, find the step; then the sequence in flight, else
// the breach, else the install, else the orders, the placement and one job. Talk (orders, liveness, kills) every pass.
// Start: `run os-brain.js --full-auto` (or --gated); a relaunch is flagless (the mode block).
// RAM <= 5.75 GB: the ns calls ride brain/world.js, brain/lobes.js, brain/lifecycle.js; a new one here costs RAM the
// 8 GB opening does not have (a name after a dot that matches an ns function bills it too).

import { readIndex, newIndex, getBlock, setBlock, writeIndex, readJson, appendRing } from "/core/state.js";
import { PORT, BODY_VERSION, makeEnvelope, publish } from "/core/ports.js";
import { makeLog } from "/core/log.js";
import { makeLobeTable, tableFromBlocks, tableToBlocks, setOrder, launchLobe, sendOrders, stopLobe, checkLobes, staleLobes, KILL_DRONE } from "/brain/lobes.js";
import { resolveMode, recoverIndex, wakeSwitches, readDeployStamp, makeDeployWatch, checkDeploy, rebootNow, waitForDoorbell } from "/brain/lifecycle.js";
import { drainInbox, fileBatch, seedBoxes, keepFile, JOBS_FILE, ERRORS_FILE, RING_LINES } from "/brain/inbox.js";
import { readWorld, rootAll, rootDue, nodeLevel } from "/brain/world.js";
import { sourceFileLevels } from "/core/formulas.js";
import { planPlace, homeHeldGb } from "/plan/place.js";
import { onExploitsPress, exploitRunStep, onExploitRunDone } from "/brain/exploits.js";
import { stepOf, routeOf, canLeaveNode, isSleeveHoldNode, incomeWindowFull, goBonusRise } from "/brain/steps.js";
import { reserveParts, heldPurchases, augBatch, installRule, repTarget, bankTotal, incomeOf, pillCashKept } from "/brain/rules.js";
import { covenantWait, covenantMark, climbTarget, climbStep, CLIMB_LEGS } from "/brain/covenant.js";
import { ordersFor, waitsOnBribe } from "/brain/orders.js";
import { freeCash } from "/brain/market.js";
import { sendJobs, runDrones, runOnFreeHost, hostsWithRoomFor, recordDone, homeFreeGb, screenHeld, infiltrationRequest } from "/brain/jobs.js";
import { idleSequence, startInstall, startBreach, runSequence, logTickLine, logStepChange, logCovenantChange, cashPromised, installHoldUntil } from "/brain/sequence.js";
import { buildView, stampFeats, recordSpend, barEaseSeconds } from "/brain/view.js";
import { generationBody } from "/plan/dnet/book.js";

export const BRAIN_GB = 5.75;
const MIN_MS = 500; // a pass at most every 0.5 s
const PASS_MS = 2000; // and at least every 2 s
// ack, stale, dead and bye waits (ms)
const TALK = {
  ackMs: 15000,
  staleMinMs: 15000,
  deadMs: 60000,
  byeWaitMs: 30000,
};
const KEEP_ANY_NODE = ["go", "dnet"]; // their keeps hold on any node

/** @param {NS} ns */
export async function main(ns) {
  ns.disableLog("ALL");
  const flags = ns.flags([["full-auto", false], ["gated", false]]);
  const brainState = wakeBrain(ns, flags, readDeployStamp(ns), Date.now()); // the stamp is read before the first await
  for (;;) {
    try {
      runPass(ns, brainState, Date.now());
    } catch (error) {
      brainState.log.error("pass", error);
    }
    await ns.asleep(MIN_MS);
    await waitForDoorbell(ns, PASS_MS - MIN_MS);
  }
}

/** The brain's memory: the index blocks kept across an install, the rest fresh. */
export function wakeBrain(ns, flags, stamp, now) {
  const reset = ns.getResetInfo();
  const nodeKey = `${reset.currentNode}.${nodeLevel(reset.currentNode, sourceFileLevels(reset.ownedSF))}`;
  const game = {
    epoch: reset.lastAugReset,
    node: nodeKey,
    boot: now,
    nodeStart: reset.lastNodeReset,
  };
  const oldIndex = readIndex(ns);
  let index = oldIndex;
  if (!index) {
    index = newIndex({ at: now, ...game });
  }
  // a node change after our breach is a win: the old node ran from its start to the new node's start
  let previousNode = null;
  let breachedBefore = false;
  if (oldIndex) {
    const sequenceBlock = getBlock(oldIndex, "sequence", now);
    if (sequenceBlock && sequenceBlock.kind === "breach") {
      breachedBefore = true;
    }
  }
  if (breachedBefore) {
    previousNode = { node: oldIndex.node, start: oldIndex.nodeStart };
  }
  const kase = recoverIndex(oldIndex, game).bootCase;
  if (previousNode && kase === "node") {
    let hours = null;
    if (Number.isFinite(previousNode.start)) {
      hours = Math.round((game.nodeStart - previousNode.start) / 36e3) / 100;
    }
    let previousStart = previousNode.start;
    if (previousStart === undefined) {
      previousStart = null;
    }
    const wonRow = [previousNode.node, previousStart, game.nodeStart, hours, null, true];
    let wonSoFar = getBlock(index, "won", now);
    if (!wonSoFar) {
      wonSoFar = [];
    }
    const wonRows = [...wonSoFar, wonRow].slice(-40);
    setBlock(index, "won", 1, wonRows, { at: now });
  }
  const mode = resolveMode(flags, getBlock(index, "mode", now));
  setBlock(index, "mode", 1, { mode: mode.mode, why: mode.why }, { at: now });
  // the saved blocks and the data files, read in this order
  const switches = wakeSwitches(getBlock(index, "switches", now), nodeKey, kase);
  let seq = getBlock(index, "sequence", now);
  if (!seq) {
    seq = idleSequence();
  }
  let feats = getBlock(index, "feats", now);
  if (!feats) {
    feats = {};
  }
  let boxesSince = game.nodeStart;
  if (!boxesSince) {
    boxesSince = 0;
  }
  const boxes = seedBoxes(ns, boxesSince);
  let augs = readJson(ns, "data/os-augs.txt");
  if (!augs) {
    augs = {};
  }
  const facs = readJson(ns, "data/os-factions.txt");
  const blade = readJson(ns, "data/os-blade.txt");
  const frags = readJson(ns, "data/os-fragments.txt");
  const stockFile = readJson(ns, "data/os-stocks.txt");
  let stocks = null; // BN8's push (orders.js)
  if (stockFile && stockFile.stocks) {
    stocks = stockFile.stocks;
  }
  let won = getBlock(index, "won", now);
  if (!won) {
    won = [];
  }
  let cctBad = getBlock(index, "badContracts", now);
  if (!cctBad) {
    cctBad = [];
  }
  const brainState = {
    boot: now,
    epoch: game.epoch,
    nodeKey,
    nodeStart: game.nodeStart,
    pass: 0,
    stateIndex: index,
    indexWriteMemo: {},
    mode: mode.mode,
    brainGb: BRAIN_GB,
    stamp: stamp.at,
    code: stamp.code,
    watch: makeDeployWatch(stamp),
    rootMemo: {},
    switches: switches,
    installSequence: seq,
    feats: feats,
    boxes: boxes,
    augs: augs,
    factionTable: facs,
    blade: blade,
    fragmentTable: frags,
    stocks: stocks,
    won: won,
    factions: {},
    queued: null,
    backdoors: {},
    sent: {},
    solveTried: {},
    keeps: {},
    badContracts: cctBad,
    dones: [],
    answers: [],
    place: null,
  };
  brainState.keepOf = (name) => {
    return keepOf(ns, brainState, name);
  };
  brainState.lobeTable = makeLobeTable({ boot: now, epoch: game.epoch, stamp: stamp.at });
  tableFromBlocks(brainState.lobeTable, getBlock(index, "lobes", now), getBlock(index, "jobs", now), now);
  const logHeader = {
    pid: ns.pid,
    boot: now,
    epoch: game.epoch,
    messageNumber: 0,
  };
  brainState.log = makeLog(ns, "brain", "home", logHeader);
  brainState.log.term(`Overmind online: ${kase}, node ${nodeKey}, ${brainState.mode}.`);
  return brainState;
}

/** A lobe's resume data from its keep file, this node's only (go's and dnet's hold anywhere); read once a boot. */
function keepOf(ns, brainState, name) {
  if (!(name in brainState.keeps)) {
    const keepData = readJson(ns, keepFile(name));
    let isOurs = false;
    if (keepData && (keepData.node === brainState.nodeKey || KEEP_ANY_NODE.includes(name))) {
      isOurs = true;
    }
    if (isOurs && keepData.data !== undefined) {
      brainState.keeps[name] = keepData.data;
    } else {
      brainState.keeps[name] = null;
    }
  }
  return brainState.keeps[name];
}

/** One pass, in the order the header gives. */
export function runPass(ns, brainState, now) {
  brainState.pass += 1;
  hear(ns, brainState, now);
  deployWatch(ns, brainState, now);
  let nodeStart = brainState.nodeStart;
  if (!nodeStart) {
    nodeStart = now;
  }
  brainState.played = (now - nodeStart) / 3600e3;
  const world = readWorld(ns, brainState, now);
  brainState.lastWorld = world;
  world.pageRead = brainState.switches.pageRead; // the Eye's PAGE switch: market.js pageNode reads it
  world.fragmentTable = brainState.fragmentTable; // the fragment table: the Stanek accept prices the node's board (steps.js giftPays)
  // the node's top income, the door rule's (rules.js doorPays), from a full 5-minute window only (steps.js incomeWindowFull)
  if (incomeWindowFull(world)) {
    let topSoFar = Number(brainState.feats.incomeTop);
    if (!topSoFar) {
      topSoFar = 0;
    }
    let income = incomeOf(world);
    if (!income) {
      income = 0;
    }
    brainState.feats.incomeTop = Math.max(topSoFar, income);
  }
  if (world.net.hosts.length && rootDue(brainState.rootMemo, world.net.hosts, world.net.programs)) {
    rootAll(ns, world.net.hosts, world.net.programs);
  }
  // the hold's last progress reading (brain/covenant.js), kept in the node's feats across restarts and installs
  let lastMark = brainState.feats.covenantReading;
  if (!lastMark) {
    lastMark = null;
  }
  const covenantReading = covenantMark(world, lastMark, now, brainState.augs);
  brainState.feats.covenantReading = covenantReading;
  brainState.covenantReading = covenantReading;
  const step = stepOf(world, routeForceOf(brainState));
  brainState.feats.goRiseMark = goBonusRise(world, step); // the IPvGO bonus on the step's stat and when it last rose: the install's hold (steps.js goHold)
  // the pass's plan, computed once and read by the orders, the jobs and the view
  const list = heldPurchases(step, world, brainState.augs);
  const reservePart = reserveParts(step, world, brainState.augs, list)[0];
  // the cash a gift may take and infiltration's rate (jobs.js giftOf): where that gift goes, the corp bribes none (rules.js cashGives)
  world.giftFree = freeCash(world, reservePart[0]);
  world.giftKeep = pillCashKept(step, world, brainState.augs); // BN8 PILL: the bank a gift leaves for the pill batch's NeuroFlux levels (rules.js)
  // the job sendJobs named on the last pass: the free cash pays it before a gift (rules.js cashGives)
  if (brainState.namedJob) {
    world.named = brainState.namedJob;
  } else {
    world.named = null;
  }
  if (brainState.switches.infilAuto !== false) {
    world.tradeRepPerS = brainState.infilRepPerS;
  } else {
    world.tradeRepPerS = null;
  }
  const wait = covenantWait(world, brainState.switches.waitSleeves === true, brainState.augs, brainState.covenantReading); // the Covenant leg (brain/covenant.js), or null
  // the hold's climb: NeuroFlux's rep while its levels would save gym time (brain/covenant.js), else the step's own
  let target = null;
  if (CLIMB_LEGS.includes(wait)) {
    target = climbTarget(step, world, brainState.augs);
  }
  if (!target) {
    target = repTarget(step, world, brainState.augs);
  }
  let firstBuy = list[0];
  if (!firstBuy) {
    firstBuy = null;
  }
  const plan = { wait, list, buy: firstBuy };
  // the faction this pass's infiltration run trades for, null on a money run: the install rule, the sleeves' doors and the
  // gifts count the trades there only (rules.js doorRate, giftGoes)
  const { ask } = infiltrationRequest(step, world, brainState, target, plan.buy, world.tradeRepPerS);
  if (ask && ask.kind === "rep") {
    world.infil.faction = ask.faction;
  } else {
    world.infil.faction = null;
  }
  let reserve = 0;
  let batch = null;
  let rule = null;
  if (brainState.installSequence.kind) {
    placeLobes(ns, brainState, world, step, 0, target, plan, now); // a lost lobe comes back mid-sequence: the screen lobe presses without SF4
  }
  // an open win goes before an install not yet pressed
  let win = false;
  if (canLeaveNode(world, step.route) && (brainState.mode === "full-auto" || brainState.winNow) && wait === null) {
    win = true;
  }
  const seq = brainState.installSequence;
  let winSkipsInstall = false;
  if (win && seq.kind === "install" && seq.stage !== "press") {
    winSkipsInstall = true;
  }
  if (seq.kind && !winSkipsInstall) {
    runSequence(ns, brainState, world, step, now);
  } else if (win) {
    startBreach(ns, brainState, world, step, now);
  } else {
    reserve = reservePart[0];
    if (reserve > 0) {
      plan.reserveFor = reservePart[1];
    } else {
      plan.reserveFor = null;
    }
    let batchStep = step;
    if (wait === "neuroflux") {
      batchStep = climbStep(world);
    }
    batch = augBatch(world, batchStep, brainState.augs, bankTotal(world) - cashPromised(brainState)); // cash a running drone may still spend is not the batch's
    // every Covenant leg but "neuroflux" holds the install (it resets the gym's stats and drops The Covenant); KILL INSTALL holds it a while
    const holdUntil = installHoldUntil(brainState, world);
    const bribingNow = waitsOnBribe(batchStep, world, brainState.augs, target, batch);
    const fourSRoom = hostsWithRoomFor(brainState, world, "drone/buy-4s-api.js").length > 0;
    const fourSHold = Boolean(brainState.installSequence.fourS);
    const ruleInputs = {
      wait,
      holdUntil,
      now,
      bribing: bribingNow,
      fourSRoom,
      fourSHold,
    };
    rule = installRule(batch, step, world, brainState.augs, ruleInputs);
    plan.batch = batch;
    brainState.lastBatch = batch;
    world.installReadySeconds = rule.installReadySeconds; // a ready install's time: a cloud buy pays back before it (market.js cloudLife)
    // the planned install: the stock lobe opens nothing it cannot earn back by then
    if (rule.hold) {
      plan.installS = null;
    } else {
      plan.installS = barEaseSeconds(rule, world);
    }
    // HANDS holds every job, the install's rep read too: no install starts while it is on
    if (brainState.installNow && !screenHeld(brainState)) {
      startInstall(brainState, { install: false, gate: null }, now, world, step, batch, target);
    } else if (rule.install && !screenHeld(brainState)) {
      startInstall(brainState, rule, now, world, step, batch, target);
    } else {
      act(ns, brainState, world, step, reserve, target, plan, now);
    }
  }
  logStepChange(ns, brainState, world, step); // a step change, stamped once
  logCovenantChange(ns, brainState, world, wait); // a WAIT SLEEVES leg change, stamped once
  logTickLine(ns, brainState, world, step, rule, now, target, reserve, plan.reserveFor); // the tick and install lines in os-log.txt
  brainState.installNow = false;
  brainState.winNow = false;
  talk(ns, brainState, world, now);
  stampFeats(brainState, world, now);
  const eyeView = buildView(brainState, world, step, batch, rule, target, reserve, plan);
  publishAll(ns, brainState, world, eyeView, now);
  save(ns, brainState, world, step, now);
}

/** Drain INBOX and ERRORS: lobe ups and reports to the table, dones folded, the Eye's requests to REQUEST_HANDLERS. */
function hear(ns, brainState, now) {
  brainState.dones = [];
  try {
    const events = fileBatch(ns, brainState, drainInbox(ns), now, REQUEST_HANDLERS);
    for (const done of events.dones) {
      let cmd = null;
      if (done.jobRecord) {
        cmd = done.jobRecord.commandName;
        if (!cmd) {
          cmd = done.jobRecord.tag;
        }
      }
      const record = { ...done, commandName: cmd };
      brainState.dones.push(record);
      recordDone(brainState, record, now);
      recordSpend(brainState, record, now);
      onExploitRunDone(brainState, done, now);
    }
    for (const name of events.keeps) {
      delete brainState.keeps[name]; // a fresh keep file: read again when next wanted
    }
  } catch (error) {
    brainState.log.error("bus", error);
  }
}

/** No sequence and no install: the orders, the placement, one job and the drone runs. */
function act(ns, brainState, world, step, reserve, target, plan, now) {
  placeLobes(ns, brainState, world, step, reserve, target, plan, now);
  if (brainState.exploitRun) {
    exploitRunStep(ns, brainState, now); // the SF -1 click's run: it holds the page while it goes
  }
  sendJobs(step, world, reserve, brainState, ns, now, target, plan);
  runDrones(step, world, reserve, brainState, ns, now);
  restartStale(ns, brainState, now);
}

/** The GB home grants the dnet farm in a placement, 0 when none. */
function farmGrantOf(placement) {
  if (!placement.homeGrants) {
    return 0;
  }
  const grant = placement.homeGrants["dnet:farm"];
  if (!grant) {
    return 0;
  }
  return grant;
}

/** The wanted lobes placed (plan/place.js), launched or stopped, the thralls copied, every order set. */
function placeLobes(ns, brainState, world, step, reserve, target, plan, now) {
  const lobeOrders = ordersFor(step, world, reserve, brainState, target, plan);
  const placement = planPlace({
    world: world,
    plans: { lobes: lobeOrders },
    prev: { place: brainState.place },
    dones: brainState.dones,
  });
  brainState.place = placement;
  world.net.homeHeldGb = homeHeldGb(placement); // the drones this pass keep off the pads home holds (brain/jobs.js homeFreeGb)
  brainState.orders = lobeOrders.orders; // the Eye's systems block reads what each lobe was told
  brainState.lobeOff = lobeOrders.off; // and why a lobe is off
  if (lobeOrders.orders.hgw) {
    if (placement.hgwPool) {
      lobeOrders.orders.hgw.want.pool = placement.hgwPool;
    } else {
      lobeOrders.orders.hgw.want.pool = [];
    }
  }
  // the farm: what home holds; room: what it may launch into now (place.js 7b)
  let farmPad;
  if (placement.pads) {
    farmPad = placement.pads.find((pad) => pad.key === "dnet:farm");
  }
  if (lobeOrders.orders.dnet) {
    const farmGrant = farmGrantOf(placement);
    let farmRoom = 0;
    if (farmPad) {
      farmRoom = farmPad.room;
    }
    lobeOrders.orders.dnet.want.farm = { ramGigabytes: Math.floor(farmGrant), room: farmRoom };
  }
  // an install's sequence owns the orders (hold, liquidate): a lobe that holds one keeps it
  function sequenceOwnsOrder(name) {
    if (brainState.installSequence.kind !== "install") {
      return false;
    }
    const row = brainState.lobeTable.rows[name];
    if (row && row.order) {
      return true;
    }
    return false;
  }
  for (const [name, order] of Object.entries(lobeOrders.orders)) {
    if (!sequenceOwnsOrder(name)) {
      setOrder(brainState.lobeTable, name, order, now);
    }
  }
  let launches = placement.launch;
  if (!launches) {
    launches = [];
  }
  for (const wanted of launches) {
    const row = brainState.lobeTable.rows[wanted.name];
    if (row && row.pid) {
      continue;
    }
    if (launchLobe(ns, brainState.lobeTable, wanted.name, wanted, now)) {
      brainState.lobeTable.rows[wanted.name].ramGigabytes = wanted.ramGigabytes;
    }
  }
  let stops = placement.stop;
  if (!stops) {
    stops = [];
  }
  for (const stopping of stops) {
    stopLobe(ns, brainState.lobeTable, stopping.name, stopping.cause, now);
  }
  if (placement.copy) {
    runOnFreeHost(ns, brainState, world, "drone/copy.js", [JSON.stringify(placement.copy)], "copy", now);
  }
}

/** Orders due, liveness, kills; a job past its deadline folds as a failed done. Every pass. */
function talk(ns, brainState, world, now) {
  sendOrders(ns, brainState.lobeTable, now, TALK.ackMs);
  const health = checkLobes(brainState.lobeTable, now, TALK);
  // a kill waits until a kill drone takes it (busy, no room), so no lobe runs on beside its replacement
  let kills = brainState.kills;
  if (!kills) {
    kills = [];
  }
  brainState.kills = [...new Set([...kills, ...health.kills])];
  if (brainState.kills.length && runOnFreeHost(ns, brainState, world, KILL_DRONE, brainState.kills, "kill", now)) {
    brainState.kills = [];
  }
  // no dnet lobe: its farm on home retires (worker/dnet/farm.js exits on another gen), so no orphaned farm holds home
  // RAM that placement does not count
  const dnetRow = brainState.lobeTable.rows.dnet;
  if (!(dnetRow && dnetRow.pid)) {
    publish(ns, PORT["DNET_GEN"], generationBody(0));
  }
  for (const job of health.failed) {
    let cmd = job.commandName;
    if (!cmd) {
      cmd = job.tag;
    }
    const failedBody = {
      id: job.id,
      ok: false,
      why: "deadline",
      data: null,
    };
    const record = { commandName: cmd, jobRecord: job, body: failedBody };
    recordDone(brainState, record, now);
    onExploitRunDone(brainState, record, now); // a lost exploits job ends the SF -1 run and frees the screen
  }
  const lateRows = [];
  for (const job of health.failed) {
    if (job.file) {
      const lateRow = {
        at: now,
        box: "jobs",
        id: job.id,
        commandName: job.tag,
        ok: false,
        why: "deadline",
        durationMs: now - job.at,
      };
      lateRows.push(JSON.stringify(lateRow));
    }
  }
  appendRing(ns, JOBS_FILE, lateRows, RING_LINES.box); // a drone past its deadline sends no done: its jobs row, as inbox.js writes one
}

/** A new deploy stamp: adopt it when the brain's code did not move (the moved lobes restart), else reboot. */
function deployWatch(ns, brainState, now) {
  const stamp = readDeployStamp(ns);
  const decision = checkDeploy(brainState.watch, stamp, now);
  if (decision.adopt) {
    brainState.lobeTable.stamp = stamp.at;
    brainState.stamp = stamp.at;
    brainState.code = stamp.code;
    if (brainState.place) {
      brainState.place = { ...brainState.place, copied: [] }; // the thralls hold the old files: copy again
    }
  } else if (decision.reboot) {
    brainState.lobeTable.jobSeq += 1;
    let droneHost = brainState.place;
    if (brainState.place) {
      droneHost = brainState.place.droneHost;
    }
    rebootNow(ns, `reboot-${brainState.lobeTable.jobSeq}`, droneHost);
  }
}

/** One lobe a pass whose code the stamp moved: stopped, so placement starts it again on the new code. */
function restartStale(ns, brainState, now) {
  if (brainState.pass < 3 || brainState.installSequence.kind) {
    return;
  }
  const oneIsStopping = Object.values(brainState.lobeTable.rows).some((row) => row.pid && row.stopAt);
  if (oneIsStopping) {
    return;
  }
  const name = staleLobes(brainState.lobeTable, brainState.stamp, brainState.code)[0];
  if (name) {
    stopLobe(ns, brainState.lobeTable, name, "deploy", now);
  }
}

/** WORLD (every lobe peeks it: the header, the answers, cash, rep readings, played) and EYE_VIEW (the Eye's). */
function publishAll(ns, brainState, world, eyeView, now) {
  const rep = {};
  for (const [faction, reading] of Object.entries(brainState.factions)) {
    if (Number.isFinite(reading.rep)) {
      rep[faction] = [reading.rep, reading.at];
    }
  }
  let farmGb = 0;
  if (brainState.place) {
    farmGb = farmGrantOf(brainState.place);
  }
  const body = {
    formatVersion: BODY_VERSION.world,
    boot: brainState.boot,
    epoch: brainState.epoch,
    node: brainState.nodeKey,
    mode: brainState.mode,
    pass: brainState.pass,
    playedBitNode: world.node.bitNodeNumber,
    ownedSourceFiles: world.node.ownedSourceFiles,
    view: { money: { formatVersion: 1, cash: eyeView.money.cash } },
    answers: brainState.answers.slice(-10),
    rep,
    played: world.time.played,
    // home's free RAM for a drone (less the pads held there) and the dnet farm's grant: the corp lobe's waitPad line (a noRoom's cause)
    home: { freeGb: Math.round(homeFreeGb(world)), farmGb: Math.round(farmGb) },
  };
  const header = {
    pid: 0,
    boot: brainState.boot,
    epoch: brainState.epoch,
    messageNumber: brainState.pass,
    at: now,
  };
  publish(ns, PORT["WORLD"], makeEnvelope("world", "brain", "*", body, header));
  publish(ns, PORT["EYE_VIEW"], { formatVersion: 1, node: brainState.nodeKey, view: eyeView });
}

/** The index: mode (at wake), switches, the sequence, the lobe table, feats; the header's `audit` is a record only. */
function save(ns, brainState, world, step, now) {
  const { lobes, jobs } = tableToBlocks(brainState.lobeTable);
  const blocks = {
    switches: brainState.switches,
    sequence: brainState.installSequence,
    lobes,
    jobs,
    feats: brainState.feats,
    badContracts: brainState.badContracts,
  };
  for (const [name, data] of Object.entries(blocks)) {
    const result = setBlock(brainState.stateIndex, name, 1, data, { at: brainState.boot });
    // the index keeps the last copy it stored: say so once, so a frozen block does not go unseen
    if (result.first) {
      const line = `${new Date(now).toISOString()} brain@home save: index block refused ${result.why}, the file keeps its last copy`;
      appendRing(ns, ERRORS_FILE, [line], RING_LINES.errors);
    }
  }
  brainState.stateIndex.pass = brainState.pass;
  const player = world.player;
  // charismaSkill: the maze route's measure (its labs' gates); charismaMultiplier: the charisma multiplier there
  let chaX = {};
  if (step.route === "maze") {
    let charisma = 0;
    if (player.mults && player.mults.charisma) {
      charisma = player.mults.charisma;
    }
    chaX = { charismaMultiplier: Math.round(charisma * 100) / 100 };
  }
  let skills = player.skills;
  if (!skills) {
    skills = {};
  }
  let installedCount = 0;
  if (world.augs.installed) {
    installedCount = world.augs.installed.length;
  }
  let sf4 = 0; // the SF4 level
  if (world.node.ownedSourceFiles) {
    sf4 = Number(world.node.ownedSourceFiles[4]);
    if (!sf4) {
      sf4 = 0;
    }
  }
  brainState.stateIndex.audit = {
    step: step.name,
    cash: Math.round(player.money),
    hack: skills.hacking,
    charismaSkill: skills.charisma,
    ...chaX,
    installed: installedCount,
    homeGb: world.net.homeGb,
    sourceFile4Level: sf4,
  };
  writeIndex(ns, brainState.stateIndex, brainState.indexWriteMemo);
}

// ---- the Eye's buttons --------------------------------------------------------------------------

/** The route the Eye's ROUTE switch forces, or null. */
function routeForceOf(brainState) {
  if (brainState.switches.routeForce) {
    return brainState.switches.routeForce;
  }
  return null;
}

/** True when a button press carries a value that is on. */
function valueIsOn(data) {
  if (!data) {
    return false;
  }
  return Boolean(data.value);
}

function accept(why) {
  return { accepted: true, why };
}

function refuse(why) {
  return { accepted: false, why };
}

/** Set one Eye switch on or off and answer with its new state. */
function setSwitch(brainState, key, on) {
  brainState.switches = { ...brainState.switches, [key]: on };
  if (on) {
    return accept("on");
  }
  return accept("off");
}

export const REQUEST_HANDLERS = {
  win: (data, msg, brainState) => {
    const world = brainState.lastWorld;
    if (!world || !canLeaveNode(world, routeOf(world, routeForceOf(brainState)))) {
      return refuse("gate");
    }
    brainState.winNow = true;
    return accept("gateOpen");
  },
  installNow: (data, msg, brainState) => {
    if (brainState.installSequence.kind) {
      return refuse(brainState.installSequence.kind);
    }
    if (screenHeld(brainState)) {
      return refuse("hands"); // no install starts while HANDS holds the screen
    }
    let force = false;
    if (data && data.force) {
      force = true;
    }
    let hasBatch = false;
    if (brainState.lastBatch && brainState.lastBatch.items.length) {
      hasBatch = true;
    }
    if (!force && !hasBatch) {
      return refuse("nothing to install: press again to force");
    }
    brainState.installNow = true;
    if (force) {
      return accept("forced");
    }
    return accept("user");
  },
  killInstall: (data, msg, brainState) => {
    if (brainState.installSequence.kind !== "install") {
      return refuse("none");
    }
    if (brainState.installSequence.stage === "press" && !screenHeld(brainState)) {
      return refuse("press"); // HANDS holds the press, so a kill can still stop it
    }
    brainState.killInstall = true;
    return accept("user");
  },
  infilAuto: (data, msg, brainState) => {
    return setSwitch(brainState, "infilAuto", valueIsOn(data));
  },
  pageRead: (data, msg, brainState) => {
    let want = null;
    if (data && ["auto", "on", "off"].includes(data.value)) {
      want = data.value;
    }
    if (!want) {
      return refuse("auto, on or off");
    }
    brainState.switches = { ...brainState.switches, pageRead: want };
    return accept(want);
  },
  waitSleeves: (data, msg, brainState) => {
    if (!(brainState.lastWorld && isSleeveHoldNode(brainState.lastWorld))) {
      return refuse("BN10 with a Covenant buy left only");
    }
    return setSwitch(brainState, "waitSleeves", valueIsOn(data));
  },
  // YOURS: jobs.js sends no screen or sing job
  hands: (data, msg, brainState) => {
    return setSwitch(brainState, "hands", valueIsOn(data));
  },
  exploits: onExploitsPress, // the SF -1 button (brain/exploits.js), click only
  routeForce: (data, msg, brainState) => {
    let want = null;
    if (data && data.value) {
      want = String(data.value);
    }
    if (want && !(brainState.lastWorld && routeOf(brainState.lastWorld, want) === want)) {
      return refuse("gate");
    }
    brainState.switches = { ...brainState.switches, routeForce: want };
    if (want) {
      return accept(want);
    }
    return accept("cleared");
  },
};
