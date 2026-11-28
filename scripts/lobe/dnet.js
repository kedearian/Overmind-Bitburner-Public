// lobe/dnet.js: the dark net lobe on home. Keeps one scout on darkweb, owns the book, runs the farm.
// Static RAM: 4.4 GB (exec 1.3, scp 0.6, getPlayer 0.5, isRunning, getScriptRam, serverExists, max/used RAM;
// getDarknetInstability is free). darkweb is home's only dark net link; the tree spreads from there. Owns the
// password book (agents post finds on DNET_FIND, the lobe publishes their view on DNET_MAZE), runs the charisma
// farm in the GB the brain grants (DNET_GEN generation), ships the book in report.keep. The brain's order:
// `want {charisma, farm}` and priced `requests[]` (maze, promote); the lobe decides the dig row, the maze
// caches, phishing (lobe/dnet/goal.js), promote threads (plan/dnet/promote.js) and its scouts carry its policy
// (plan/dnet/policy.js). It reports value, answers, doing.
// Gotchas: agents are never killed: a stop publishes stamp "off" and they retire
// themselves; files go to darkweb only when the agents' code stamp changes;
// the book loads from keep only once WORLD names the epoch (an install rebuilds the net), and finds wait in
// the port until then; charisma is ours from ns.getPlayer() each pass (the order's figure lags up to 5%).

import { startLobe, RESTART_REASONS } from "/lobe/kit.js";
import { PORT, drain, publish, peekAtVersion } from "/core/ports.js";
import { DEFAULTS } from "/lobe/dnet-cfg.js";
import {
  AGENT_SCRIPTS,
  AGENT_FILES,
  WIRE_VERSION,
  emptyBook,
  applyFind,
  agentView,
  generationBody,
  keepToSave,
  bookFromKeep,
  pruneAgents,
  bookSummary,
  stampOf,
  staleBookHosts,
} from "/plan/dnet/book.js";
import { requestsByKind, nextMazeStep, answersOf, cashDelivered, digRate, digMinutesLeft, stallMs, topHoldReasons, ratesPerHour } from "/lobe/dnet/goal.js";
import { promoteThreads } from "/plan/dnet/promote.js";
import { LAB_TABLE, isPadRow } from "/plan/dnet/data.js";
import { farmShape, shouldRegrowFarm } from "/lobe/dnet/farm.js";
import { isFiniteNumber, numberOrZero, valueOrIfFalsy, valueOrIfMissing } from "/core/helpers.js";

export const DARKWEB_HOST = "darkweb";
const OFF = "off";
const STAMP_MS = 10000;

/** The row the current lab hangs off (its depth less one, as nextMazeStep digs to), or null with no maze request. */
export function mazeLabRow(mazeRequest) {
  if (!mazeRequest) {
    return null;
  }
  const lab = LAB_TABLE[mazeRequest.labyrinthHost];
  if (!lab) {
    return null;
  }
  return lab.depth - 1;
}

/** Newest first, by the row's `at` (a missing `at` counts as 0). */
function newestFirst(first, second) {
  return valueOrIfFalsy(second.at, 0) - valueOrIfFalsy(first.at, 0);
}

/** Oldest first, by the row's `at` (a missing `at` counts as 0). */
function oldestFirst(first, second) {
  return valueOrIfFalsy(first.at, 0) - valueOrIfFalsy(second.at, 0);
}

/** The newest walker row, or null. */
function newestWalker(agentRows) {
  const walkers = [];
  for (const agent of agentRows) {
    if (agent.role === "walk") {
      walkers.push(agent);
    }
  }
  walkers.sort(newestFirst);
  return valueOrIfFalsy(walkers[0], null);
}

/** Every blocked host the scouts see, {host: {ramGigabytes, maxGb, difficulty}}; a later scout row's figure wins. */
function blockedHostsOf(agentRows) {
  const scouts = [];
  for (const agent of agentRows) {
    if (agent.role === "scout" && agent.near && typeof agent.near === "object") {
      scouts.push(agent);
    }
  }
  scouts.sort(oldestFirst);
  const blocked = {};
  for (const scout of scouts) {
    for (const [host, entry] of Object.entries(scout.near)) {
      if (entry && Number(entry.ramGigabytes) > 0) {
        blocked[host] = entry;
      }
    }
  }
  return blocked;
}

