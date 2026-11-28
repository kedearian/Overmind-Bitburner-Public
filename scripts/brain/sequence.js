// brain/sequence.js: the install and the breach.
// Install: liquidate -> buy the batch -> NeuroFlux -> home (RAM, then cores: they outlive the install) -> press. Breach: press. KILL INSTALL stops an install before its
// press, or at it while HANDS holds the press. The sequence lives in S.installSequence (the index `sequence` block), so a restarted brain resumes at its stage.
// While one runs nothing else acts: HGW holds, no lobe holds a grant, no other job goes. A refused buy that leaves the queue
// under the bar stops the install (an abort line). One line per install, abort and win in os-log.txt, one for the corp's founding and its listing.

import { setOrder } from "/brain/lobes.js";
import { augBatch, queueAsBatch, incomeOf, installRule, bankTotal, augRepCost, repIsMet, topSeller } from "/brain/rules.js";
import { leftOutRepMet, leftOutNames, freeCash, freeCashInHand, cloudBuyFromHand, cloudStep, paysBack, earningsPerGbSecond, ramIsIdle } from "/brain/market.js";
import { nextNode, bankHeldFor4S, lobeState, cashOf, fourSCost, waitsOnLevel, climbNumbers, bitNodeFacts, goOpponent, nodeMultiplier, STEP_DONE } from "/brain/steps.js";
import { climbStep } from "/brain/covenant.js";
import { AUGS, WORLD_DAEMON, GO_DAEMON } from "/core/names.js";
import {
  sendOneJob,
  runOnFreeHost,
  hopsTo,
  hasSingularity,
  nextHomeUpgrade,
  homeFreeGb,
  readFactionsJob,
  jobInFlight,
  homeBeforeCloud,
  jobPrice,
  cloudBuyFromHeld,
  cloudFromBook,
  jobHoldsCash,
  screenHeld,
} from "/brain/jobs.js";
import { ROW_BY_FILE, rowGb } from "/plan/place.js";
import { DEFAULTS as SCREEN_CFG } from "/lobe/screen-cfg.js";
import { numberOrOne, numberOrZero, valueOrIfFalsy, valueOrIfMissing } from "/core/helpers.js";

export const LOG_FILE = "os-log.txt";
const LIQUIDATE_MS = 90000; // the stock lobe's sale, at most (sequence.js liquidateMs)
const BUY_MS = 300000; // the buys, at most (sequence.js lastCallMs)
const HOME_MS = 120000; // the leftover cash into home RAM and cores, at most
const PRESS_MS = 120000; // a press that never lands stands down after this (sequence.js pressMs)
const BREACH_RETRY_MS = 60000; // a breach try that came back goes again after this
const KILL_HOLD_MS = 600000; // KILL INSTALL holds the install rule this long (sequence.js killHoldMs)
const NFG_PAGE_MAX = SCREEN_CFG.neurofluxMaxBuys; // the most NeuroFlux levels the page buys in one job

/** The sequence state with no sequence running: the install rule held until `holdUntil`, and fourS set by the 4S gate. */
export function idleSequence(holdUntil = 0, fourS = false) {
  const state = {
    kind: null,
    stage: "run",
    since: 0,
    holdUntil,
  };
  if (fourS) {
    state.fourS = fourS;
  }
  return state;
}

/** The install rule's hold (S.installSequence.holdUntil). A hold set by the 4S gate ends as soon as the 4S API is owned. */
export function installHoldUntil(brain, world) {
  if (brain.installSequence.fourS && !bankHeldFor4S(world)) {
    brain.installSequence = idleSequence();
  }
  return valueOrIfFalsy(brain.installSequence.holdUntil, 0);
}

/** The seconds since the last install (0 when unread). */
function sinceInstallS(world) {
  let hours = 0;
  if (world.time) {
    hours = numberOrZero(world.time.sinceInstall);
  }
  return Math.round(hours * 3600);
}

/** One line in os-log.txt: the node log a person reads (and BONEYARD, for the win lines). */
export function writeLogLine(ns, brain, world, what, fields) {
  let playedHours = 0;
  if (world.time) {
    playedHours = numberOrZero(world.time.played);
  }
  const played = Math.round(playedHours * 100) / 100;
  const rest = Object.entries(fields).map(([key, value]) => `${key}=${value}`).join(" ");
  ns.write(LOG_FILE, `${new Date().toISOString()} ${what} node=${brain.nodeKey} played=${played}h ${rest}\n`, "a");
}

/** A step line in os-log.txt when the step differs from the one kept in S.feats.step (node-scoped, kept across installs): from is "-" on a new node. */
export function logStepChange(ns, brain, world, step) {
  if (brain.feats.step === step.name) {
    return;
  }
  writeLogLine(ns, brain, world, "step", { from: valueOrIfFalsy(brain.feats.step, "-"), to: step.name });
  brain.feats.step = step.name;
}

// the WAIT SLEEVES legs (brain/covenant.js covenantWait) by stretch: the gym climb, the hacking and cash for the invite, the
// join, the Covenant's buys
const COV_LEG = {
  combat: "gym",
  graft: "gym",
  neuroflux: "gym",
  invite: "hacking",
  join: "join",
  memory: "buys",
  sleeve: "buys",
};

/** A covenant line in os-log.txt when the WAIT SLEEVES stretch (COV_LEG of covenantWait's leg, null: none) differs from the
 * one kept in S.feats.covenantLeg (node-scoped, kept across installs and restarts); "-" stands for none. */
export function logCovenantChange(ns, brain, world, wait) {
  const lastLeg = valueOrIfMissing(brain.feats.covenantLeg, null);
  let leg = COV_LEG[wait];
  if (!leg) {
    leg = valueOrIfFalsy(wait, null);
  }
  if (lastLeg === leg) {
    return;
  }
  writeLogLine(ns, brain, world, "covenant", { from: valueOrIfFalsy(lastLeg, "-"), to: valueOrIfFalsy(leg, "-") });
  brain.feats.covenantLeg = leg;
}

/** The played hours on this node's `what` line in os-log.txt, or null. */
function loggedAt(ns, brain, what) {
  const lines = String(valueOrIfFalsy(ns.read(LOG_FILE), "")).split("\n");
  const line = lines.find((logText) => logText.includes(` ${what} node=${brain.nodeKey} played=`));
  if (!line) {
    return null;
  }
  const afterPlayed = line.split(" played=")[1];
  return Number(afterPlayed.split("h")[0]);
}

