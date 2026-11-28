// plan/go/search.js: our move by expectimax against the opponent's own AI.
// planPlay deepens 2 -> 4 plies, rolling plan/go/ai's port at their plies, on 7x7 and up
// (5x5 plays plan/go/mcts.js). No model, or one that throws: the best move one ply deep
// (no alpha-beta fallback, no cheat search).
// Gotchas: a generator: it yields every sliceMs so the lobe can sleep(0); only a finished
// pass counts. Rolls are seeded by the board, so one position always searches alike. 0 GB.

import { EMPTY, BLACK, WHITE, scratchFor, afterPlay, boardKey, historyOf, historyWith, historyHas, ownGroundSize } from "/plan/go/board.js";
import { geometryFor, isOnePointEye, hashCells } from "/plan/go/life-base.js";
import { assessBoard, judgeBoard, weightsFor, CONTESTED_SHARE } from "/plan/go/assess.js";
import { tacticalMoves } from "/plan/go/life-fate.js";
import { numberOrIfFalsy as nonZeroNumberOr } from "/core/helpers.js";

/**
 * The move to play, or null to pass.
 *
 * `legal` is the getValidMoves grid (the game's answer, ko included). Each legal point is
 * played on a copy and handed to a search that asks "and then what".
 *
 * The search looks 2 to 4 plies ahead, past the opponent's reply (goAI.ts plays capture, then defence,
 * then a cut to one liberty, every turn).
 *
 * Two searches answer. With `opts.model` (opponentModel from plan/go/ai-moves.js) the
 * opponent's plies are the game's own AI, rolled many times and averaged: see planPlay.
 * Without one, or when the model throws, shallowPlay takes the best move one ply deep.
 *
 * The width cap keeps it affordable: each node ranks its moves with the fast judgement and
 * searches only the best few. Searching every move at every ply is thousands of times the
 * work, and the winning move is rarely outside the shallow top few.
 *
 * Passing is judged like a move (unchanged board, same depth), so the comparison is fair.
 * If nothing beats it, pass; two passes end and score the game. And when the opponent just
 * passed and we're ahead, passing ENDS it and banks the win. Playing on can only give it back.
 *
 * It runs a slice at a time, so a lobe can hand the browser its thread back: it yields every
 * `sliceMs` of work; the caller awaits a zero sleep and calls next() again. The finished
 * value is the move plan, plus `plies` and `samples` when the model searched, and
 * `fallback` when it threw and shallowPlay answered instead.
 *
 * opts for the model search:
 *   model       opponentModel(name) from plan/go/ai-moves.js; absent means shallowPlay
 *   history     historyOf(getMoveHistory()), the repeat rule for both sides
 *   plies       deepest pass, 2 to 4: our move, their reply, ours, theirs
 *   samples     AI rolls per board on the first passes
 *   maxSamples  rolls on the last pass; every pass after the deepest doubles them
 *   budgetMs    the per-move deadline; 0 means none, so tests repeat
 *   sliceMs     work between yields, 40 by default
 *   clock       milliseconds; performance.now where it exists
 *   seed        seed for the rolls; the board by default, so one position always searches alike
 *
 * Iterative deepening: two plies first, then the deepest, then the deepest again with twice
 * the rolls, until the deadline. Only a finished pass counts, so every root move is always
 * valued at the same depth (a searched value and an unsearched one never meet). The first
 * pass finishes whatever the clock says; there has to be an answer.
 */
export function* planPlay(board, legal, opts = {}) {
  let model = null;
  if (opts.model) {
    model = opts.model;
  }
  if (!model) {
    return shallowPlay(board, legal, opts);
  }
  try {
    return yield* expectedPlay(board, legal, opts, model);
  } catch (error) {
    const plan = shallowPlay(board, legal, opts);
    let problem = error;
    if (error && error.message) {
      problem = error.message;
    }
    plan.fallback = String(problem);
    return plan;
  }
}

/**
 * Every legal root move, played and judged one ply deep, best first.
 *
 * `skipOwn` is for the turn after they passed. Behind, the search plays on inside our own
 * ground rather than take a counted loss. That's a fair gamble: every turn we hand the AI is
 * another roll of its dice, and some rolls drop a router we can take. But filling the last
 * one-point eyes too can walk a lost game from about 15 points to a
 * wiped board, and a loss still pays half its score. So a one-point area of ours, an eye,
 * is never filled then: the gamble keeps its rolls and the group keeps its life.
 */
