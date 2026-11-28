// plan/go/endgame.js: the exact endgame for 5x5. With few empty points left, every line to the end
// is searched: our nodes take the best move, the AI's nodes average over its reply spread (the
// AI port rolled ENDGAME_ROLLS times, identical replies folded together). The value of a line is
// 1 for a win, 0 for a loss, plus a tiny share of the final margin so that among equal chances
// the bigger score wins. Scored as getScore does (komi to white, black wins a tie).
// Gives up (null) past ENDGAME_NODES positions, or once root.clock() passes root.deadline when
// both are given. Pure, 0 GB.

import { EMPTY, BLACK, WHITE, boardKey, historyHas, historyWith } from "/plan/go/board.js";
import { readForReply } from "/plan/go/ai.js";
import { chooseReply } from "/plan/go/ai-moves.js";
import { putStone, isOnePointEye, areaScore } from "/plan/go/life-base.js";
import { playtimeRolls } from "/plan/go/known.js";

/** The search runs when this many empty points or fewer are left. */
export const ENDGAME_EMPTIES = 8;

/** AI rolls per board for its reply spread. */
export const ENDGAME_ROLLS = 64;

/** Positions searched before the search gives up. */
export const ENDGAME_NODES = 8000;

/** The share of the margin added to a line's value, small enough never to outweigh a win. */
const MARGIN_SHARE = 0.0001;

/** Empty points on the cells. */
export function emptyCount(cells) {
  let count = 0;
  for (let i = 0; i < cells.length; i += 1) {
    if (cells[i] === EMPTY) {
      count += 1;
    }
  }
  return count;
}

function finalValue(search, cells) {
  const geometry = search.geometry;
  areaScore(cells, geometry);
  const margin = geometry.black - geometry.white - search.komi;
  let value = MARGIN_SHARE * margin;
  if (margin >= 0) {
    value += 1;
  }
  return value;
}

function countNode(search) {
  search.nodes += 1;
  if (search.nodes > search.nodeLimit) {
    throw new Error("endgame too big");
  }
  // Check the clock every 32 positions.
  if (search.clock && search.nodes % 32 === 0 && search.clock() > search.deadline) {
    throw new Error("endgame out of time");
  }
}

/** Our turn: the best of every move that is legal and fills no eye of ours, and the pass. */
function ourValue(search, cells, history, passes, depth) {
  if (passes >= 2) {
    return finalValue(search, cells);
  }
  if (depth <= 0) {
    return finalValue(search, cells);
  }
  const key = "B" + passes + boardKey(cells);
  const known = search.memo.get(key);
  if (known !== undefined) {
    return known;
  }
  countNode(search);
  let best = theirValue(search, cells, history, passes + 1, depth - 1);
  for (let point = 0; point < cells.length; point += 1) {
    if (cells[point] !== EMPTY || isOnePointEye(cells, search.geometry, point, BLACK)) {
      continue;
    }
    const after = cells.slice();
    if (putStone(after, search.geometry, point, BLACK) < 0) {
      continue;
    }
    if (historyHas(history, boardKey(after))) {
      continue;
    }
    const value = theirValue(search, after, historyWith(history, { cells }), 0, depth - 1);
    if (value > best) {
      best = value;
    }
  }
  search.memo.set(key, best);
  return best;
}

/**
 * The AI's turn: the average over its replies. A refused reply skips its turn and counts no pass. With a seed
 * (a playtime value) the replies are the game's rolls from that seed; only a tie is random.
 */
function theirValue(search, cells, history, passes, depth, seed = null) {
  if (passes >= 2) {
    return finalValue(search, cells);
  }
  if (depth <= 0) {
    return finalValue(search, cells);
  }
  const key = "W" + passes + boardKey(cells);
  if (seed === null) {
    const known = search.memo.get(key);
    if (known !== undefined) {
      return known;
    }
  }
  countNode(search);
  const reading = readForReply({ size: search.geometry.size, cells }, history, passes);
  const tally = new Map();
  for (let roll = 0; roll < search.rolls; roll += 1) {
    let draw = search.randomDraw;
    if (seed !== null) {
      draw = playtimeRolls(seed);
    }
    const reply = chooseReply(reading, search.code, draw, search.randomDraw);
    let timesSeen = tally.get(reply);
    if (!timesSeen) {
      timesSeen = 0;
    }
    tally.set(reply, timesSeen + 1);
  }
  let total = 0;
  for (const [reply, timesSeen] of tally) {
    let value;
    if (reply < 0) {
      value = ourValue(search, cells, history, passes + 1, depth - 1);
    } else {
      const after = cells.slice();
      const captured = putStone(after, search.geometry, reply, WHITE);
      if (captured < 0 || historyHas(history, boardKey(after))) {
        value = ourValue(search, cells, history, passes, depth - 1);
      } else {
        value = ourValue(search, after, historyWith(history, { cells }), 0, depth - 1);
      }
    }
    total += value * timesSeen;
  }
  const average = total / search.rolls;
  if (seed === null) {
    search.memo.set(key, average);
  }
  return average;
}