/** The number, or null when it is not finite. */
function finiteOrNull(value) {
  if (Number.isFinite(Number(value))) {
    return Number(value);
  }
  return null;
}

/** The five biggest blocked hosts with their GB, RAM and difficulty. */
function biggestBlocks(blocked) {
  const entries = Object.entries(blocked);
  entries.sort((first, second) => Number(second[1].ramGigabytes) - Number(first[1].ramGigabytes));
  const top = [];
  for (const [host, entry] of entries.slice(0, 5)) {
    top.push({
      host,
      ramGigabytes: Math.round(Number(entry.ramGigabytes)),
      maxGb: finiteOrNull(entry.maxGb),
      difficulty: finiteOrNull(entry.difficulty),
    });
  }
  return top;
}

/** The promote drones' summed counters {threads, calls, failed}, or null with no promote drone. */
function promoteStatsOf(agentRows) {
  const drones = [];
  for (const agent of agentRows) {
    if (agent.role === "promote") {
      drones.push(agent);
    }
  }
  if (!drones.length) {
    return null;
  }
  let threads = 0;
  let calls = 0;
  let failed = 0;
  for (const drone of drones) {
    threads = threads + numberOrZero(drone.threads);
    calls = calls + numberOrZero(drone.calls);
    failed = failed + numberOrZero(drone.failed);
  }
  return { threads, calls, failed };
}

/** The report's walk block, or null with no walker. */
function walkView(walker, book) {
  if (!walker) {
    return null;
  }
  let won = false;
  if (walker.labyrinthHost) {
    won = walker.labyrinthHost in book.passwordByHost;
  }
  return {
    labyrinthHost: valueOrIfFalsy(walker.labyrinthHost, null),
    moves: numberOrZero(walker.moves),
    won,
  };
}

/** Seconds the lobe has run, or 0 before its first run. */
function ranSeconds(state) {
  if (state.runSince) {
    return Math.round((Date.now() - state.runSince) / 1000);
  }
  return 0;
}

/**
 * The report state from the book, the farm and the maze request `q`. s.step is the
 * lobe's maze step (lobe/dnet/goal.js nextMazeStep); mazeCharisma feeds the Eye. The measured block (dig, rates, holds, blocked, node) is the Eye's: what the net
 * did this window, not what it holds. blocked.ramGigabytes counts every host the scouts see, scouted or not.
 */
export function buildReportState(book, state, mazeRequest, now = Date.now()) {
  const summary = bookSummary(book);
  const agentRows = Object.values(book.agents);
  const farmRows = Object.values(book.farm);
  const walker = newestWalker(agentRows);
  const step = valueOrIfFalsy(state.step, null);
  const stats = valueOrIfFalsy(book.stats, {});
  const rate = digRate(stats, now);
  // every blocked host a scout sees (its own and its neighbours, row field `near`), counted once: the latest row's figure
  const blocked = blockedHostsOf(agentRows);
  const top = biggestBlocks(blocked);

  let digLab = null;
  if (mazeRequest && mazeRequest.labyrinthHost) {
    digLab = mazeRequest.labyrinthHost;
  }
  let need = null;
  let etaMin = null;
  if (step && step.step === "row") {
    need = step.need;
    etaMin = digMinutesLeft(step.have, step.need, rate);
  }
  let pushRow = null;
  if (state.push) {
    pushRow = state.push.row;
  }

  let blockedGb = 0;
  for (const entry of Object.values(blocked)) {
    blockedGb = blockedGb + Number(entry.ramGigabytes);
  }

  let farmBlock = null;
  if (state.farm) {
    farmBlock = farmView(state, farmRows);
  }
  let promoteSym = null;
  if (state.promote) {
    promoteSym = state.promote.stockSymbol;
  }
  let goal = null;
  if (step) {
    goal = {
      step: step.step,
      have: step.have,
      need: step.need,
      why: step.why,
    };
  }
  let mazeCharisma = null;
  if (mazeRequest) {
    mazeCharisma = numberOrZero(mazeRequest.charisma);
  }

  return {
    formatVersion: 2,
    mode: state.mode,
    opened: summary.cracked,
    deepest: summary.deepest,
    agents: agentRows.length,
    roles: summary.roles,
    book: { hosts: summary.hosts, cracked: summary.cracked, held: summary.held },
    dig: {
      row: summary.deepest,
      labyrinthHost: digLab,
      labRow: mazeLabRow(mazeRequest),
      need,
      rowsPerMin: rate,
      etaMin,
      push: pushRow,
    },
    rates: ratesPerHour(state.samples, now),
    holds: topHoldReasons(book.held),
    // freedGb: cleared this epoch (the rate is rates.freedGbPerMin); top: the five biggest blocks with the host's RAM and difficulty
    blocked: {
      hosts: Object.keys(blocked).length,
      ramGigabytes: Math.round(blockedGb),
      freedGb: numberOrZero(stats.freedGb),
      top,
    },
    node: { digs: valueOrIfFalsy(Number(stats.digs), 1), rowsLost: numberOrZero(stats.rowsLost) },
    caches: {
      opened: book.caches.opened,
      money: book.caches.money,
      programs: book.caches.programs,
      market: book.caches.market,
      gifts: book.caches.gifts,
      prizes: book.caches.prizes,
    },
    // contractHosts: hosts off the scan that hold contracts (brain/world.js lists them)
    contractHosts: valueOrIfFalsy(book.caches.contractCacheHosts, []),
    // expPerS: our measured charisma exp a second (every source, the farm the bulk) once the ring spans 60 s;
    // before that the model's figure (landed calls x the exp formula), and expBasis says which
    farm: farmBlock,
    promote: promoteSym,
    // the promote drones' own counters (worker/dnet/promote.js): whether their calls land, not only that they run
    promoteStats: promoteStatsOf(agentRows),
    walk: walkView(walker, book),
    goal,
    mazeCharisma,
    starts: recentStarts(state.starts, now),
    secondsUp: ranSeconds(state),
    why: state.why,
  };
}

