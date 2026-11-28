// plan/go/mcts.js: Monte Carlo tree search for 5x5. A playout scores the board exactly. Tree: UCT at our nodes (every
// legal move + pass, the root plays the most visited); their nodes roll the AI port once a
// visit, keyed by reply (-1 pass, -2 refused). Ko: getValidMoves at the root, history below.
// Early stop ends a search whose leader can't be caught. With knownSeeds the root holds each move once per send tick
// and the first reply is the game's roll from that tick's seed (plan/go/known.js).
// Gotchas: a generator like planPlay; do not cut the playout budget, a smaller one loses games. 0 GB.

import { BLACK, WHITE, DEAD, historyOf, historyWith } from "/plan/go/board.js";
import { seededRandom, wallClock } from "/plan/go/search.js";
import { geometryFor, putStone, areaScore, hashCells } from "/plan/go/life-base.js";
import { factionCode, readForReply } from "/plan/go/ai.js";
import { chooseReply } from "/plan/go/ai-moves.js";
import { ENDGAME_EMPTIES, emptyCount, solveEndgame, endgamePlan } from "/plan/go/endgame.js";
import { MODEL_PLIES, UCT_EXPLORATION, DEFAULT_PLAYOUTS, newPlayoutScratch, playout, newOurNode, newTheirNode, newEndNode, ourActions } from "/plan/go/mcts-tree.js";
import { playtimeRolls, widenRoot, knownPart } from "/plan/go/known.js";
import { numberOrZero } from "/core/helpers.js";

export { MODEL_PLIES };

/** The mean reward a later tick must add before the move waits for it. */
export const WAIT_GAIN = 0.01;

/** Where one of our actions leads: their chance node, or the end when both passed. */
function afterOurs(env, node, action) {
  const point = node.actionPoints[action];
  if (point < 0) {
    if (node.passes >= 1) {
      return newEndNode(env, node.cells);
    }
    return newTheirNode(node.cells, node.boardHistory, 1);
  }
  const cells = node.cells.slice();
  putStone(cells, env.boardGeometry, point, BLACK);
  return newTheirNode(cells, historyWith(node.boardHistory, node), 0);
}

/**
 * One roll of the AI on a chance node, and the node it leads to (made on first sight). With a seed (a playtime
 * value) the reply is the one the game rolls from that seed; only a tie is random. Exported for tests.
 */
export function rollTheirReply(env, node, seed = null) {
  if (!node.reading) {
    node.reading = readForReply({ size: env.boardGeometry.size, cells: node.cells }, node.boardHistory, node.passes);
  }
  let draw = env.randomDraw;
  if (seed !== null) {
    draw = playtimeRolls(seed);
  }
  const reply = chooseReply(node.reading, env.code, draw, env.randomDraw);
  // The child key: the reply point, -1 for a pass, -2 for a refused move.
  let childKey = reply;
  let cells = node.cells;
  if (reply >= 0) {
    env.playoutScratch.scratchCells.set(node.cells);
    if (putStone(env.playoutScratch.scratchCells, env.boardGeometry, reply, WHITE) < 0) {
      childKey = -2;
    }
    else {
      cells = env.playoutScratch.scratchCells;
    }
  }
  const known = node.kids.get(childKey);
  if (known) {
    return { child: known, fresh: false };
  }
  let child;
  if (childKey === -1) {
    if (node.passes >= 1) {
      child = newEndNode(env, node.cells);
    }
    else {
      child = newOurNode(node.cells, node.boardHistory, 1);
    }
  } else if (childKey === -2) {
    child = newOurNode(node.cells, node.boardHistory, node.passes);
  } else {
    child = newOurNode(cells.slice(), historyWith(node.boardHistory, node), 0);
  }
  node.kids.set(childKey, child);
  return { child, fresh: true };
}

function uctPick(node, explorationWeight) {
  const logVisits = Math.log(Math.max(1, node.visits));
  let bestAction = 0;
  let bestScore = -Infinity;
  for (let action = 0; action < node.actionPoints.length; action += 1) {
    const score = node.winTotals[action] / node.visitCounts[action] + explorationWeight * Math.sqrt(logVisits / node.visitCounts[action]);
    if (score > bestScore) {
      bestScore = score;
      bestAction = action;
    }
  }
  return bestAction;
}