/** Start the install: rule is installRule's answer (or INSTALL NOW's), kept for the log line; batch: the batch it judged;
 * target: the pass's rep target (the line's rep and favor). names: the batch's names to buy, the ones the buys pick from (bought). */
export function startInstall(brain, rule, now, world, step, batch, target) {
  let why = "installNow";
  if (rule.gate) {
    why = `gate:${rule.gate}`;
  }
  else if (rule.install) {
    why = `x${rule.gain.toFixed(3)}`;
  }
  let items = [];
  if (batch && batch.items) {
    items = batch.items;
  }
  const toBuy = items.filter((item) => !item.queued && item.name !== AUGS.NEUROFLUX);
  const names = toBuy.map((item) => item.name);
  brain.installSequence = {
    kind: "install",
    stage: "liquidate",
    since: now,
    at: now,
    why,
    names,
    review: reviewOf(world, step, brain.augs, batch, target),
  };
  // the buys wait for a fresh rep read (bought): a stale rep, or a trade's rep added to a read that already holds it, names an aug the game refuses
  brain.readAt = 0;
}

/** Start the breach toward the next node in the node order (steps.js nextNode); its win line is written now. */
export function startBreach(ns, brain, world, step, now) {
  const next = nextNode(world);
  brain.installSequence = {
    kind: "breach",
    stage: "press",
    since: now,
    next,
    tryAt: 0,
  };
  const nextName = `${next.bitNodeNumber}.${next.level}`;
  const corpFound = valueOrIfMissing(loggedAt(ns, brain, "corpFound"), "-");
  const corpPublic = valueOrIfMissing(loggedAt(ns, brain, "corpPublic"), "-");
  const winFields = {
    route: step.route,
    next: nextName,
    corpFound,
    corpPublic,
  };
  writeLogLine(ns, brain, world, "win", winFields);
}

/** One step a pass. -> nothing; S.installSequence moves on. */
export function runSequence(ns, brain, world, step, now) {
  if (brain.installSequence.kind === "breach") {
    breach(ns, brain, world, step, now);
    return;
  }
  if (brain.killInstall && (brain.installSequence.stage !== "press" || screenHeld(brain))) {
    brain.killInstall = false;
    brain.installSequence = idleSequence(now + KILL_HOLD_MS);
    return;
  }
  brain.killInstall = false;
  hold(brain, now);
  // HANDS: the person holds the screen, so the stage stands still and its clock restarts; HANDS off goes on from here. The dones
  // that land meanwhile are kept on the sequence (an ended or new sequence has none) and read by the stage when HANDS goes off
  if (screenHeld(brain)) {
    brain.installSequence = { ...brain.installSequence, since: now, held: [...valueOrIfFalsy(brain.installSequence.held, []), ...brain.dones] };
    return;
  }
  if (brain.installSequence.held) {
    brain.dones = [...brain.installSequence.held, ...brain.dones];
    brain.installSequence = { ...brain.installSequence, held: null };
  }
  const age = now - brain.installSequence.since;
  function moveTo(stage) {
    brain.installSequence = { ...brain.installSequence, stage, since: now };
  }
  if (brain.installSequence.stage === "liquidate") {
    if (liquidated(ns, brain, world, now, age) || age >= LIQUIDATE_MS) {
      moveTo("buy");
    }
  } else if (brain.installSequence.stage === "buy") {
    // past BUY_MS no new buy goes out, and the stage waits for the buy in flight: its own deadline bounds it (lobes.js check)
    let buysDone;
    if (age >= BUY_MS) {
      buysDone = !jobInFlight(brain, "buyAugs");
    }
    else {
      buysDone = bought(ns, brain, world, step, now);
    }
    if (!buysDone) {
      return;
    }
    if (earns(brain, world, step).ok) {
      moveTo("home");
      return;
    }
    // gain: the last buy batch's against its bar (bought)
    const abortFields = {
      queued: valueOrIfFalsy(world.augs.queued, []).length,
      why: brain.installSequence.why,
      cash: Math.round(cashOf(world)),
      bank: Math.round(bankTotal(world)),
      promisedCash: Math.round(cashPromised(brain)),
      gain: valueOrIfFalsy(brain.installSequence.gain, "-"),
    };
    writeLogLine(ns, brain, world, "abort", abortFields);
    // a refusal the model cannot see would repeat every pass: it holds, as does a 4S buy that ran and left the API unowned.
    // A cash shortfall does not: the next pass plans again on the queue as it is, at its raised prices, and starts only when that batch passes the bar
    const refused = brain.dones.some(refusedBuy);
    const fourSGate = brain.installSequence.why === "gate:4s";
    let holdUntil = 0;
    if (refused || fourSGate) {
      holdUntil = now + KILL_HOLD_MS;
    }
    brain.installSequence = idleSequence(holdUntil, !refused && fourSGate);
  } else if (brain.installSequence.stage === "home") {
    if (homed(ns, brain, world, now) || age >= HOME_MS) {
      moveTo("press");
    }
  } else if (brain.installSequence.stage === "press") {
    press(ns, brain, world, step, now);
  }
}

/** Nothing else spends while the install runs: HGW takes no new batch (mode hold: the money lands before the reset or not
 * at all), and every lobe's grant is 0, so the cash the buys were priced on is there when they go. The stock lobe holds the
 * liquidate request at every stage, so a lobe started again mid-install sells the book and opens nothing. */
function hold(brain, now) {
  for (const [name, row] of Object.entries(brain.lobeTable.rows)) {
    if (!row.order) {
      continue;
    }
    let budget = row.order.budget;
    if (budget > 0) {
      budget = 0;
    }
    const order = { ...row.order, budget };
    if (name === "stock") {
      order.requests = [{ kind: "liquidate", id: "liquidate" }];
    }
    let newOrder = order;
    if (name === "hgw") {
      newOrder = { ...order, mode: "hold" };
    }
    setOrder(brain.lobeTable, name, newOrder, now);
  }
}

/** The cash running drones may still spend (each one's maxCost, else its job's price: a graft, a donation): not cash for the batch. A buy in flight
 * when the install prices its batch can land before the buys. */
