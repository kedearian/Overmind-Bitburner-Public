// plan/go/mcts-tree.js: the playout engine under plan/go/mcts.js: scratch,
// stones, the reward, the cheap black policy, one playout, our actions.
// A playout: white = the AI port for MODEL_PLIES moves then the cheap policy; black takes a
// capture, else saves an atari, else a random point that is no eye of ours and no self-atari.
// Ends at two passes or 3 moves a point; scored as getScore does (routers + one-color empty
// regions, komi to white, no dead-stone removal, black wins a tie).
// Reward = the win: 0.99 plus a hundredth of our share of the live points for a win, that hundredth
// alone for a loss, so a win always outweighs any score. The same at every win streak. We never fill
// a one-point eye of ours. Pure, 0 GB.

import { EMPTY, BLACK, WHITE, DEAD, boardKey, historyHas } from "/plan/go/board.js";
import { readForReply } from "/plan/go/ai.js";
import { chooseReply } from "/plan/go/ai-moves.js";
import { libertiesUpTo, putStone, isOnePointEye, areaScore } from "/plan/go/life-base.js";

/**
 * White moves per playout the AI port plays before the cheap policy. Per playout on 5x5 vs
 * the Illuminati (us): cheap only 35/13, port for 4 88/32, port throughout 170/35 (opening/
 * midgame). A reading rebuilds every chain and eye region, so four replies cover the shape-
 * deciding moves at half the cost; past them both sides capture, save and fill.
 */
export const MODEL_PLIES = 4;

/** UCT exploration constant, for rewards in [0, 1]. */
export const UCT_EXPLORATION = 0.5;

/** Playouts per move when neither a count nor a deadline is given. */
export const DEFAULT_PLAYOUTS = 2000;

/** Scratch for one search: stamps instead of clears, so a flood costs its own size only. */
export function newPlayoutScratch(geometry) {
  const pointCount = geometry.pointCount;
  return {
    seen: new Int32Array(pointCount),
    seenStamp: 0,
    scratchCells: new Uint8Array(pointCount),
    pool: new Int16Array(pointCount),
    caps: new Int16Array(pointCount),
    saves: new Int16Array(pointCount),
    laid: 0,
  };
}

/** The reward for a finished board, in [0, 1]: a win above everything, then the score. */
export function rewardOf(env, cells) {
  areaScore(cells, env.boardGeometry);
  const blackScore = env.boardGeometry.black;
  const won = blackScore >= env.boardGeometry.white + env.komi;
  if (won) {
    return 0.99 + 0.01 * blackScore / env.live;
  }
  return 0.01 * blackScore / env.live;
}

/** Is the exact score ours right now? */
function blackAhead(env, cells) {
  areaScore(cells, env.boardGeometry);
  return env.boardGeometry.black >= env.boardGeometry.white + env.komi;
}

/**
 * The cheap policy for `color`, played straight onto `cells`. Answers the point, or -1 to
 * pass. Captures, then saves, then a random point that is legal, not our one-point eye, not
 * the ko point, and not a self-atari that captures nothing.
 */
function cheapMove(env, cells, color, ko) {
  const geometry = env.boardGeometry;
  const work = env.playoutScratch;
  const randomDraw = env.randomDraw;
  const pointCount = geometry.pointCount;
  const enemy = color ^ 3;
  let captureCount = 0;
  let saveCount = 0;
  work.seenStamp += 1;
  const stamp = work.seenStamp;
  let empties = 0;
  for (let i = 0; i < pointCount; i += 1) {
    const value = cells[i];
    if (value === EMPTY) {
      work.pool[empties] = i;
      empties += 1;
      continue;
    }
    if (value === DEAD || work.seen[i] === stamp) {
      continue;
    }
    const libs = libertiesUpTo(cells, geometry, i, pointCount);
    for (let queueIndex = 0; queueIndex < geometry.tail; queueIndex += 1) {
      work.seen[geometry.queue[queueIndex]] = stamp;
    }
    if (libs !== 1) {
      continue;
    }
    if (value === enemy) {
      work.caps[captureCount] = geometry.libertyPoints[0];
      captureCount += 1;
    } else {
      work.saves[saveCount] = geometry.libertyPoints[0];
      saveCount += 1;
    }
  }

  // A capture: any of them, at random. The point may repeat; that costs nothing.
  while (captureCount > 0) {
    const j = Math.floor(randomDraw() * captureCount);
    const point = work.caps[j];
    captureCount -= 1;
    work.caps[j] = work.caps[captureCount];
    if (point === ko) {
      continue;
    }
    if (putStone(cells, geometry, point, color) >= 0) {
      return point;
    }
  }
  // A save that leaves the chain two liberties or captures on the way.
  for (let j = 0; j < saveCount; j += 1) {
    const point = work.saves[j];
    if (point === ko) {
      continue;
    }
    work.scratchCells.set(cells);
    const captured = putStone(work.scratchCells, geometry, point, color);
    if (captured > 0 || (captured === 0 && geometry.libertiesAfter >= 2)) {
      cells.set(work.scratchCells);
      return point;
    }
  }
  // Random fill, drawn without replacement from the empty points.
  while (empties > 0) {
    const j = Math.floor(randomDraw() * empties);
    const point = work.pool[j];
    empties -= 1;
    work.pool[j] = work.pool[empties];
    if (point === ko || isOnePointEye(cells, geometry, point, color)) {
      continue;
    }
    work.scratchCells.set(cells);
    const captured = putStone(work.scratchCells, geometry, point, color);
    if (captured < 0 || (captured === 0 && geometry.libertiesAfter <= 1)) {
      continue;
    }
    cells.set(work.scratchCells);
    return point;
  }
  return -1;
}