/** The report's farm block. */
function farmView(state, farmRows) {
  let measured = null;
  if (state.charismaNow && Number.isFinite(state.charismaNow.expPerS)) {
    measured = state.charismaNow.expPerS;
  }
  let model = 0;
  for (const row of farmRows) {
    model = model + numberOrZero(row.expPerS);
  }
  let expPerS = measured;
  let expBasis = "measured";
  let expSpanS = null;
  if (measured === null) {
    expPerS = model;
    expBasis = "model";
  } else {
    expSpanS = state.charismaNow.sampleSpanSeconds;
  }
  // expSpanS: the measured rate's ring
  return {
    procs: farmRows.length,
    ramGigabytes: state.farm.ramGigabytes,
    gen: state.gen,
    expPerS,
    expBasis,
    expSpanS,
  };
}

/** The lobe's book to keep across restarts, or undefined before the book is restored. */
function keepFor(state, book, kit) {
  if (state.restored) {
    return keepToSave(book, kit.ctx.epoch);
  }
  return undefined;
}

/** @param {NS} ns */
export async function main(ns) {
  const kit = startLobe(ns, { name: "dnet", reportMs: DEFAULTS.reportMs });
  let book = emptyBook();
  // a restart finds the last view still on DNET_MAZE: its maze map seeds the restored book
  const lastView = valueOrIfFalsy(peekAtVersion(ns, PORT["DNET_MAZE"], WIRE_VERSION), {});
  const savedMaze = valueOrIfFalsy(lastView.maze, null);
  // gen starts at the clock: a restarted lobe never shares a generation with the old farm (one bump a pass at most)
  const state = {
    mode: "wait",
    navigatorOn: false,
    doorUp: false,
    stamp: "",
    copied: "",
    stampAt: -Infinity,
    sweptAt: Date.now(),
    gen: Date.now(),
    farm: null,
    farmKey: "",
    farmSince: 0,
    promoteGen: 0,
    promoteSym: "",
    promote: null,
    step: null,
    push: null,
    charismaNow: null,
    runSince: 0,
    restored: false,
    why: "noOrder",
    samples: [],
    heldLogged: {},
    starts: [],
  };

  function bumpGeneration() {
    state.gen += 1;
    publish(ns, PORT["DNET_GEN"], generationBody(state.gen));
  }

  bumpGeneration();
  let config = { ...DEFAULTS };
  while (!kit.stopping) {
    await kit.tick(config.passMs);
    if (kit.stopping) {
      break;
    }
    for (const job of kit.jobs) {
      kit.done(job.id, false, "unknownCmd");
    }
    const order = kit.order;
    let orderConfig = {};
    if (order && order.configuration) {
      orderConfig = order.configuration;
    }
    config = { ...DEFAULTS, ...orderConfig };
    const requests = requestsByKind(order);
    try {
      if (!state.restored && order && kit.world) {
        const restore = bookFromKeep(order.keep, kit.ctx.epoch, kit.world.node);
        book = restore.book;
        book.maze = savedMaze;
        state.restored = true;
        const hostCount = Object.keys(book.passwordByHost).length;
        kit.decide("book", restore.why, `hosts=${hostCount} epoch=${kit.ctx.epoch} digs=${book.stats.digs} rowsLost=${book.stats.rowsLost}`);
      }
      if (state.restored) {
        // the pushes past it are this pass's: a restored log never logs twice
        const lastPush = book.stats.pushes.at(-1);
        // before the restore a find would land in a book the keep replaces
        for (const find of drain(ns, PORT["DNET_FIND"])) {
          logScoutStarts(
            state,
            book,
            find,
            Date.now(),
          );
          applyFind(book, find, Date.now());
        }
        digRecord(
          kit,
          book,
          lastPush,
          state.heldLogged,
        );
      }
      pruneAgents(book, Date.now(), config.agentStaleMs);
      let player = null;
      try {
        player = ns.getPlayer();
      } catch {
        player = null;
      }
      let charismaExp = null;
      if (player) {
        charismaExp = Number(player.exp.charisma);
      }
      takeSample(
        state,
        book,
        Date.now(),
        config.reportMs,
        charismaExp,
      );
      // the exp rate is a farmed climb only: samples since the farm's first running pid, none while a granted shape waits for room
      const farmOn = farmRunning(state.farm);
      if (farmOn) {
        if (!state.farmSince) {
          state.farmSince = Date.now();
        }
      } else {
        state.farmSince = 0;
      }
      let rateSamples = state.samples;
      if (farmOn) {
        rateSamples = [];
        for (const sample of state.samples) {
          if (sample.at >= state.farmSince) {
            rateSamples.push(sample);
          }
        }
      }
      state.charismaNow = charismaReading(player, rateSamples, farmOn);
      // the lobe holds its generation each pass: the brain writes a dead one while it sees no dnet lobe (os-brain.js talk)
      publish(ns, PORT["DNET_GEN"], generationBody(state.gen));
      pass(
        ns,
        kit,
        state,
        book,
        config,
        bumpGeneration,
        requests,
      );
    } catch (err) {
      kit.error("pass", err);
      state.why = "error";
    }
    if (order) {
      const now = Date.now();
      const reportState = buildReportState(
        book,
        state,
        requests.maze,
        now,
      );
      let doingStep = null;
      if (reportState.goal) {
        doingStep = reportState.goal.step;
      } else {
        doingStep = valueOrIfFalsy(state.mode, null);
      }
      let doingLab = null;
      if (requests.maze) {
        doingLab = requests.maze.labyrinthHost;
      }
      const doing = {
        step: doingStep,
        labyrinthHost: doingLab,
        walkers: valueOrIfFalsy(reportState.roles.walk, 0),
        agents: reportState.agents,
      };
      kit.report(reportState, {
        mode: state.mode,
        why: state.why,
        doing,
        value: cashDelivered(book),
        answers: answersOf(order, state, book),
        keep: keepFor(state, book, kit),
      });
    }
  }
  // a restart keeps the maze view up, as HGW keeps its workers
  const restarting = RESTART_REASONS.includes(kit.stopWhy);
  if (!restarting) {
    publish(ns, PORT["DNET_MAZE"], agentView(book, { at: Date.now(), stamp: OFF }));
    bumpGeneration();
  }
  kit.bye();
}

