// lobe/dnet/goal.js: the dark net lobe's own verdicts, pure, 0 GB. The brain
// sends priced requests (`maze {aug, labyrinthHost, charisma, queued}`, `promote {stockSymbol}`);
// this file turns them and the book into the maze step the net works on, the answers
// and the value (the promote maths: plan/dnet/promote.js), and reads the measured side
// (rows/min, the dig ETA, cache rates, holds) off the book's stats. Only lobe/dnet.js imports it.
// Gotcha: a walker's win is the lab's password in the book (walk.js posts it).

import { LAB_TABLE } from "/plan/dnet/data.js";
import { bookSummary } from "/plan/dnet/book.js";
import { answerRequests } from "/lobe/kit.js";
import { isFiniteNumber, valueOrIfFalsy } from "/core/helpers.js";

/** True for a request row that names its kind. */
function hasKind(request) {
  if (!request) {
    return false;
  }
  return typeof request.kind === "string";
}

/** True for a maze request that names its aug and its lab. */
function isMazeRequest(request) {
  if (request.kind !== "maze") {
    return false;
  }
  if (!request.aug) {
    return false;
  }
  if (!request.labyrinthHost) {
    return false;
  }
  return true;
}

/** True for a promote request that names a stock symbol. */
function isPromoteRequest(request) {
  if (request.kind !== "promote") {
    return false;
  }
  if (typeof request.stockSymbol !== "string") {
    return false;
  }
  if (!request.stockSymbol) {
    return false;
  }
  return true;
}

/** The order's requests by kind: {maze, promote}. */
export function requestsByKind(order) {
  let rows = [];
  if (order && Array.isArray(order.requests)) {
    rows = order.requests.filter(hasKind);
  }
  const maze = valueOrIfFalsy(rows.find(isMazeRequest), null);
  const promote = valueOrIfFalsy(rows.find(isPromoteRequest), null);
  return { maze, promote };
}

/** One maze step: {step, have, need, why, dig}. */
function stepResult(step, why, have = null, need = null, dig = null) {
  return {
    step,
    have,
    need,
    why,
    dig,
  };
}

/** Newest first, by the row's `at` (a missing `at` counts as 0). */
function newestFirst(first, second) {
  return valueOrIfFalsy(second.at, 0) - valueOrIfFalsy(first.at, 0);
}

/** The newest walker row on lab `lab`, or null. */
function newestWalkerOn(agents, lab) {
  const walkers = [];
  for (const agent of Object.values(agents)) {
    if (agent.role === "walk" && agent.labyrinthHost === lab) {
      walkers.push(agent);
    }
  }
  walkers.sort(newestFirst);
  return valueOrIfFalsy(walkers[0], null);
}

/**
 * The step the net takes toward the maze request q {aug, labyrinthHost, charisma, queued}: install (the aug is
 * queued or its prize cache opened: the brain's install trigger), cache (the lab is walked, its cache
 * waits for a looter), row (the maze hangs off a row the net has not opened: dig there), charisma
 * (under the maze's gate), walk (a walker is on it, or the scout next door starts one). Null with no
 * request. {step, have, need, why, dig}.
 */
export function nextMazeStep(mazeRequest, book, charisma) {
  if (!mazeRequest) {
    return null;
  }
  let prized = false;
  if (Array.isArray(book.caches.prizes)) {
    prized = book.caches.prizes.includes(mazeRequest.aug);
  }
  if (mazeRequest.queued === true || prized) {
    let reason = "prizeOpened";
    if (mazeRequest.queued === true) {
      reason = "augQueued";
    }
    return stepResult("install", reason);
  }
  if (mazeRequest.labyrinthHost in book.passwordByHost) {
    return stepResult("cache", `open:${mazeRequest.labyrinthHost}`);
  }
  let labDepth = 1;
  if (LAB_TABLE[mazeRequest.labyrinthHost]) {
    labDepth = LAB_TABLE[mazeRequest.labyrinthHost].depth;
  }
  const row = labDepth - 1;
  const deepest = bookSummary(book).deepest;
  if (isFiniteNumber(deepest) && deepest < row) {
    return stepResult(
      "row",
      `mazeHangsOff:${row}`,
      deepest,
      row,
      Math.max(0, deepest),
    );
  }
  const gate = valueOrIfFalsy(Number(mazeRequest.charisma), 0);
  const level = Math.floor(valueOrIfFalsy(charisma, 0));
  if (level < gate) {
    return stepResult(
      "charisma",
      `mazeGate:${mazeRequest.labyrinthHost}`,
      level,
      gate,
    );
  }
  const walker = newestWalkerOn(book.agents, mazeRequest.labyrinthHost);
  if (walker) {
    return stepResult("walk", `moves:${valueOrIfFalsy(Number(walker.moves), 0)}`);
  }
  return stepResult("walk", "waitScout");
}

/** A refused request: {granted: false, why, hours: null}. */
function refusal(why) {
  return { granted: false, why, hours: null };
}

/** A granted request: {granted: true, amount, why, hours}. */
function grant(amount, why, hours) {
  return {
    granted: true,
    amount,
    why,
    hours,
  };
}