/**
 * One game to the end from `cells` (a copy we own), `color` to move after `passes` passes in
 * a row. White's first `env.modelPlies` moves come from the AI port. Leaves the routers
 * black put down in w.laid, for the mop-up discount.
 */
export function playout(env, cells, color, passes) {
  const geometry = env.boardGeometry;
  const work = env.playoutScratch;
  const plyLimit = geometry.pointCount * 3;
  let modelLeft = env.modelPlies;
  let ko = -1;
  let laid = 0;
  for (let ply = 0; ply < plyLimit; ply += 1) {
    // The move played: a point, -1 for a pass, -2 for a refused pick.
    let move;
    if (color === WHITE && modelLeft > 0) {
      modelLeft -= 1;
      const reading = readForReply({ size: geometry.size, cells }, null, passes);
      const pick = chooseReply(reading, env.code, env.randomDraw, env.randomDraw);
      if (pick < 0) {
        move = -1;
      }
      else if (pick === ko || putStone(cells, geometry, pick, WHITE) < 0) {
        move = -2;
      }
      else {
        move = pick;
      }
    } else if (color === BLACK && passes >= 1 && blackAhead(env, cells)) {
      move = -1;
    } else {
      move = cheapMove(env, cells, color, ko);
    }
    if (move === -1) {
      passes += 1;
      if (passes >= 2) {
        break;
      }
      ko = -1;
    } else {
      // A refused pick skips white's turn without counting as a pass.
      passes = 0;
      if (move >= 0) {
        ko = geometry.ko;
        if (color === BLACK) {
          laid += 1;
        }
      } else {
        ko = -1;
      }
    }
    color ^= 3;
  }
  work.laid = laid;
  return rewardOf(env, cells);
}

// ---------------------------------------------------------------------------
// The tree
// ---------------------------------------------------------------------------

export function newOurNode(cells, hist, passes) {
  return {
    cells,
    boardHistory: hist,
    passes,
    actionPoints: null,
    kids: null,
    visitCounts: null,
    winTotals: null,
    visits: 0,
    next: 0,
  };
}

export function newTheirNode(cells, hist, passes) {
  return {
    cells,
    boardHistory: hist,
    passes,
    reading: null,
    kids: new Map(),
    visits: 0,
  };
}

export function newEndNode(env, cells) {
  return { end: true, reward: rewardOf(env, cells) };
}

/**
 * Our moves on a node: every legal point but our own one-point eyes, and a pass. Below the
 * root a capture that repeats a board in the history is refused (superko). Shuffled, so the
 * first visits don't favour the bottom-left corner.
 */
export function ourActions(env, node, legal) {
  const geometry = env.boardGeometry;
  const work = env.playoutScratch;
  const randomDraw = env.randomDraw;
  const actions = [];
  for (let i = 0; i < geometry.pointCount; i += 1) {
    if (node.cells[i] !== EMPTY) {
      continue;
    }
    if (isOnePointEye(node.cells, geometry, i, BLACK)) {
      continue;
    }
    if (legal) {
      const column = legal[Math.floor(i / geometry.size)];
      if (!column || !column[i % geometry.size]) {
        continue;
      }
    } else {
      work.scratchCells.set(node.cells);
      const captured = putStone(work.scratchCells, geometry, i, BLACK);
      if (captured < 0) {
        continue;
      }
      if (captured > 0 && historyHas(node.boardHistory, boardKey(work.scratchCells))) {
        continue;
      }
    }
    actions.push(i);
  }
  // Shuffle (Fisher-Yates, from the end).
  for (let last = actions.length - 1; last > 0; last -= 1) {
    const j = Math.floor(randomDraw() * (last + 1));
    const swap = actions[last];
    actions[last] = actions[j];
    actions[j] = swap;
  }
  if (!env.neverPass || !actions.length) {
    actions.push(-1);
  }
  node.actionPoints = Int16Array.from(actions);
  node.kids = new Array(actions.length).fill(null);
  node.visitCounts = new Int32Array(actions.length);
  node.winTotals = new Float64Array(actions.length);
}