/**
 * The dig record (decide log): one line per new deepest row, per change in the held count, per new held mark
 * (its host, model and the scout's full why), and per push finished since
 * `lastPush` (the gap crossings, read live against the dig's seconds). `logged` is {host: at} of the marks
 * already written: a mark set again after its retry is a new hold.
 */
function digRecord(kit, book, lastPush, logged) {
  const deepest = bookSummary(book).deepest;
  const stats = valueOrIfFalsy(book.stats, {});
  const pushes = valueOrIfFalsy(stats.pushes, []);
  const newPushes = pushes.slice(pushes.indexOf(lastPush) + 1);
  for (const push of newPushes) {
    const fields = {
      target: push.target,
      row: push.row,
      threads: push.threads,
      calls: push.calls,
      moved: push.moved,
      difficulty: push.difficulty,
      log: "node",
    };
    kit.log({ box: "decisions", line: kit.line("dnet", "pushed", fields) });
  }
  for (const [host, mark] of Object.entries(book.held)) {
    if (!mark || logged[host] === mark.at) {
      continue;
    }
    logged[host] = mark.at;
    const fields = {
      host,
      model: valueOrIfFalsy(mark.model, "?"),
      why: valueOrIfFalsy(mark.why, "?"),
      log: "node",
    };
    kit.log({ box: "decisions", line: kit.line("dnet", "held", fields) });
  }
  for (const host of Object.keys(logged)) {
    if (!book.held[host]) {
      delete logged[host];
    }
  }
  if (deepest >= 0) {
    const rowAt = valueOrIfFalsy(stats.rowAt, {});
    const rowTime = valueOrIfMissing(rowAt[deepest], "?");
    const digs = valueOrIfMissing(stats.digs, "?");
    kit.decide("row", `row${deepest}`, `at=${rowTime} digs=${digs} log=node`);
  }
  const holdParts = [];
  for (const [why, count] of topHoldReasons(book.held)) {
    holdParts.push(`${why}:${count}`);
  }
  const holdText = valueOrIfFalsy(holdParts.join(","), "none");
  kit.decide("holds", `held${Object.keys(book.held).length}`, `top=${holdText}`);
}