export function cashPromised(brain) {
  let sum = 0;
  for (const drone of Object.values(brain.lobeTable.drones)) {
    let arg = drone.data;
    if (Array.isArray(drone.data)) {
      arg = drone.data[0];
    }
    try {
      let data;
      if (typeof arg === "string") {
        data = JSON.parse(arg);
      }
      else {
        data = valueOrIfFalsy(arg, {});
      }
      let cost = data.maxCost;
      if (cost === null || cost === undefined) {
        cost = jobPrice({ commandName: drone.tag, data });
      }
      sum += numberOrZero(cost);
    } catch {} // an argument that is not JSON (a node number, a reason) asks for no cash
  }
  return sum;
}

/**
 * The queue still earns the install once the buys end: a gain install's queue passes the bar (or makes a gate), a count
 * gate's queue reaches the count. A refused buy leaves the queue short of the batch the rule judged; then no press.
 * It asks the bar only: the holds on starting (a bribe, the corp fee, KILL INSTALL) were answered when the install started,
 * and the gain is installRule's, as at the start, so a queue that holds the planned batch always presses.
 * The 4S gate earns it once the 4S API is owned. The other gates are not bought by these buys: the pill is checked at
 * the press; favor, the Covenant's climb, BN8's half bank and INSTALL NOW stand on their own. batch: the queue (the stage's end), or the queue and the buys to come
 * (bought asks before it spends: a short batch that fails here is not bought).
 * -> installRule's answer on the batch with ok: it earns the install ({ok: true} alone for the kinds it does not ask).
 */
function earns(brain, world, step, batch = queueAsBatch(world, brain.augs)) {
  const why = String(valueOrIfFalsy(brain.installSequence.why, ""));
  if (why === "gate:4s") {
    return { ok: !bankHeldFor4S(world) };
  }
  if (!why.startsWith("x") && why !== "gate:count") {
    return { ok: true };
  }
  const rule = installRule(batch, step, world, brain.augs);
  return { ...rule, ok: rule.gain >= rule.need || rule.gate !== null };
}

/** A gain against its bar, as the log lines print it: x1.067/1.08, or - with none. */
function barOf(rule) {
  if (rule && Number.isFinite(rule.gain)) {
    return `x${rule.gain.toFixed(3)}/${rule.need.toFixed(2)}`;
  }
  return "-";
}

/** The stock book sold: the lobe's liquidate answer granted (hold asks it), or the sell-all drone's done. The drone runs when
 * no lobe runs, or beside a lobe that has not granted the sale by half the stage's time. */
function liquidated(ns, brain, world, now, age) {
  const row = brain.lobeTable.rows["stock"];
  let live = false;
  if (row && row.pid && row.order) {
    live = true;
  }
  if (live && row.last) {
    const answers = valueOrIfFalsy(row.last.answers, []);
    if (answers.some((answer) => answer.id === "liquidate" && answer.granted === true)) {
      return true;
    }
  }
  if (!live && !(world.market && world.market.tix === true)) {
    return true; // no TIX: no script can hold a book
  }
  const sold = brain.dones.find((done) => done.commandName === "sellAll");
  if (sold) {
    // a dead row's last reading still holds the sold book: take the proceeds off it so bankTotal counts them once
    let seen = null;
    if (row) {
      seen = row.last;
      if (!seen) {
        seen = row.seen;
      }
    }
    if (seen) {
      const soldData = valueOrIfFalsy(valueOrIfFalsy(sold.body, {}).data, {});
      const proceeds = numberOrZero(soldData.proceeds);
      seen.value = Math.max(0, numberOrZero(seen.value) - proceeds);
    }
    return true;
  }
  if (!live || age >= LIQUIDATE_MS / 2) {
    runOnFreeHost(ns, brain, world, "drone/sell-all.js", [], "sellAll", now);
  }
  return false;
}

/** The result a done carries ({} with none). */
function resultOf(done) {
  let data = {};
  if (done.body && done.body.data) {
    data = done.body.data;
  }
  return valueOrIfFalsy(data.result, {});
}

/** A buyAugs done in which the game refused a name other than NeuroFlux. */
function refusedBuy(done) {
  if (done.commandName !== "buyAugs") {
    return false;
  }
  const refused = valueOrIfFalsy(resultOf(done).refused, []);
  return refused.some((item) => Boolean(item) && item.name !== AUGS.NEUROFLUX);
}

/** A buyAugs done that bought all the NeuroFlux levels the page buys in one job. */
function cappedBurst(done) {
  if (done.commandName !== "buyAugs") {
    return false;
  }
  const bought = valueOrIfFalsy(resultOf(done).bought, []);
  return bought.filter((name) => name === AUGS.NEUROFLUX).length === NFG_PAGE_MAX;
}

/**
 * The batch bought (rules.js augBatch on the cash in hand, never a book not yet sold, among the names the install was decided on;
 * a name it can no longer buy drops out, and the bar judges the rest): one buyAugs job carries the batch, each name bought at
 * its item's f (the seller whose rep the batch counted), in the batch's order, then NeuroFlux until the game refuses. -> true when nothing is left to buy,
 * or the game refused a name the batch priced (runSequence then asks whether the queue still earns the install).
 */