/**
 * The best move to the end of the game, or null when the search is too big.
 *
 * root: { cells, geometry, komi, code, history, passes, legal, randomDraw }, with `passes` the
 * passes in a row before our move and `legal` the getValidMoves grid; optional `clock` and
 * `deadline` stop the search in time, and optional `seeds` (the AI's seed for each wait in
 * ticks, plan/go/known.js) make the first reply the game's roll. Answers
 * { point, win, values, wait }: the point (-1 for a pass), the chance the point wins, every root
 * choice as { point, value, wait }, and the wait of the best one (0 with no seeds).
 */
export function solveEndgame(root, nodeLimit = ENDGAME_NODES, rolls = ENDGAME_ROLLS) {
  const search = {
    geometry: root.geometry,
    komi: root.komi,
    code: root.code,
    randomDraw: root.randomDraw,
    rolls,
    nodeLimit,
    clock: root.clock,
    deadline: root.deadline,
    nodes: 0,
    memo: new Map(),
  };
  const depth = 2 * emptyCount(root.cells) + 6;
  const values = [];
  let seeds = [null];
  if (root.seeds) {
    seeds = root.seeds;
  }
  try {
    for (let wait = 0; wait < seeds.length; wait += 1) {
      rootChoices(search, root, seeds[wait], wait, depth, values);
    }
  } catch (error) {
    return null;
  }
  // The pass at the first tick is first, so a move or a wait takes the lead only by a better value.
  let best = values[0];
  for (const choice of values) {
    if (choice.value > best.value) {
      best = choice;
    }
  }
  const win = Math.min(1, Math.max(0, Math.round(best.value * 1000) / 1000));
  return { point: best.point, win, values, nodes: search.nodes, wait: best.wait };
}

/** Every root choice (the pass first) with the AI seeded by seed, added to values. */
function rootChoices(search, root, seed, wait, depth, values) {
  const cells = root.cells;
  const size = root.geometry.size;
  values.push({ point: -1, value: theirValue(search, cells, root.history, root.passes + 1, depth, seed), wait });
  for (let point = 0; point < cells.length; point += 1) {
    if (root.legal) {
      const column = root.legal[Math.floor(point / size)];
      if (!column || !column[point % size]) {
        continue;
      }
    }
    if (cells[point] !== EMPTY || isOnePointEye(cells, root.geometry, point, BLACK)) {
      continue;
    }
    const after = cells.slice();
    if (putStone(after, root.geometry, point, BLACK) < 0) {
      continue;
    }
    if (historyHas(root.history, boardKey(after))) {
      continue;
    }
    const value = theirValue(search, after, historyWith(root.history, { cells }), 0, depth, seed);
    values.push({ point, value, wait });
  }
}

/** The plan for a solved endgame, in mctsPlay's shape: stand and best are win chances. */
export function endgamePlan(board, boardGeometry, komi, base, solved, extra) {
  let stand = 0;
  for (const choice of solved.values) {
    if (choice.point < 0) {
      stand = choice.value;
    }
  }
  const plan = {
    stand,
    best: solved.win,
    base,
    winning: base.margin > 0,
    searched: solved.values.length,
    playouts: 0,
    visits: 0,
    stoppedEarly: false,
    endgame: true,
    ...extra,
  };
  if (solved.point < 0) {
    return { move: null, reason: "the endgame search values a pass above every move", ...plan };
  }
  const cells = board.cells.slice();
  putStone(cells, boardGeometry, solved.point, BLACK);
  areaScore(cells, boardGeometry);
  const move = {
    x: Math.floor(solved.point / boardGeometry.size),
    y: solved.point % boardGeometry.size,
    value: solved.win,
    visits: 0,
    margin: boardGeometry.black - boardGeometry.white - komi,
  };
  return { move, reason: "", ...plan };
}