/** Agent starts and copies in the last 60 s: {startCount, copies}, summed from the `log` rows {at, startCount, copies}. */
export function recentStarts(log, now) {
  const recent = [];
  for (const row of valueOrIfFalsy(log, [])) {
    if (now - row.at < 60000) {
      recent.push(row);
    }
  }
  let starts = 0;
  let copies = 0;
  for (const row of recent) {
    starts = starts + row.startCount;
  }
  for (const row of recent) {
    copies = copies + row.copies;
  }
  return { startCount: starts, copies };
}

/** Logs `n` starts and `copies` copies at `now` and drops rows past 60 s. */
export function logStarts(state, now, starts, copies = 0) {
  if (starts > 0 || copies > 0) {
    state.starts.push({ at: now, startCount: starts, copies });
  }
  while (state.starts.length && now - state.starts[0].at >= 60000) {
    state.starts.shift();
  }
}

/** How much a scout's tally `field` grew since its last row, never below 0. */
function tallyGrowth(data, previous, field) {
  return Math.max(0, numberOrZero(data[field]) - numberOrZero(previous[field]));
}

/** A scout row's placed and copied tallies less its last row's go to the start log; a row with no earlier row only sets the baseline. */
export function logScoutStarts(state, book, find, now) {
  if (!find || find.kind !== "agent") {
    return;
  }
  const data = find.data;
  if (!data || data.role !== "scout") {
    return;
  }
  const agentKey = String(valueOrIfFalsy(data.key, `${find.host}#scout`));
  const previous = book.agents[agentKey];
  if (!previous) {
    return;
  }
  const placed = tallyGrowth(data, previous, "placed");
  const copied = tallyGrowth(data, previous, "copied");
  logStarts(
    state,
    now,
    placed,
    copied,
  );
}

/** One sample per reportMs into a 10 min ring: the rates (goal.js ratesPerHour) read the window's ends. */
function takeSample(state, book, now, everyMs, charismaExp = null) {
  const last = state.samples[state.samples.length - 1];
  if (last && now - last.at < Math.max(1000, valueOrIfFalsy(everyMs, 5000))) {
    return;
  }
  state.samples.push({
    at: now,
    caches: book.caches.opened,
    money: book.caches.money,
    cracked: Object.keys(book.passwordByHost).length,
    charismaExpTotal: charismaExp,
    freed: numberOrZero(book.stats.freedGb),
  });
  while (state.samples.length && now - state.samples[0].at > 600000) {
    state.samples.shift();
  }
}

/** True for a slot that holds a started process. */
function isStartedPid(pid) {
  return pid > 0;
}

/** A farm runs when a slot holds a pid; a shape the brain granted but home could not place is no farm. */
export function farmRunning(farm) {
  if (!farm || !Array.isArray(farm.pids)) {
    return false;
  }
  return farm.pids.some(isStartedPid);
}