function rootMoves(board, legal, setup, base, skipOwn = false) {
  const { komi, weights, contested, work } = setup;
  const size = board.size;
  const moves = [];
  for (let pointX = 0; pointX < size; pointX += 1) {
    let column = legal;
    if (legal) {
      column = legal[pointX];
    }
    if (!column) {
      continue;
    }
    for (let pointY = 0; pointY < size; pointY += 1) {
      if (!column[pointY]) {
        continue;
      }
      if (skipOwn && ownGroundSize(board, pointX, pointY, BLACK) === 1) {
        continue;
      }
      const next = afterPlay(board, pointX, pointY, BLACK);
      if (!next) {
        continue;
      }
      const after = assessBoard(next, komi, work, contested);
      const raw = judgeBoard(after, weights);
      let value = raw;
      // Filling our own eye is penalised unless it captures; a capture is already in the score.
      const capturedNothing = after.whiteStones === base.whiteStones;
      if (capturedNothing && isOnePointEye(board.cells, geometryFor(size), pointX * size + pointY, BLACK)) {
        value -= weights.eye;
      }
      moves.push({
        x: pointX,
        y: pointY,
        value,
        shallow: value,
        raw,
        board: next,
        margin: after.margin,
        estimate: after.estimate,
      });
    }
  }
  moves.sort((first, second) => second.value - first.value);
  return moves;
}

/**
 * The root moves the search pays for: the static top `width` (4 at least), plus every legal
 * tactical move from plan/go/life-fate.js the cap cut off.
 *
 * A ladder's first move, the vital point of a group or the escape from a net rarely scores
 * well one ply deep: the win shows up plies later. The width cap would drop exactly those,
 * so they ride along. Root only: one tacticalMoves call per move is a few ladder reads, and
 * running it at every inner node of ours costs more than the search itself.
 *
 * `moves` holds only getValidMoves points, so ko is already handled for anything found in it.
 */
function rootPool(board, moves, width) {
  const pool = moves.slice(0, Math.max(width, 4));
  if (pool.length === moves.length) {
    return pool;
  }
  let tactics = [];
  try {
    tactics = tacticalMoves(board, BLACK);
  } catch {
    // A reader that throws leaves the plain pool: never lose the move over an extra candidate.
    return pool;
  }
  const size = board.size;
  const byPoint = new Map();
  for (let index = pool.length; index < moves.length; index += 1) {
    const move = moves[index];
    byPoint.set(move.x * size + move.y, move);
  }
  for (const tactic of tactics) {
    const found = byPoint.get(tactic.x * size + tactic.y);
    if (!found) {
      continue;
    }
    byPoint.delete(tactic.x * size + tactic.y);
    found.tactic = tactic.kind;
    pool.push(found);
  }
  return pool;
}

/** Play the top move or pass, from the searched values. Both searches end here. */
function verdict(opts, base, top, stand, extra) {
  const winning = base.margin > 0 || top.margin > 0;
  const plan = {
    stand,
    best: top.value,
    base,
    winning,
    ...extra,
  };
  if (opts.opponentPassed && (base.margin >= 0 || top.margin >= 0) && base.margin >= top.margin - 0.01) {
    return { move: null, reason: "the opponent passed and the score is ours", ...plan };
  }
  if (opts.opponentPassed && base.margin >= 0 && top.value <= stand) {
    return { move: null, reason: "the opponent passed and no move improves on the score", ...plan };
  }
  if (top.value <= stand && base.margin >= 0 && !opts.neverPass) {
    return { move: null, reason: "every move on the board loses ground", ...plan };
  }
  return { move: top, reason: "", ...plan };
}

/** No model, or one that threw: the best move one ply deep, judged like the root of a search. */
function shallowPlay(board, legal, opts = {}) {
  const komi = nonZeroNumberOr(opts.komi, 0);
  let weights = opts.weights;
  if (!weights) {
    weights = weightsFor(board.size);
  }
  let contested = CONTESTED_SHARE;
  if (Number.isFinite(opts.contested)) {
    contested = opts.contested;
  }
  let work = opts.work;
  if (!work) {
    work = scratchFor(board.size);
  }
  const base = assessBoard(board, komi, work, contested);
  const setup = {
    komi,
    weights,
    contested,
    work,
  };
  const moves = rootMoves(board, legal, setup, base, opts.opponentPassed);
  const stand = judgeBoard(base, weights);
  if (!moves.length) {
    return {
      move: null,
      reason: "no legal move is left",
      stand,
      best: stand,
      base,
      searched: 0,
    };
  }
  return verdict(opts, base, moves[0], stand, {});
}