function bought(ns, brain, world, step, now) {
  if (!brain.readAt) {
    sendOneJob(ns, brain, world, readFactionsJob(world), now); // the install's start or a restart: the buys wait for a fresh rep read
  }
  if (!brain.readAt) {
    return false;
  }
  if (brain.dones.some(refusedBuy)) {
    return true; // NeuroFlux's refusal is the burst's planned end
  }
  // BN8 before 4S: the 4S API first, with the sold book (installRule's gate "4s"); a gate the sale fell short of stands down
  let fourSPrice = 0;
  if (bankHeldFor4S(world)) {
    fourSPrice = fourSCost(world);
  }
  if (fourSPrice) {
    const money = Number(world.player.money);
    if (money >= fourSPrice) {
      const fourSArgs = [JSON.stringify({ cost: fourSPrice, maxCost: fourSPrice })];
      runOnFreeHost(ns, brain, world, "drone/buy-4s-api.js", fourSArgs, "buy-4s", now);
    }
    if (money >= fourSPrice || brain.installSequence.why === "gate:4s") {
      if (money < fourSPrice) {
        brain.installSequence = idleSequence(now + KILL_HOLD_MS, true);
      }
      return false;
    }
  }
  // a buy in flight (the page clicks for seconds): the cash is spent, its names not yet queued; plan again on its done
  if (jobInFlight(brain, "buyAugs")) {
    return false;
  }
  let batchStep = step;
  if (brain.installSequence.why === "gate:covenant") {
    batchStep = climbStep(world); // the hold's climb buys its own batch
  }
  const batch = augBatch(world, batchStep, brain.augs, cashOf(world) - cashPromised(brain), brain.installSequence.names);
  // the cash buys a batch that fails the bar: buy nothing (each buy lifts every later price x1.9) and end the stage; the
  // queue fails too (a buy adds gain, never takes it), so the install aborts and the next pass plans on the cash as it is
  const earned = earns(brain, world, step, batch);
  brain.installSequence = { ...brain.installSequence, gain: barOf(earned) };
  if (!earned.ok) {
    return true;
  }
  const named = batch.items.filter((item) => !item.queued && item.name !== AUGS.NEUROFLUX);
  const paid = named.filter((item) => !item.free);
  const neuroFluxItem = valueOrIfFalsy(batch.items.find((item) => item.name === AUGS.NEUROFLUX && !item.queued), {});
  const neuroFluxSeller = neuroFluxItem.f;
  // a burst done with all the page's levels bought stopped at the page's cap, not at the game's refusal: another goes
  if (brain.dones.some(cappedBurst)) {
    brain.installSequence = { ...brain.installSequence, nfgSent: false };
  }
  let burst = false;
  if (!brain.installSequence.nfgSent && batch.neurofluxLevels > 0 && neuroFluxSeller) {
    burst = true;
  }
  // one job: the paid names in the batch's order, each at its own seller, then the NeuroFlux burst; the free names after the
  // burst, in a job of their own (a queued $0 aug lifts every later price x1.9, rules.js augBatch), else after the paid names
  let todo = [...paid, ...named.filter((item) => item.free)];
  if (burst) {
    todo = paid;
  }
  const stop = todo.findIndex((item) => !item.f); // a name with no seller ends the buys there
  if (stop === 0) {
    return true;
  }
  let toBuy = todo;
  if (stop >= 0) {
    toBuy = todo.slice(0, stop);
  }
  let neuroFluxLevels = [];
  if (burst && stop < 0) {
    neuroFluxLevels = batch.items.filter((item) => item.name === AUGS.NEUROFLUX);
  }
  if (!toBuy.length && !neuroFluxLevels.length) {
    return true;
  }
  const names = toBuy.map((item) => item.name);
  const factions = toBuy.map((item) => item.f);
  if (neuroFluxLevels.length) {
    names.push(AUGS.NEUROFLUX);
    factions.push(neuroFluxSeller);
  }
  const costs = [...toBuy, ...neuroFluxLevels].map((item) => Math.round(item.cost)); // the price the brain priced, for the BOUGHT rows
  // the page's longest run of this job: each buy, the burst's levels, each seller's page and the queue page
  let buys = toBuy.length;
  if (neuroFluxLevels.length) {
    buys = toBuy.length + NFG_PAGE_MAX;
  }
  const pages = new Set(factions).size + 1;
  const maxMs = buys * SCREEN_CFG.augBuyMs + pages * SCREEN_CFG.augPageMs;
  const data = {
    faction: factions[0],
    names,
    factions,
    costs,
    maxMs,
  };
  if (neuroFluxLevels.length) {
    data.neurofluxUntilRefused = true;
  }
  const job = { commandName: "buyAugs", data };
  if (sendOneJob(ns, brain, world, job, now) && neuroFluxLevels.length) {
    brain.installSequence = { ...brain.installSequence, nfgSent: true };
  }
  return false;
}

/** A done the game answered ok. */
function doneOk(done) {
  if (done.body && done.body.ok === true) {
    return true;
  }
  return false;
}

/** The cash the install would wipe, one home step a pass: RAM while it fits, then a core. -> true when done (refused, short). */
function homed(ns, brain, world, now) {
  if (brain.dones.some((done) => done.commandName === "homeUpgrade" && !doneOk(done))) {
    return true;
  }
  // a trip to Sector-12 first: HOME_MS still ends the stage
  const upgrade = nextHomeUpgrade(world, numberOrZero(world.player.money), true);
  if (upgrade) {
    sendOneJob(ns, brain, world, upgrade, now);
  }
  return !upgrade;
}

/** A Singularity drone runs here (SF4 or BN4) and fits home's free RAM now: the drone runner's own figure (jobs.js homeFreeGb). */
function fitsHome(world, file) {
  if (!hasSingularity(world)) {
    return false;
  }
  const sf4Level = numberOrZero(valueOrIfFalsy(world.node.ownedSourceFiles, {})[4]);
  return rowGb(ROW_BY_FILE[file], sf4Level, world.node.bitNodeNumber) <= homeFreeGb(world);
}