/**
 * Our charisma: {level, expPerS, sampleSpanSeconds}. expPerS = the exp delta over the sample ring, null under 60 s of samples or
 * across an install (the figure fell); sampleSpanSeconds its ring's seconds while the farm runs (farmed). Null without a player read.
 */
export function charismaReading(player, samples, farmed = true) {
  if (!player || !player.skills || !player.exp || !player.mults) {
    return null;
  }
  const rows = [];
  for (const sample of valueOrIfFalsy(samples, [])) {
    if (sample && isFiniteNumber(sample.charismaExpTotal)) {
      rows.push(sample);
    }
  }
  const first = rows[0];
  const last = rows[rows.length - 1];
  let seconds = 0;
  if (first && last) {
    seconds = (last.at - first.at) / 1000;
  }
  let expPerS = null;
  if (seconds >= 60 && last.charismaExpTotal >= first.charismaExpTotal) {
    expPerS = (last.charismaExpTotal - first.charismaExpTotal) / seconds;
  }
  let spanS = null;
  if (farmed && expPerS !== null) {
    spanS = seconds;
  }
  return { level: numberOrZero(player.skills.charisma), expPerS, sampleSpanSeconds: spanS };
}

/** The file's text, or "" when it cannot be read. */
function textOrEmpty(ns, file) {
  try {
    return ns.read(file);
  } catch {
    return "";
  }
}

/** One pass: mode, navigator, stamp, door, the maze step, the view, farm. */
function pass(ns, kit, state, book, config, bumpGeneration, requests) {
  const order = kit.order;
  let want = {};
  if (order && order.want) {
    want = order.want;
  }
  if (!order) {
    state.mode = "wait";
  } else if (requests.maze) {
    state.mode = "maze";
  } else {
    state.mode = "net";
  }
  if (state.mode === "wait") {
    state.why = "noOrder";
    return;
  }
  state.navigatorOn = true;
  try {
    ns.dnet.getDarknetInstability();
  } catch {
    state.navigatorOn = false;
  }
  if (!state.navigatorOn) {
    kit.decide("mode", "noNavigator", "probe=throws");
    state.runSince = 0;
    state.why = "noNavigator";
    return;
  }
  kit.decide("mode", state.mode, `order=${order.orderVersion}`);

  const now = Date.now();
  if (!state.runSince) {
    state.runSince = now;
  }
  if (now - state.stampAt >= STAMP_MS) {
    state.stampAt = now;
    const texts = [];
    for (const file of AGENT_FILES) {
      texts.push(textOrEmpty(ns, file));
    }
    state.stamp = stampOf(texts);
  }
  if (!state.stamp) {
    state.why = "agentFilesMissing";
    return;
  }
  if (state.copied !== state.stamp) {
    let copiedOk = false;
    try {
      copiedOk = ns.scp(AGENT_FILES, DARKWEB_HOST, "home") === true;
    } catch {
      copiedOk = false;
    }
    if (copiedOk) {
      state.copied = state.stamp;
      logStarts(
        state,
        now,
        0,
        1,
      );
      kit.decide("copy", state.stamp, `host=${DARKWEB_HOST} files=${AGENT_FILES.length}`);
    }
  }
  door(
    ns,
    kit,
    state,
    config,
  );
  if (now - state.sweptAt >= config.sweepMs) {
    state.sweptAt = now;
    // a gone dark net host answers getServerMaxRam 0 without a throw; serverExists answers false
    function hostExists(host) {
      return ns.serverExists(host);
    }
    for (const host of staleBookHosts(book, hostExists)) {
      const drop = {
        formatVersion: 1,
        kind: "drop",
        host,
        by: "lobe",
        data: null,
        at: now,
      };
      applyFind(book, drop, now);
    }
  }
  // the order's figure only when the player read failed
  let charisma = 0;
  if (state.charismaNow) {
    charisma = state.charismaNow.level;
  } else {
    charisma = numberOrZero(want.charisma);
  }
  // the lobe's verdicts: the maze step (dig row, cache, charisma gate, walk) and the promote threads a request takes
  state.step = nextMazeStep(requests.maze, book, charisma);
  if (state.step) {
    kit.decide("maze", state.step.step, `lab=${requests.maze.labyrinthHost} ${state.step.why}`);
  }
  const deepest = bookSummary(book).deepest;
  let onRowStep = false;
  if (state.step && state.step.step === "row") {
    onRowStep = true;
  }
  // the dig stalled under an air gap: the frontier pushes a neighbor down (worker/dnet/push.js). Under a
  // structural gap no wait helps, so the push goes at once; an ordinary row waits pushAfterS
  let stall = null;
  if (onRowStep) {
    stall = stallMs(book.stats, now);
  }
  // an air gap sits below every eighth row (7, 15, 23...): a stall there is structural, so the push goes at once
  let gap = false;
  if (onRowStep && deepest >= 0) {
    gap = isPadRow(deepest);
  }
  let stalledLong = false;
  if (stall !== null && stall >= config.pushAfterS * 1000) {
    stalledLong = true;
  }
  if (gap || stalledLong) {
    let since = 0;
    if (stall !== null) {
      since = Math.round(stall / 1000);
    }
    state.push = { row: deepest, since };
  } else {
    state.push = null;
  }
  if (state.push) {
    kit.decide("push", `row${state.push.row}`, `stalledS=${state.push.since} gap=${gap}`);
  } else {
    kit.decide("push", "none", "digging");
  }
  let sym = "";
  if (requests.promote) {
    sym = requests.promote.stockSymbol;
  }
  if (sym && sym !== state.promoteSym) {
    state.promoteGen += 1;
    state.promoteSym = sym;
  }
  if (!sym) {
    state.promoteSym = "";
  }
  if (sym) {
    state.promote = { stockSymbol: sym, threads: promoteThreads(charisma, config.promoteCharges) };
  } else {
    state.promote = null;
  }
  let promoteOrder = null;
  if (state.promote && state.promote.threads > 0) {
    promoteOrder = { ...state.promote, gen: state.promoteGen };
  }
  let dig = null;
  if (state.step) {
    dig = state.step.dig;
  }
  const viewOptions = {
    at: now,
    stamp: state.stamp,
    charisma,
    // rule: off the maze route no scout starts a walker or a stasis link
    configuration: { ...config, labyrinth: Boolean(requests.maze) },
    promote: promoteOrder,
    // rule: a maze cache queues its aug at once and lifts every later aug price 1.9x, so it opens only on the maze route
    openMazeCaches: Boolean(requests.maze),
    dig,
    push: state.push,
  };
  publish(ns, PORT["DNET_MAZE"], {
    ...agentView(book, viewOptions),
    labRow: mazeLabRow(requests.maze), // the scouts on this row and below leave the walker room
  });
  farm(
    ns,
    kit,
    state,
    config,
    want,
    bumpGeneration,
    charisma,
  );
  if (!state.doorUp) {
    state.why = "doorDown";
  } else {
    state.why = `scout depth=${deepest}`;
  }
}