/** Wall-clock milliseconds: performance.now, so a faked Date.now never stalls a deadline. */
export function wallClock() {
  if (typeof performance !== "undefined" && performance && typeof performance.now === "function") {
    return performance.now();
  }
  return Date.now();
}

/** mulberry32: small, seeded, and fast enough to roll the AI a few thousand times a move. */
export function seededRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = state;
    mixed = Math.imul(mixed ^ (mixed >>> 15), mixed | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Expectimax against the opponent model. Our plies take the best of the top `width` moves;
 * theirs average over the replies the AI actually rolls, weighted by how often it rolls them.
 *
 * Against a worst-case reply this stops paying for threats the AI never makes (it takes the first
 * capture it finds, not the best one) and starts pricing the ones it always makes.
 */
function* expectedPlay(board, legal, opts, model) {
  const komi = nonZeroNumberOr(opts.komi, 0);
  let weights = opts.weights;
  if (!weights) {
    weights = weightsFor(board.size);
  }
  const width = Math.max(1, nonZeroNumberOr(opts.width, 8));
  let contested = CONTESTED_SHARE;
  if (Number.isFinite(opts.contested)) {
    contested = opts.contested;
  }
  let work = opts.work;
  if (!work) {
    work = scratchFor(board.size);
  }
  let clock = wallClock;
  if (typeof opts.clock === "function") {
    clock = opts.clock;
  }
  const budget = Math.max(0, nonZeroNumberOr(opts.budgetMs, 0));
  let deadline = Infinity;
  if (budget > 0) {
    deadline = clock() + budget;
  }
  const slice = Math.max(1, nonZeroNumberOr(opts.sliceMs, 40));
  const pace = {
    clock,
    deadline,
    slice,
    last: clock(),
    firm: true,
    stop: false,
  };
  const plies = Math.min(4, Math.max(2, Math.floor(nonZeroNumberOr(opts.plies, 4))));
  const samples = Math.max(1, Math.floor(nonZeroNumberOr(opts.samples, 12)));
  const maxSamples = Math.max(samples, Math.floor(nonZeroNumberOr(opts.maxSamples, samples * 4)));
  let history = opts.history;
  if (!history) {
    history = historyOf([]);
  }
  const env = {
    komi,
    weights,
    contested,
    width,
    work,
    model,
    pace,
    samples,
    randomDraw: null,
    memo: {
      replies: new Map(),
      readings: new Map(),
      leaves: new Map(),
    },
  };

  const base = assessBoard(board, komi, work, contested);
  const moves = rootMoves(board, legal, env, base, opts.opponentPassed);
  if (!moves.length) {
    const stand = judgeBoard(base, weights);
    return {
      move: null,
      reason: "no legal move is left",
      stand,
      best: stand,
      base,
      searched: 0,
    };
  }
  const pool = rootPool(board, moves, width);
  const rootHistory = historyWith(history, board);
  let seed;
  if (Number.isFinite(opts.seed)) {
    seed = opts.seed;
  }
  else {
    seed = hashCells(board.cells);
  }

  const passes = [[2, samples]];
  if (plies > 2) {
    passes.push([plies, samples]);
  }
  for (let count = samples * 2; count <= maxSamples; count *= 2) {
    passes.push([plies, count]);
  }

  let done = null;
  for (const [depth, count] of passes) {
    if (done && pace.clock() >= pace.deadline) {
      break;
    }
    pace.firm = !done;
    pace.stop = false;
    env.samples = count;
    env.randomDraw = seededRandom(seed + depth * 7919 + count);
    // Our pass leaves the board alone and hands them a pass count of one.
    let stand;
    if (opts.opponentPassed) {
      stand = endValue(board, env);
    }
    else {
      stand = yield* replyValue(board, history, depth - 1, 1, env);
    }
    const values = [];
    for (const candidate of pool) {
      if (pace.stop) {
        break;
      }
      const searched = yield* replyValue(candidate.board, rootHistory, depth - 1, 0, env);
      values.push(candidate.shallow - candidate.raw + searched);
    }
    if (pace.stop) {
      break;
    }
    done = {
      depth,
      count,
      stand,
      values,
    };
  }

  for (let index = 0; index < pool.length; index += 1) {
    pool[index].value = done.values[index];
  }
  pool.sort((first, second) => second.value - first.value);
  const extra = {
    plies: done.depth,
    samples: done.count,
    searched: pool.length,
    model: model.name,
  };
  return verdict(opts, base, pool[0], done.stand, extra);
}

/** Yield when the slice is used up; flag a stop once the deadline passes (never on the first pass). */
function* keepPace(pace) {
  if (pace.clock() - pace.last >= pace.slice) {
    yield;
    pace.last = pace.clock();
  }
  if (!pace.firm && pace.clock() >= pace.deadline) {
    pace.stop = true;
  }
}

/** Our judgement of a board, kept per board: the same leaf turns up down many lines. */
function leafValue(board, env, key) {
  let boardId = key;
  if (!boardId) {
    boardId = boardKey(board.cells);
  }
  const held = env.memo.leaves.get(boardId);
  if (held !== undefined) {
    return held;
  }
  const assessment = assessBoard(board, env.komi, env.work, env.contested);
  const value = judgeBoard(assessment, env.weights);
  env.memo.leaves.set(boardId, value);
  return value;
}

/**
 * A finished game: two passes in a row. The margin is the exact result there, and a win
 * or a loss outweighs any estimate, so a whole board's worth of points goes with it.
 */
function endValue(board, env) {
  const assessment = assessBoard(board, env.komi, env.work, env.contested);
  const swing = board.size * board.size;
  if (assessment.margin >= 0) {
    return assessment.margin + swing;
  }
  return assessment.margin + -swing;
}

/**
 * The AI's replies on one board, folded by frequency.
 *
 * Kept per board and pass count for the whole move, across passes. A board reached down two
 * different lines has two different paths behind it, which only matters to the repeat rule
 * in a capture race; one reading serves both.
 */
function repliesFor(board, key, history, passCount, env) {
  const tag = `${key}|${passCount}`;
  const tally = `${tag}|${env.samples}`;
  const held = env.memo.replies.get(tally);
  if (held) {
    return held;
  }
  let reading = env.memo.readings.get(tag);
  if (!reading) {
    reading = env.model.read(board, history, passCount);
    env.memo.readings.set(tag, reading);
  }
  const list = env.model.replies(board, { reading, samples: env.samples, randomDraw: env.randomDraw });
  env.memo.replies.set(tally, list);
  return list;
}

/** White to move: the average over the AI's replies. */
function* replyValue(board, history, pliesLeft, passCount, env) {
  yield* keepPace(env.pace);
  if (env.pace.stop) {
    return 0;
  }
  const key = boardKey(board.cells);
  const replies = repliesFor(board, key, history, passCount, env);
  const size = board.size;
  let total = 0;
  for (const reply of replies) {
    let value;
    if (reply.index < 0 && passCount >= 1) {
      value = endValue(board, env);
    } else {
      let child = board;
      let childHistory = history;
      if (reply.index >= 0) {
        // An illegal pick (the AI's fallback list is never filtered) skips its turn.
        const replyX = Math.floor(reply.index / size);
        const next = afterPlay(board, replyX, reply.index % size, WHITE);
        if (next) {
          child = next;
          childHistory = historyWith(history, board);
        }
      }
      if (pliesLeft <= 1) {
        value = leafValue(child, env);
      }
      else {
        value = yield* ourValue(child, childHistory, pliesLeft - 1, env);
      }
    }
    if (env.pace.stop) {
      return 0;
    }
    total += reply.weight * value;
  }
  return total;
}

/** Black to move: the best of our top moves. A capture that recreates an earlier board is illegal. */
function* ourValue(board, history, pliesLeft, env) {
  const size = board.size;
  const cells = board.cells;
  let theirs = 0;
  for (let i = 0; i < cells.length; i += 1) {
    if (cells[i] === WHITE) {
      theirs += 1;
    }
  }

  const options = [];
  for (let i = 0; i < cells.length; i += 1) {
    if (cells[i] !== EMPTY) {
      continue;
    }
    const next = afterPlay(board, Math.floor(i / size), i % size, BLACK);
    if (!next) {
      continue;
    }
    const key = boardKey(next.cells);
    let left = 0;
    for (let j = 0; j < next.cells.length; j += 1) {
      if (next.cells[j] === WHITE) {
        left += 1;
      }
    }
    // Only a capture can bring back an old board: that is the one case the repeat rule bites.
    if (left < theirs && historyHas(history, key)) {
      continue;
    }
    options.push({ board: next, value: leafValue(next, env, key) });
  }
  if (!options.length) {
    return leafValue(board, env);
  }
  options.sort((first, second) => second.value - first.value);
  if (pliesLeft <= 1) {
    return options[0].value;
  }

  const nextHistory = historyWith(history, board);
  let best = -Infinity;
  const topOptions = options.slice(0, env.width);
  for (const option of topOptions) {
    const value = yield* replyValue(option.board, nextHistory, pliesLeft - 1, 0, env);
    if (env.pace.stop) {
      return 0;
    }
    if (value > best) {
      best = value;
    }
  }
  return best;
}