/** The lobe's answers: s = {navigatorOn, doorUp, step, promote: {stockSymbol, threads} | null}. */
export function answersOf(order, state, book) {
  const roles = bookSummary(book).roles;
  const step = state.step;

  function answerMaze(request) {
    if (!state.navigatorOn) {
      return refusal("noNavigator");
    }
    if (!step) {
      return refusal("noStep");
    }
    if (step.step === "install" || step.step === "cache") {
      return grant(request.aug, step.why, 0);
    }
    if (step.step === "charisma") {
      return refusal(`charismaShort ${step.have}/${step.need}`);
    }
    if (step.step === "row") {
      if (state.doorUp) {
        return grant(request.aug, `dig ${step.have}/${step.need}`, null);
      }
      return refusal("labUnreachable doorDown");
    }
    return grant(request.aug, `walk ${step.why}`, null);
  }

  function answerPromote(request) {
    if (!state.navigatorOn) {
      return refusal("noNavigator");
    }
    let threads = 0;
    if (state.promote && state.promote.stockSymbol === request.stockSymbol) {
      threads = state.promote.threads;
    }
    if (threads > 0) {
      const drones = valueOrIfFalsy(roles.promote, 0);
      return grant(threads, `threads=${threads} drones=${drones}`, 0);
    }
    return refusal("noThreads");
  }

  return answerRequests(order, {
    maze: answerMaze,
    promote: answerPromote,
  });
}

/** The cash the net delivered this install (the book wipes on a new epoch). */
export function cashDelivered(book) {
  if (book && book.caches && isFiniteNumber(book.caches.money)) {
    return book.caches.money;
  }
  return null;
}

// ---- the measured side: rows, walks, caches and holds, read off the book (windows, never guesses)

/** The first-crack times of stats.rowAt as numbers, dropping any that are not finite. */
function rowTimes(stats) {
  let rowAt = {};
  if (stats && stats.rowAt) {
    rowAt = stats.rowAt;
  }
  const times = [];
  for (const value of Object.values(rowAt)) {
    const rowTime = Number(value);
    if (isFiniteNumber(rowTime)) {
      times.push(rowTime);
    }
  }
  return times;
}

/**
 * Rows opened per minute: first cracks (stats.rowAt) inside the last windowMs, the oldest of them the
 * baseline. Null under two rows or under 30 s of span: no rate from one point.
 */
export function digRate(stats, now, windowMs = 600000) {
  const times = [];
  for (const rowTime of rowTimes(stats)) {
    if (now - rowTime <= windowMs) {
      times.push(rowTime);
    }
  }
  times.sort((first, second) => first - second);
  if (times.length < 2) {
    return null;
  }
  const spanMin = (now - times[0]) / 60000;
  if (spanMin >= 0.5) {
    return (times.length - 1) / spanMin;
  }
  return null;
}

/** Minutes to row `need` from row `have` at `rate` rows/min, or null. */
export function digMinutesLeft(have, need, rate) {
  if (isFiniteNumber(have) && isFiniteNumber(need) && isFiniteNumber(rate) && rate > 0) {
    return Math.max(0, (need - have) / rate);
  }
  return null;
}

/** Milliseconds since the dig last opened a new row (the latest stats.rowAt), or null with no row yet. */
export function stallMs(stats, now) {
  const times = rowTimes(stats);
  if (times.length) {
    return Math.max(0, now - Math.max(...times));
  }
  return null;
}

/** Held marks grouped by their reason's first word: [[why, n]] largest first, at most n rows. */
export function topHoldReasons(held, limit = 3) {
  const countByWord = {};
  for (const mark of Object.values(valueOrIfFalsy(held, {}))) {
    let reason = "?";
    if (mark && mark.why) {
      reason = mark.why;
    }
    let firstWord = String(reason).split(/[ =]/)[0];
    if (!firstWord) {
      firstWord = "?";
    }
    countByWord[firstWord] = valueOrIfFalsy(countByWord[firstWord], 0) + 1;
  }
  const groups = Object.entries(countByWord);
  groups.sort((first, second) => second[1] - first[1]);
  return groups.slice(0, limit);
}

/**
 * Per-hour rates over the sample ring [{at, caches, money, cracked}] (one every few seconds, a
 * 10 min window): {cachesPerH, moneyPerH, cracksPerH}, or null under minS seconds of samples.
 */
export function ratesPerHour(samples, now, windowMs = 600000, minSeconds = 60) {
  const rows = [];
  for (const sample of valueOrIfFalsy(samples, [])) {
    if (sample && isFiniteNumber(sample.at) && now - sample.at <= windowMs) {
      rows.push(sample);
    }
  }
  if (rows.length < 2) {
    return null;
  }
  const first = rows[0];
  const last = rows[rows.length - 1];
  const hours = (last.at - first.at) / 3.6e6;
  if (!(hours > 0) || hours * 3600 < minSeconds) {
    return null;
  }

  function perHour(field) {
    if (isFiniteNumber(first[field]) && isFiniteNumber(last[field])) {
      return Math.round((last[field] - first[field]) / hours);
    }
    return null;
  }

  // freedGbPerMin: blocked RAM the free drones cleared (stats.freedGb), a minute: the pace the net gives its RAM back at
  let freedGbPerMin = null;
  if (isFiniteNumber(first.freed) && isFiniteNumber(last.freed)) {
    freedGbPerMin = Math.round(((last.freed - first.freed) / (hours * 60)) * 100) / 100;
  }
  return {
    cachesPerH: perHour("caches"),
    moneyPerH: perHour("money"),
    cracksPerH: perHour("cracked"),
    freedGbPerMin,
  };
}