/**
 * One iteration: select, expand one node, play out, back up.
 */
function iterate(env, root) {
  const trail = env.trail;
  const chance = env.chance;
  trail.length = 0;
  chance.length = 0;
  let node = root;
  let reward = 0;
  for (;;) {
    if (!node.actionPoints) {
      ourActions(env, node, null);
    }
    let action;
    let fresh = false;
    if (node.next < node.actionPoints.length) {
      action = node.next;
      node.next += 1;
      if (node.seeds && action >= node.blockSize) {
        // The same move at a later tick: the same board for the AI.
        node.kids[action] = node.kids[action % node.blockSize];
      } else {
        node.kids[action] = afterOurs(env, node, action);
      }
      fresh = true;
    } else {
      action = uctPick(node, env.uctExploration);
    }
    trail.push(node, action);
    const theirs = node.kids[action];
    if (theirs.end) {
      reward = theirs.reward;
      break;
    }
    let seed = null;
    if (node.seeds) {
      seed = node.seeds[Math.floor(action / node.blockSize)];
    }
    if (fresh && seed === null) {
      reward = playout(env, theirs.cells.slice(), WHITE, theirs.passes);
      chance.push(theirs);
      break;
    }
    chance.push(theirs);
    const next = rollTheirReply(env, theirs, seed);
    if (next.child.end) {
      reward = next.child.reward;
      break;
    }
    if (next.fresh) {
      reward = playout(env, next.child.cells.slice(), BLACK, next.child.passes);
      break;
    }
    node = next.child;
  }
  // The trail holds pairs: a node, then the action taken there.
  for (let j = 0; j < trail.length; j += 2) {
    const visitedNode = trail[j];
    const action = trail[j + 1];
    visitedNode.visits += 1;
    visitedNode.visitCounts[action] += 1;
    visitedNode.winTotals[action] += reward;
  }
  for (const chanceNode of chance) {
    chanceNode.visits += 1;
  }
}

/** The most visited root action from first up to (not with) last; a tie goes to the better mean. */
function mostVisited(root, first, last) {
  let topAction = first;
  for (let action = first + 1; action < last; action += 1) {
    const more = root.visitCounts[action] > root.visitCounts[topAction];
    const tie = root.visitCounts[action] === root.visitCounts[topAction] && root.winTotals[action] / root.visitCounts[action] > root.winTotals[topAction] / root.visitCounts[topAction];
    if (more || tie) {
      topAction = action;
    }
  }
  return topAction;
}

/** A number from an option, or the fallback when it is missing or not a number. */
function finiteNumberOr(value, fallback) {
  if (value === null || value === undefined || value === "") {
    return fallback;
  }
  const parsed = Number(value);
  if (Number.isFinite(parsed)) {
    return parsed;
  }
  return fallback;
}

/**
 * Our move by MCTS: the same result shape as planPlay (move or null, reason, stand, best,
 * base, winning), plus `playouts` and `visits`. A generator: it yields every `sliceMs` so the
 * lobe can hand the browser a zero sleep.
 *
 * options:
 *   model         opponentModel(name) from plan/go/ai-moves.js (required: the playouts need it)
 *   komi, history, opponentPassed, neverPass   as planPlay
 *   playouts      a fixed count, so runs repeat (tests)
 *   budgetMs      a deadline; 0 means none. With both, whichever comes first. With neither,
 *                 DEFAULT_PLAYOUTS
 *   moveNumber    our moves so far this game
 *   openingPlies  our first N moves get `openingScale` times the count and the deadline
 *   openingScale
 *   modelPlies    white moves per playout from the AI port (MODEL_PLIES)
 *   seed          added to the board hash; the default 0 makes a position always search alike
 *   sliceMs, clock   the endgame search (plan/go/endgame.js) gets one slice; past it the tree
 *                 search answers
 *   knownSeeds    the AI's seed (a playtime value) for each wait in ticks (plan/go/known.js): the first
 *                 reply is the one the game rolls, and the root picks a move and a wait. A later
 *                 wait wins only by more than WAIT_GAIN. The plan then has `waitTicks` and
 *                 `knownReplies` (the replies the AI can give, more than one on a tie)
 *   earlyStop     default true: stop once the most visited root move leads the runner-up by
 *                 more playouts than are left (the count's rest, or the deadline's rest at
 *                 the pace so far). Checked every 16 playouts. With a fixed count the move is
 *                 the one the full count picks. `false` plays every playout
 *
 * `stand` and `best` are mean rewards times the live points: about the live points times
 * the win chance.
 *
 * The plan also says `stoppedEarly`.
 */