/** Keep a scout on darkweb; it spreads the rest (one crack a pass, scout before looter). */
function door(ns, kit, state, config) {
  if (ns.isRunning(AGENT_SCRIPTS.scout, DARKWEB_HOST)) {
    state.doorUp = true;
    return;
  }
  state.doorUp = false;
  if (state.copied !== state.stamp) {
    return;
  }
  const cost = ns.getScriptRam(AGENT_SCRIPTS.scout, DARKWEB_HOST);
  const free = ns.getServerMaxRam(DARKWEB_HOST) - ns.getServerUsedRam(DARKWEB_HOST);
  // exec takes whole threads only: a fractional or junk cfg value rounds down to at least one
  const wanted = Math.max(1, valueOrIfFalsy(Math.floor(Number(config.scoutThreads)), 1));
  let threads = 0;
  if (cost > 0) {
    threads = Math.min(wanted, Math.floor(free / cost));
  }
  if (threads < 1) {
    kit.decide("door", "full", `host=${DARKWEB_HOST} freeGb=${Math.round(free * 100) / 100}`);
    return;
  }
  let pid = 0;
  try {
    pid = ns.exec(AGENT_SCRIPTS.scout, DARKWEB_HOST, threads);
  } catch {
    pid = 0;
  }
  state.doorUp = pid > 0;
  if (pid > 0) {
    logStarts(state, Date.now(), 1);
  }
  let outcome = "execRefused";
  if (pid > 0) {
    outcome = "start";
  }
  kit.decide("door", outcome, `host=${DARKWEB_HOST} threads=${threads}`);
}

/** An error's message (or the thrown value), cut to 120 characters. */
function errorText(error) {
  let text = error;
  if (error && error.message) {
    text = error.message;
  }
  return String(text).slice(0, 120);
}