/** The press: the install drone with SF4 when it fits home, else the screen's install job. The game kills us on a good one. */
function press(ns, brain, world, step, now) {
  // a brain restarted at this stage holds no queue read: read it before the gates below judge the queue
  if (world.augs.queued === null) {
    if (now - brain.installSequence.since >= PRESS_MS) {
      brain.installSequence = idleSequence(now + KILL_HOLD_MS);
    }
    else {
      sendOneJob(ns, brain, world, readFactionsJob(world), now);
    }
    return;
  }
  const queued = valueOrIfFalsy(world.augs.queued, []).length;
  // an install for the pill needs it in the game's queue (a press without it drops Daedalus and its rep): else no press
  // an install for BN8's 4S needs the 4S API owned (else it resets the bank for nothing)
  let short = false;
  if (brain.installSequence.why === "gate:pill") {
    const pillQueued = queueAsBatch(world, brain.augs).items.some((item) => item.name === AUGS.RED_PILL);
    if (!pillQueued) {
      short = true;
    }
  }
  else if (brain.installSequence.why === "gate:4s" && bankHeldFor4S(world)) {
    short = true;
  }
  if (!brain.installSequence.logged && short) {
    brain.installSequence = idleSequence(now + KILL_HOLD_MS, brain.installSequence.why === "gate:4s");
    return;
  }
  if (!brain.installSequence.logged) {
    const pageReads = valueOrIfFalsy(lobeState(world, "stock"), {}).pageReads; // the stock lobe's 4S page reads this epoch
    const { blocked = "-", ...review } = valueOrIfFalsy(brain.installSequence.review, {});
    let page = "-";
    if (pageReads) {
      page = `${pageReads.used}/${pageReads.dropped}`;
    }
    const left = Math.round(bankTotal(world));
    const plan = Math.round((now - brain.installSequence.at) / 1000);
    const installFields = {
      queued,
      why: brain.installSequence.why,
      ...review,
      bankAtPress: left,
      secondsToPress: plan,
      page,
    };
    writeLogLine(ns, brain, world, "install", installFields);
    writeLogLine(ns, brain, world, "batch", batchFields(world, brain.augs, blocked));
    brain.installSequence = { ...brain.installSequence, logged: true };
    brain.feats.cycleS = sinceInstallS(world); // this install cycle's length: covenant.js infilGymBar's horizon
  }
  // a press the game refused (the drone's or the screen's install job) holds, as one that never lands does (rules.js installRule):
  // the same press would be refused again
  const refused = brain.dones.some((done) => (done.commandName === "press" || done.commandName === "install") && !doneOk(done));
  if (refused || now - brain.installSequence.since >= PRESS_MS) {
    brain.installSequence = idleSequence(now + KILL_HOLD_MS);
    return;
  }
  if (jobInFlight(brain, "press") || jobInFlight(brain, "install")) {
    return; // one press on its way: none goes by the other path
  }
  let file = "drone/reset.js";
  if (queued > 0) {
    file = "drone/install.js";
  }
  if (fitsHome(world, file)) {
    runOnFreeHost(ns, brain, world, file, [brain.installSequence.why], "press", now);
  }
  else {
    sendOneJob(ns, brain, world, { commandName: "install", data: {} }, now);
  }
}

/** The breach: the black-op page on the blade route once 21 are done (its button exists only then); else the daemon's door: the
 * breach drone with SF4 when it fits, else the screen's terminal. None while HANDS holds the screen. */
function breach(ns, brain, world, step, now) {
  if (screenHeld(brain)) {
    return;
  }
  if (now - valueOrIfFalsy(brain.installSequence.tryAt, 0) < BREACH_RETRY_MS) {
    return;
  }
  const nodeNumber = brain.installSequence.next.bitNodeNumber;
  let went = false;
  if (step.route === "blade" && STEP_DONE.BLACKOPS(world)) {
    went = sendOneJob(ns, brain, world, { commandName: "breach", data: { node: nodeNumber, via: "blackops" } }, now);
  } else if (fitsHome(world, "drone/breach.js")) {
    went = Boolean(runOnFreeHost(ns, brain, world, "drone/breach.js", [nodeNumber], "breach", now));
  } else {
    const daemonPath = hopsTo(world, WORLD_DAEMON);
    went = sendOneJob(ns, brain, world, { commandName: "breach", data: { node: nodeNumber, path: daemonPath } }, now);
  }
  if (went) {
    brain.installSequence = { ...brain.installSequence, tryAt: now };
  }
}

// The install line's step, level, income and what cut the batch, and a tick line every 10 minutes (each minute on a level
// gate, and the first FAST_S after each install). The log keeps the last REVIEW_TICKS tick lines, the last OTHER_LINES of
// the other lines, and every win line.
const REVIEW_MS = 600e3;
const LEVEL_MS = 60e3;
const REVIEW_TICKS = 660; // 50 h of ticks beside a 6 h level leg
const OTHER_LINES = 400;
const FAST_S = 900;

/** The one income figure (the log line prints 0 for one not measured). */
function hgwInc(world) {
  return Math.round(valueOrIfFalsy(incomeOf(world), 0));
}

/** A log field with its spaces as underscores. */
function under(text) {
  return String(text).replace(/ /g, "_");
}

/** The game's money split since the install (getMoneySources, 1 GB: read by the HGW lobe, its report's sources): key:dollars by
 * size, "-" unread. */
function srcOf(world) {
  const hgwState = valueOrIfFalsy(lobeState(world, "hgw"), {});
  const sources = valueOrIfFalsy(hgwState.sources, {});
  const rows = Object.entries(sources).filter(([key]) => key !== "total");
  rows.sort((firstRow, secondRow) => Math.abs(secondRow[1]) - Math.abs(firstRow[1]));
  const parts = rows.map(([key, dollars]) => `${key}:${dollars}`);
  return valueOrIfFalsy(parts.join(","), "-");
}

/** The fields the install and tick lines share: hackingMultiplier the hacking level multiplier (the player's x the node's), hackingExpTotal the hacking
 * exp, rep the target's faction and rep ("-" with none), go the IPvGO bonus percent/wins-losses/ws<streak> of the opponent in play
 * (the go lobe's report), else of the step's (steps.js goOpponent: Tetrads on the blade route, else the daemon); an opponent that is not
 * the step's is named first (name:). An install wipes the exp and the bonus: the
 * lines hold what each cycle rebuilt. */
function levelFields(world, target, step) {
  const player = valueOrIfFalsy(world.player, {});
  const goState = valueOrIfFalsy(lobeState(world, "go"), {});
  let opponent = valueOrIfFalsy(goState.game, {}).opponent;
  if (!opponent) {
    opponent = goOpponent(step);
  }
  const stats = valueOrIfFalsy(valueOrIfFalsy(goState.stats, {})[opponent], {});
  const playerMult = numberOrOne(valueOrIfFalsy(player.mults, {}).hacking);
  const nodeMults = valueOrIfFalsy(valueOrIfFalsy(world.node, {}).mults, {});
  const nodeHackMult = numberOrOne(nodeMults.HackingLevelMultiplier);
  const hackMult = playerMult * nodeHackMult;
  let rep = "-";
  if (target) {
    const factionRow = valueOrIfFalsy(valueOrIfFalsy(world.factions, {})[target.faction], {});
    const factionRep = Math.round(numberOrZero(factionRow.rep));
    rep = `${under(target.faction)}:${factionRep}`;
  }
  let opponentName = `${under(opponent)}:`;
  if (opponent === goOpponent(step)) {
    opponentName = "";
  }
  const bonus = Math.round(numberOrZero(stats.bonusPercent) * 100) / 100;
  const wins = numberOrZero(stats.wins);
  const losses = numberOrZero(stats.losses);
  const winStreak = numberOrZero(stats.winStreak);
  const go = `${opponentName}${bonus}/${wins}-${losses}/ws${winStreak}`;
  const hackExp = Math.round(numberOrZero(valueOrIfFalsy(player.exp, {}).hacking));
  return {
    hackingMultiplier: Math.round(hackMult * 1000) / 1000,
    hackingExpTotal: hackExp,
    rep,
    go,
  };
}