export function* mctsPlay(board, legal, options = {}) {
  const model = options.model;
  let code = 0;
  if (model) {
    code = factionCode(model.name);
  }
  if (!code) {
    throw new Error("mctsPlay needs an opponent model");
  }
  const komi = numberOrZero(options.komi);
  const boardGeometry = geometryFor(board.size);
  const scratch = newPlayoutScratch(boardGeometry);
  areaScore(board.cells, boardGeometry);
  // The exact score, equal to assessBoard's margin.
  const base = { margin: boardGeometry.black - boardGeometry.white - komi };

  let liveCount = 0;
  for (let i = 0; i < boardGeometry.pointCount; i += 1) {
    if (board.cells[i] !== DEAD) {
      liveCount += 1;
    }
  }
  // A 32-bit hash of the board and the seed: Math.imul multiplies in 32 bits, >>> 0 keeps it unsigned.
  const seed = (hashCells(board.cells) + Math.imul(numberOrZero(options.seed), 0x9e3779b1)) >>> 0;

  let knownSeeds = null;
  if (Array.isArray(options.knownSeeds) && options.knownSeeds.length > 0) {
    knownSeeds = options.knownSeeds;
  }

  const env = {
    boardGeometry: boardGeometry,
    playoutScratch: scratch,
    randomDraw: seededRandom(seed),
    code,
    komi,
    live: Math.max(1, liveCount),
    modelPlies: Math.max(0, Math.floor(finiteNumberOr(options.modelPlies, MODEL_PLIES))),
    uctExploration: UCT_EXPLORATION,
    neverPass: options.neverPass === true,
    trail: [],
    chance: [],
  };
  const extra = { mcts: true, model: model.name };

  // Their pass and our lead: passing ends the game and banks the win. Playing on only hands
  // the AI more rolls at a won board.
  if (options.opponentPassed && base.margin >= 0) {
    const reason = "the opponent passed and the score is ours";
    return {
      move: null,
      reason,
      stand: 0,
      best: 0,
      base,
      winning: true,
      searched: 0,
      playouts: 0,
      stoppedEarly: false,
      ...extra,
    };
  }

  const rootCells = board.cells.slice();
  let rootHistory = options.history;
  if (!rootHistory) {
    rootHistory = historyOf([]);
  }
  let rootPasses = 0;
  if (options.opponentPassed) {
    rootPasses = 1;
  }
  const root = newOurNode(rootCells, rootHistory, rootPasses);
  ourActions(env, root, legal);
  if (root.actionPoints.length === 1 && root.actionPoints[0] < 0) {
    const reason = "no legal move is left";
    return {
      move: null,
      reason,
      stand: 0,
      best: 0,
      base,
      winning: base.margin > 0,
      searched: 0,
      playouts: 0,
      stoppedEarly: false,
      ...extra,
    };
  }
  let clock = wallClock;
  if (typeof options.clock === "function") {
    clock = options.clock;
  }
  let sliceValue = Number(options.sliceMs);
  if (!sliceValue) {
    sliceValue = 40;
  }
  const sliceMs = Math.max(1, sliceValue);
  let endgameEmpties = ENDGAME_EMPTIES;
  if (typeof options.endgameEmpties === "number") {
    endgameEmpties = options.endgameEmpties;
  }
  if (emptyCount(board.cells) <= endgameEmpties) {
    const solved = solveEndgame({
      cells: rootCells,
      geometry: boardGeometry,
      komi,
      code,
      history: rootHistory,
      passes: rootPasses,
      legal,
      randomDraw: env.randomDraw,
      seeds: knownSeeds,
      clock,
      deadline: clock() + sliceMs,
    });
    if (solved) {
      const plan = endgamePlan(board, boardGeometry, komi, base, solved, extra);
      if (knownSeeds) {
        root.seeds = knownSeeds;
        Object.assign(plan, knownPart(env, root, solved.point, solved.wait));
      }
      return plan;
    }
  }
  if (knownSeeds) {
    widenRoot(root, knownSeeds);
  }
  // The pass at the first tick.
  let passAction = -1;
  for (let action = root.actionPoints.length - 1; action >= 0; action -= 1) {
    if (root.actionPoints[action] < 0) {
      passAction = action;
    }
  }

  const opening = Number(options.moveNumber) < Math.max(0, numberOrZero(options.openingPlies));
  let scale = 1;
  if (opening && Number(options.openingScale) > 0) {
    scale = Number(options.openingScale);
  }
  const fixedCount = Math.max(0, Math.floor(numberOrZero(options.playouts)));
  const budget = Math.max(0, numberOrZero(options.budgetMs));
  let target;
  if (fixedCount > 0) {
    target = Math.round(fixedCount * scale);
  } else if (budget > 0) {
    target = Infinity;
  } else {
    target = Math.round(DEFAULT_PLAYOUTS * scale);
  }
  const start = clock();
  let deadline = Infinity;
  if (budget > 0) {
    deadline = start + budget * scale;
  }
  // Every root move gets one look before the deadline can stop the search.
  const minimum = Math.min(target, root.actionPoints.length);
  const earlyStop = options.earlyStop !== false;
  let stoppedEarly = false;
  let lastYield = start;
  let done = 0;
  while (done < target) {
    if (done >= minimum && deadline !== Infinity && clock() >= deadline) {
      break;
    }
    iterate(env, root);
    done += 1;
    // Check the clock every 16 playouts.
    if (done % 16 !== 0) {
      continue;
    }
    const now = clock();
    if (earlyStop && done >= minimum && done < target) {
      // The leader and the runner-up by visits. A lead bigger than the playouts left can't
      // be caught, so the rest would only polish the numbers.
      let mostVisits = -1;
      let secondVisits = -1;
      for (let action = 0; action < root.visitCounts.length; action += 1) {
        const visits = root.visitCounts[action];
        if (visits > mostVisits) {
          secondVisits = mostVisits;
          mostVisits = visits;
        } else if (visits > secondVisits) {
          secondVisits = visits;
        }
      }
      let left = target - done;
      if (deadline !== Infinity) {
        const spent = now - start;
        if (spent > 0) {
          left = Math.min(left, (done * (deadline - now)) / spent);
        }
      }
      if (mostVisits - secondVisits > left) {
        stoppedEarly = true;
        break;
      }
    }
    if (now - lastYield >= sliceMs) {
      yield;
      lastYield = clock();
    }
  }

  function meanReward(action) {
    if (root.visitCounts[action]) {
      return root.winTotals[action] / root.visitCounts[action];
    }
    return 0;
  }
  let topAction = mostVisited(root, 0, root.actionPoints.length);
  if (knownSeeds && topAction >= root.blockSize) {
    // Waiting pays only when the first tick's best move is clearly worse.
    const firstTickTop = mostVisited(root, 0, root.blockSize);
    if (meanReward(firstTickTop) >= meanReward(topAction) - WAIT_GAIN) {
      topAction = firstTickTop;
    }
  }
  const point = root.actionPoints[topAction];
  const best = meanReward(topAction) * env.live;
  let stand = best;
  if (passAction >= 0) {
    stand = meanReward(passAction) * env.live;
  }
  const plan = {
    stand,
    best,
    base,
    winning: base.margin > 0,
    searched: root.actionPoints.length,
    playouts: done,
    visits: root.visitCounts[topAction],
    stoppedEarly,
    ...extra,
  };
  if (knownSeeds) {
    Object.assign(plan, knownPart(env, root, point, Math.floor(topAction / root.blockSize)));
  }
  if (point < 0) {
    return { move: null, reason: "the search values a pass above every move", ...plan };
  }
  const pointX = Math.floor(point / boardGeometry.size);
  const pointY = point % boardGeometry.size;
  env.playoutScratch.scratchCells.set(board.cells);
  putStone(env.playoutScratch.scratchCells, boardGeometry, point, BLACK);
  areaScore(env.playoutScratch.scratchCells, boardGeometry);
  const move = {
    x: pointX,
    y: pointY,
    value: best,
    visits: root.visitCounts[topAction],
    margin: boardGeometry.black - boardGeometry.white - komi,
  };
  return { move, reason: "", ...plan };
}