/**
 * Start or resize the farm on home in the granted GB. A new shape bumps the generation (the old one exits
 * inside 5 s); every pass execs only the slots not running, so the new shape fills as the old RAM frees.
 */
function farm(ns, kit, state, config, want, bumpGeneration, charisma) {
  let grantGb = 0;
  if (want.farm && Number(want.farm.ramGigabytes) > 0) {
    grantGb = Number(want.farm.ramGigabytes);
  }
  let scriptGb = 0;
  if (grantGb > 0) {
    scriptGb = ns.getScriptRam(AGENT_SCRIPTS.farm, "home");
  }
  // shaped on the grant, not on free RAM: the old generation's RAM must not shrink the new shape (the brain's
  // home pad keeps the grant's room; a slot that does not fit yet starts on a later pass)
  let timeFactor = 1;
  if (Number(want.authTimeFactor) > 0) {
    timeFactor = Number(want.authTimeFactor);
  }
  let shape = null;
  if (grantGb > 0) {
    shape = farmShape(
      grantGb,
      scriptGb,
      charisma,
      config,
      timeFactor,
    );
  }
  let key = "";
  if (shape) {
    key = `${shape.procs}x${shape.per}`;
  }
  let current = null;
  if (state.farm) {
    current = { procs: state.farm.pids.length, per: state.farm.per };
  }
  let regrow = false;
  if (key !== state.farmKey) {
    regrow = shouldRegrowFarm(
      current,
      shape,
      grantGb,
      scriptGb,
      charisma,
      config,
      timeFactor,
    );
  }
  if (regrow) {
    if (state.farmKey) {
      bumpGeneration();
    }
    state.farmKey = key;
    // the old generation holds its RAM until it reads the new gen (up to 5 s): its pids stay counted, with their GB
    const old = [];
    if (state.farm) {
      for (const entry of state.farm.old) {
        old.push(entry);
      }
      for (const pid of state.farm.pids) {
        if (pid > 0) {
          old.push([pid, state.farm.per * scriptGb]);
        }
      }
    }
    const decision = valueOrIfFalsy(key, "none");
    if (shape) {
      state.farm = {
        ramGigabytes: 0,
        per: shape.per,
        pids: new Array(shape.procs).fill(0),
        old,
      };
      kit.decide("farm", decision, `procs=${shape.procs} threads=${shape.per} gb=${Math.round(shape.ramGigabytes)} modelExpPerS=${Math.round(shape.modelExpPerSecond)} gen=${state.gen}`);
    } else {
      state.farm = null;
      kit.decide("farm", decision, `grantGb=${grantGb} ramGb=${scriptGb}`);
    }
  }
  if (!state.farm) {
    return;
  }
  const slots = state.farm;
  // room: the GB the brain lets the farm hold now (plan/place.js 7b): a slot past it would take another pad's free RAM
  let room = Infinity;
  if (Number.isFinite(Number(want.farm.room))) {
    room = Number(want.farm.room);
  }
  const stillOld = [];
  for (const entry of slots.old) {
    const [pid] = entry;
    if (ns.isRunning(pid)) {
      stillOld.push(entry);
    }
  }
  slots.old = stillOld;
  let held = 0;
  for (const [, oldGb] of slots.old) {
    held = held + oldGb;
  }
  let live = 0;
  for (const pid of slots.pids) {
    if (pid > 0 && ns.isRunning(pid)) {
      live += 1;
    }
  }
  for (let slot = 0; slot < slots.pids.length; slot++) {
    if (slots.pids[slot] > 0 && ns.isRunning(slots.pids[slot])) {
      continue;
    }
    slots.pids[slot] = 0;
    if (held + (live + 1) * slots.per * scriptGb > room + 1e-9) {
      break;
    }
    try {
      slots.pids[slot] = ns.exec(
        AGENT_SCRIPTS.farm,
        "home",
        { threads: slots.per, temporary: true },
        state.gen,
        slot,
      );
    } catch (error) {
      slots.pids[slot] = 0;
      kit.note("farmExec", "farmThrew", { slot, threads: slots.per, err: errorText(error) });
    }
    // home is full: every slot is the same size
    if (!(slots.pids[slot] > 0)) {
      break;
    }
    logStarts(state, Date.now(), 1);
    live += 1;
  }
  slots.ramGigabytes = held + live * slots.per * scriptGb;
}