/** The install line's fields. cut: cash when a wanted aug with its rep met is left out of the batch, rep when each wanted aug
 * left lacks rep, none when no wanted aug is left (NeuroFlux aside). targetFavor: the target's favor; levelsPerSecond: HGW's levels a second; names, neurofluxInBatch:
 * the batch's names and NeuroFlux levels; cash: the bank at the decision (the press line adds bankAtPress: the bank at the press, and secondsToPress:
 * the seconds from the decision to the press; page: the stock lobe's 4S page reads used/dropped, "-" with none, added by the press). */
function reviewOf(world, step, table, batch, target) {
  if (!world || !step) {
    return {};
  }
  let items = [];
  if (batch && batch.items) {
    items = batch.items;
  }
  const nfg = items.filter((item) => item.name === AUGS.NEUROFLUX).length;
  let fav = "-";
  if (target) {
    const factionRow = valueOrIfFalsy(valueOrIfFalsy(world.factions, {})[target.faction], {});
    fav = Math.round(numberOrZero(factionRow.favor));
  }
  const left = leftOutRepMet(world, step, table, batch);
  let cut = "rep";
  if (!left.length) {
    cut = "none";
  }
  else if (left.includes(true)) {
    cut = "cash";
  }
  // the cheapest wanted name left out for rep or cash: its base price x the node's mult (not the queue's x1.9 a buy) and the rep its
  // best seller lacks (0 when met). A $0 name never waits on cash, and an unmet name with no rep gap has no seller (BigD's, the
  // Congruity Implant: f is empty, r 0): neither is a blocker
  const blockers = [];
  for (const name of leftOutNames(world, step, table, batch)) {
    const aug = table[name];
    const ask = augRepCost(world, name, aug);
    const met = repIsMet(world, aug, name, ask);
    const usd = Number(aug.moneyPrice) * nodeMultiplier(world, "AugmentationMoneyCost");
    let gap = 0;
    if (!met) {
      gap = ask - Math.max(0, topSeller(world, aug, name).rep);
    }
    if (usd > 0 && (met || gap > 0)) {
      blockers.push({
        n: name,
        met,
        usd,
        gap,
      });
    }
  }
  blockers.sort((firstBlocker, secondBlocker) => firstBlocker.usd - secondBlocker.usd);
  const cheapest = blockers[0];
  const hackLevel = numberOrZero(world.player.skills.hacking);
  const inc = hgwInc(world);
  const shared = levelFields(world, target, step);
  const hgwState = valueOrIfFalsy(lobeState(world, "hgw"), {});
  const levelsPerS = Math.round(numberOrZero(hgwState.levelPerS) * 1000) / 1000;
  const cash = Math.round(bankTotal(world));
  const home = numberOrZero(world.net.homeGb);
  let blocked = "-";
  if (cheapest) {
    blocked = `${cheapest.n}:$${Math.round(cheapest.usd)}:${Math.round(cheapest.gap)}`;
  }
  return {
    step: step.name,
    hack: hackLevel,
    incomeRate: inc,
    cut,
    ...shared,
    targetFavor: fav,
    levelsPerSecond: levelsPerS,
    cash,
    home,
    names: items.length - nfg,
    neurofluxInBatch: nfg,
    blocked,
  };
}

/** The batch line, right after the install line: the queue at the press by the game's names,
 * comma-separated, "-" for none: bought, the paid names in buy order; nfg, the NeuroFlux levels; free, the $0 names; blocked
 * (reviewOf, at the decision): Name:$price:repGap. Names keep their spaces (and some a colon): read a field up to the next " key=",
 * and blocked's price and gap from its right. */
function batchFields(world, table, blocked) {
  let queue = [];
  if (world.augs && world.augs.queued) {
    queue = world.augs.queued;
  }
  function isNeuroFlux(name) {
    return name === AUGS.NEUROFLUX;
  }
  function isFree(name) {
    const aug = valueOrIfFalsy(valueOrIfFalsy(table, {})[name], {});
    return aug.moneyPrice === 0;
  }
  function joinNames(names) {
    return valueOrIfFalsy(names.join(","), "-");
  }
  const paidNames = queue.filter((name) => !isNeuroFlux(name) && !isFree(name));
  const freeNames = queue.filter((name) => !isNeuroFlux(name) && isFree(name));
  return {
    bought: joinNames(paidNames),
    neurofluxLevels: queue.filter(isNeuroFlux).length,
    free: joinNames(freeNames),
    blocked,
  };
}

/** A number rounded to 3 decimals, "-" for one that is not finite. */
function round3(value) {
  if (Number.isFinite(value)) {
    return Math.round(value * 1000) / 1000;
  }
  return "-";
}

/** The tick's goRise on LEVEL and the blade route: what goHold reads (feats.goRiseMark): the bonus of the step's opponent before its last rise,
 * the seconds since that rise and the gap before it. */
function gupOf(world) {
  const goUp = valueOrIfFalsy(valueOrIfFalsy(world.feats, {}).goRiseMark, {});
  const sinceRiseS = Math.round((valueOrIfFalsy(world.time, {}).now - goUp.at) / 1000);
  return `${round3(goUp.was)}/${round3(sinceRiseS)}/${round3(Math.round(goUp.gap / 1000))}`;
}

/** The level leg's tick fields: the exp the gate needs at the present mult (need; climbLeft
 * holds while it is at most twice hackingExpTotal), HGW's exp a second (hgwExpPerSecond), home GB. */
function climbFields(step, world) {
  const hgw = valueOrIfFalsy(lobeState(world, "hgw"), {});
  return {
    need: round3(Math.round(climbNumbers(step, world).need)),
    hgwExpPerSecond: round3(hgw.expTotalPerS),
    home: numberOrZero(world.net.homeGb),
  };
}

/**
 * The cloud buy runDrones makes this pass (jobs.js, its tests in its order) -> {buy, why}. why: held, book or cash, the path that
 * buys; else the refusal: seq (a sequence runs: no drones), bn8, idle (HGW's RAM idle), home (home RAM first), job (a named job
 * holds the cash), selling (the stock lobe sells for the step: the book's, or the held one the bank covers), hand (no reserve, and the cash in
 * hand is under the smallest step), noinc (no income measured), held-short (the step would pay back inside the reserve's fill, no book rides
 * and the cash in hand is under it), fill (the reserve fills sooner than the step pays back), install (a ready install comes sooner than the
 * step pays back), none (no step left). buy: the step bought, else the next one.
 */
function cloudWhy(step, world, brain, rule, reserve) {
  if (!rule) {
    return { buy: null, why: "seq" };
  }
  if (bitNodeFacts(world).market) {
    return { buy: null, why: "bn8" };
  }
  if (ramIsIdle(world, step)) {
    return { buy: null, why: "idle" };
  }
  const free = freeCash(world, reserve);
  if (homeBeforeCloud(world, free, reserve, step)) {
    return { buy: null, why: "home" };
  }
  const held = cloudBuyFromHeld(world, reserve, step, freeCash(world, 0));
  let book = false;
  if (!held) {
    book = cloudFromBook(step, world, reserve, free);
  }
  let tested = false;
  if (!jobHoldsCash(brain)) {
    if (held) {
      tested = held;
    }
    else {
      tested = book;
    }
  }
  if (tested) {
    let cashInHand;
    if (held) {
      cashInHand = cashOf(world);
    }
    else {
      cashInHand = freeCashInHand(world, numberOrZero(brain.named), 0);
    }
    if (cashInHand >= tested.cost) {
      let why = "book";
      if (held) {
        why = "held";
      }
      return { buy: tested, why };
    }
  }
  const cheap = cloudBuyFromHand(world, freeCashInHand(world, reserve, brain.due));
  if (cheap) {
    return { buy: cheap, why: "cash" };
  }
  if (tested) {
    return { buy: tested, why: "selling" };
  }
  // a ready install comes sooner than the step pays back (w.installReadySeconds, market.js cloudLife): the buy this pass makes without it
  if (world.installReadySeconds != null) {
    const withoutInstall = cloudWhy(step, { ...world, installReadySeconds: null }, brain, rule, reserve);
    if (["held", "book", "cash", "selling"].includes(withoutInstall.why)) {
      return { buy: withoutInstall.buy, why: "install" };
    }
  }
  const next = cloudStep(world, Infinity);
  if (!next) {
    return { buy: null, why: "none" };
  }
  if (held || book) {
    return { buy: next, why: "job" };
  }
  if (!(reserve > bankTotal(world))) {
    return { buy: next, why: "hand" };
  }
  if (!(incomeOf(world) > 0)) {
    return { buy: next, why: "noinc" };
  }
  if (paysBack(world, reserve, next)) {
    return { buy: next, why: "held-short" };
  }
  return { buy: next, why: "fill" };
}

/** A number to 4 significant digits, "-" for one that is not finite. */
function precision4(value) {
  if (Number.isFinite(value)) {
    return Number(value.toPrecision(4));
  }
  return "-";
}

/** Every tick's RAM fields: HGW's pool, free and wanted GB and its GB price a second; res the
 * reserve/the part that binds it (rules.js reserveParts), 0 with none; cloud the cost/payback seconds/why of cloudWhy. */
function ramFields(step, world, brain, rule, reserve, reserveFor) {
  const hgw = valueOrIfFalsy(lobeState(world, "hgw"), {});
  const cloud = cloudWhy(step, world, brain, rule, reserve);
  const buy = cloud.buy;
  let paybackS = NaN;
  if (buy) {
    let gb = buy.ramGigabytes / 2;
    if (buy.operationName === "buy") {
      gb = buy.ramGigabytes;
    }
    paybackS = buy.cost / (gb * earningsPerGbSecond(world));
  }
  let res = 0;
  if (reserve > 0) {
    res = `${Math.round(reserve)}/${under(valueOrIfFalsy(reserveFor, "-"))}`;
  }
  let costText = "-";
  if (buy) {
    costText = Math.round(buy.cost);
  }
  let paybackText = "-";
  if (Number.isFinite(paybackS)) {
    paybackText = Math.round(paybackS);
  }
  return {
    pool: precision4(hgw.poolGb),
    free: precision4(hgw.freeGb),
    hgwDemandGb: precision4(hgw.batchDemandGb),
    gbPricePerSecond: precision4(hgw.gbPricePerS),
    reserveWithPart: res,
    cloud: `${costText}/${paybackText}/${cloud.why}`,
  };
}

/** A finite number as it is, "-" for any other value. */
function finiteOrDash(value) {
  if (Number.isFinite(value)) {
    return value;
  }
  return "-";
}

/** HGW's load: procs in flight, execs a tick (smoothed), the worst sleep overshoot of its last 10 ticks in ms, then
 * the execs and procs of the tick before it (ms/execs/procs);
 * the dark net's agent starts and copies in the last 60 s; "-" without a report. */
function procFields(world) {
  const hgw = valueOrIfFalsy(lobeState(world, "hgw"), {});
  const dnetState = valueOrIfFalsy(lobeState(world, "dnet"), {});
  const starts = valueOrIfFalsy(dnetState.starts, {});
  let lagMax = `${finiteOrDash(hgw.lagMaxMs)}`;
  if (Array.isArray(hgw.lagLoad)) {
    lagMax = `${finiteOrDash(hgw.lagMaxMs)}/${hgw.lagLoad.join("/")}`;
  }
  if (Number.isFinite(hgw.hackLoopKills)) {
    lagMax += `/xph${hgw.hackLoopKills}:${hgw.hackLoopStarts}`;
  }
  return {
    procs: finiteOrDash(hgw.procs),
    execsPerTick: finiteOrDash(hgw.execsAvg),
    lagMax,
    dnetStarts: finiteOrDash(starts.startCount),
    dnetCopies: finiteOrDash(starts.copies),
  };
}

/** A number to 3 significant digits. */
function precision3(value) {
  return Number(Number(value).toPrecision(3));
}

/** The sleeves' work on the tick line (the sleeve lobe's supply, rates.js workOf), "-" with no report:
 * rep:<their faction rep a second, every faction>/tgt:<theirs at the target faction>/play:<ours at the target>/<bodies per
 * task: f faction, c crime, g gym or class, b Bladeburner or infiltration, r shock recovery, i idle>/xp:<the exp a second that
 * reaches us, every skill>. play is the faction lobe's measured rate at the target (its progress row: every rep that came in
 * there over its window, infiltration's trades included) less the sleeves' own there; "-" while it has no window. */
function slvOf(world, target) {
  const reports = valueOrIfFalsy(world.reports, {});
  const supply = valueOrIfFalsy(valueOrIfFalsy(reports.sleeve, {}).supply, null);
  if (!supply || !supply.rep || !supply.tasks) {
    return "-";
  }
  let faction = target;
  if (target) {
    faction = target.faction;
  }
  let sleeveRepAtTarget = 0;
  if (faction) {
    sleeveRepAtTarget = numberOrZero(valueOrIfFalsy(supply.rep.at, {})[faction]);
  }
  const progress = valueOrIfFalsy(valueOrIfFalsy(valueOrIfFalsy(world.reports, {}).faction, {}).progress, []);
  const row = progress.find((goal) => Boolean(goal) && goal.goal === `rep:${faction}`);
  let play = "-";
  if (faction && row && Number.isFinite(row.rate)) {
    play = precision3(Math.max(0, row.rate / 3600 - sleeveRepAtTarget));
  }
  let expPerHour = 0;
  for (const value of Object.values(valueOrIfFalsy(supply.stat, {}))) {
    expPerHour = expPerHour + numberOrZero(value);
  }
  const xp = expPerHour / 3600;
  const tasks = supply.tasks;
  return `rep:${precision3(valueOrIfFalsy(supply.rep.perS, 0))}/tgt:${precision3(sleeveRepAtTarget)}/play:${play}`
    + `/f${tasks.onFaction}c${tasks.onCrime}g${tasks.onTraining}b${tasks.onBlade}r${tasks.onRecovery}i${tasks.onIdle}/xp:${precision3(xp)}`;
}

/** The tick line, every 10 minutes (each minute on a level gate and the first 15 minutes after an install); hold: installRule's hold, or "-"; reserve, reserveFor: the pass's
 * reserve and its binding part (os-brain.js), 0 and null while a sequence runs. Before it, once a brain life: the daemonStart line, the first
 * pass the go lobe's game names the daemon (since: seconds since the install; S.daemonAt is memory, the brain restarts at each install);
 * once a node: the corpFound and corpPublic lines. */
export function logTickLine(ns, brain, world, step, rule, now, target, reserve = 0, reserveFor = null) {
  if (!brain.daemonAt) {
    const goState = valueOrIfFalsy(lobeState(world, "go"), {});
    if (valueOrIfFalsy(goState.game, {}).opponent === GO_DAEMON) {
      brain.daemonAt = now;
      writeLogLine(ns, brain, world, "daemonStart", { since: sinceInstallS(world) });
    }
  }
  // the corp's founding and listing, one line each a node, so both can be timed from the install
  const corpFounded = valueOrIfFalsy(valueOrIfFalsy(world.systems, {}).corp, {}).present === true;
  const corpListed = valueOrIfFalsy(lobeState(world, "corp"), {}).public === true;
  const corpLines = [["corpFound", corpFounded], ["corpPublic", corpListed]];
  for (const [what, seen] of corpLines) {
    if (!seen || brain[what]) {
      continue;
    }
    brain[what] = true; // the log is read once a brain life
    if (loggedAt(ns, brain, what) === null) {
      writeLogLine(ns, brain, world, what, { since: sinceInstallS(world) });
    }
  }
  const since = valueOrIfFalsy(world.time, {}).sinceInstall;
  const level = waitsOnLevel(step, world);
  const fresh = Number.isFinite(since) && since * 3600 < FAST_S; // unread: not fresh
  let everyMs = REVIEW_MS;
  if (level || fresh) {
    everyMs = LEVEL_MS;
  }
  if (now - valueOrIfFalsy(brain.reviewAt, 0) < everyMs) {
    return;
  }
  brain.reviewAt = now;
  // bank: cash and the book (a fee hold keeps its cash in the book); gain: the pass's batch against its bar, as the install line's why
  let gain = "-";
  const lastItems = valueOrIfFalsy(valueOrIfFalsy(brain.lastBatch, {}).items, []);
  if (lastItems.length) {
    gain = barOf(rule);
  }
  let holdWord = "-";
  if (rule && rule.hold) {
    holdWord = rule.hold;
  }
  const fields = {
    step: step.name,
    hack: numberOrZero(world.player.skills.hacking),
    cash: Math.round(numberOrZero(world.player.money)),
    bank: Math.round(bankTotal(world)),
    incomeRate: hgwInc(world),
    installed: valueOrIfFalsy(world.augs.installed, []).length,
    hold: under(holdWord),
    gain,
    sleeveWork: slvOf(world, target),
    // the maze route's measure and its multiplier
    charismaSkill: numberOrZero(world.player.skills.charisma),
    charismaMultiplier: Math.round(numberOrZero(valueOrIfFalsy(world.player.mults, {}).charisma) * 100) / 100,
    ...levelFields(world, target, step),
  };
  if (level || step.route === "blade") {
    fields.goRise = gupOf(world);
  }
  if (level) {
    Object.assign(fields, climbFields(step, world));
  }
  Object.assign(fields, ramFields(step, world, brain, rule, reserve, reserveFor));
  fields.incomeSplit = srcOf(world);
  Object.assign(fields, procFields(world));
  writeLogLine(ns, brain, world, "tick", fields);
  // keep the newest REVIEW_TICKS tick lines, the newest OTHER_LINES other lines, and every win line
  const lines = String(valueOrIfFalsy(ns.read(LOG_FILE), "")).split("\n").filter((line) => line !== "");
  const left = { tick: REVIEW_TICKS, other: OTHER_LINES };
  const kept = [];
  for (let i = lines.length - 1; i >= 0; i--) {
    if (lines[i].includes(" win node=")) {
      kept.push(lines[i]);
      continue;
    }
    let kind = "other";
    if (lines[i].includes(" tick node=")) {
      kind = "tick";
    }
    if (left[kind] > 0) {
      kept.push(lines[i]);
    }
    left[kind]--;
  }
  if (kept.length < lines.length) {
    kept.reverse();
    ns.write(LOG_FILE, kept.join("\n") + "\n", "w");
  }
}
