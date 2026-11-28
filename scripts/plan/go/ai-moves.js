// plan/go/ai-moves.js: the opponent, part 2: goAI.ts's move lists and faction picks:
// surround, growth, eyes, corner, 3x3 patterns, jumps; chooseReply,
// opponentReply and opponentModel for the searches. Built on plan/go/ai.js.
// Kept on purpose (as the source does): horizontal pattern mirrors never match (join()),
// and getMove's last validity filter is always truthy, so the fallback is never filtered.

import { EMPTY, WHITE, BLACK, DEAD, afterPlay } from "/plan/go/board.js";
import { NETBURNERS, SNAKES, BLACK_HAND, TETRADS, DAEDALUS, factionCode, readChains, eyesByChain, effectiveLiberties, fewestLibertiesAround, weakestChainAround,
  readForReply, replyViewFor } from "/plan/go/ai.js";

/** getSurroundMove: the first capture, else the first atari, else the first squeeze. */
function surroundOf(position, view) {
  if (view.surround !== undefined) {
    return view.surround;
  }
  const chainMap = position.chainRead;
  const color = position.color;
  let opponent = WHITE;
  if (color !== BLACK) {
    opponent = BLACK;
  }
  const chains = chainMap.chains;
  const chainOf = chainMap.chainOf;
  let found = null;
  let atari = null;
  let squeeze = null;
  let enemies = false;
  for (const chain of chains) {
    if (chain.color === opponent) {
      enemies = true;
    }
  }
  if (enemies && view.spaces.length) {
    outer: for (const chain of chains) {
      if (chain.color !== opponent) {
        continue;
      }
      for (const i of chain.libertyPoints) {
        if (!view.open[i]) {
          continue;
        }
        const myLiberties = effectiveLiberties(chainMap, i, color);
        const weakest = weakestChainAround(chainMap, i, opponent);
        let weakSize = 99;
        let theirLiberties = 99;
        if (weakest >= 0) {
          weakSize = chains[weakest].members.length;
          theirLiberties = chains[weakest].libertyPoints.length;
        }
        if (myLiberties <= 2 && theirLiberties > 2) {
          continue;
        }
        if (theirLiberties <= 1) {
          found = { movePoint: i, newLiberties: theirLiberties - 1 };
          break outer;
        }
        let groups = 0;
        if (weakest >= 0) {
          const seen = [];
          for (const liberty of chains[weakest].libertyPoints) {
            if (!seen.includes(chainOf[liberty])) {
              seen.push(chainOf[liberty]);
            }
          }
          groups = seen.length;
        }
        if (theirLiberties === 2 && (myLiberties >= 2 || (groups === 1 && weakSize > 3) || !view.smart)) {
          if (!atari) {
            atari = { movePoint: i, newLiberties: theirLiberties - 1 };
          }
        } else if (myLiberties >= 2) {
          if (!squeeze) {
            squeeze = { movePoint: i, newLiberties: theirLiberties - 1 };
          }
        }
      }
    }
  }
  if (found) {
    view.surround = found;
  }
  else if (atari) {
    view.surround = atari;
  }
  else if (squeeze) {
    view.surround = squeeze;
  }
  else {
    view.surround = null;
  }
  return view.surround;
}

/** The moves in `list` with the biggest liberty gain. */
function bestGainMoves(list) {
  let top = -Infinity;
  for (const move of list) {
    top = Math.max(top, move.newLiberties - move.oldLiberties);
  }
  return list.filter((move) => move.newLiberties - move.oldLiberties === top);
}

/** getLibertyGrowthMoves, then the two ways the AI narrows them. */
function growthLists(position, view) {
  if (view.growth !== undefined) {
    return;
  }
  const chainMap = position.chainRead;
  const color = position.color;
  const moves = [];
  for (const chain of chainMap.chains) {
    if (chain.color !== color) {
      continue;
    }
    for (const i of chain.libertyPoints) {
      if (!view.open[i]) {
        continue;
      }
      const newL = effectiveLiberties(chainMap, i, color);
      const oldL = fewestLibertiesAround(chainMap, i, color);
      if (newL > 1 && newL >= oldL) {
        moves.push({ movePoint: i, oldLiberties: oldL, newLiberties: newL });
      }
    }
  }
  view.growth = bestGainMoves(moves);
  view.defend = bestGainMoves(moves.filter((move) => move.oldLiberties <= 1 && move.newLiberties > move.oldLiberties));
}

/** Two or more of our own (or off-board) sides, and at least one open side. */
function eyeShaped(chainMap, i, color) {
  const size = chainMap.size;
  const cells = chainMap.cells;
  const pointX = Math.floor(i / size);
  const pointY = i - pointX * size;
  const sides = [-1, -1, -1, -1];
  if (pointY < size - 1) {
    sides[0] = cells[i + 1];
  }
  if (pointX < size - 1) {
    sides[1] = cells[i + size];
  }
  if (pointY > 0) {
    sides[2] = cells[i - 1];
  }
  if (pointX > 0) {
    sides[3] = cells[i - size];
  }
  let ownSides = 0;
  let hasOpenSide = false;
  for (const side of sides) {
    if (side === -1 || side === DEAD || side === color) {
      ownSides += 1;
    }
    else if (side === EMPTY) {
      hasOpenSide = true;
    }
  }
  return ownSides >= 2 && hasOpenSide;
}

/** getEyeCreationMoves for `color`, life-makers first, duplicates kept (the source keeps them). */
function eyeCreation(position, view, color, maxLibs) {
  const chainMap = position.chainRead;
  const board = position.board;
  const eyes = eyesByChain(chainMap, color);
  let living = 0;
  const alive = [];
  for (const [id, list] of eyes) {
    if (list.length >= 2) {
      living += 1;
      alive.push(id);
    }
  }
  const eyeCount = eyes.size;
  const size = board.size;
  const life = [];
  const more = [];
  for (let id = 0; id < chainMap.chains.length; id += 1) {
    const chain = chainMap.chains[id];
    if (chain.color !== color || chain.members.length <= 1) {
      continue;
    }
    if (!(chain.libertyPoints.length <= maxLibs) || alive.includes(id)) {
      continue;
    }
    for (const i of chain.libertyPoints) {
      if (!view.open[i] || !eyeShaped(chainMap, i, color)) {
        continue;
      }
      const nextBoard = afterPlay(board, Math.floor(i / size), i % size, color);
      if (!nextBoard) {
        continue;
      }
      const eyesAfter = eyesByChain(readChains(nextBoard.cells, size), color);
      let nowLiving = 0;
      for (const list of eyesAfter.values()) {
        if (list.length >= 2) {
          nowLiving += 1;
        }
      }
      if (nowLiving > living) {
        life.push(i);
      }
      else if (eyesAfter.size > eyeCount && nowLiving === living) {
        more.push(i);
      }
    }
  }
  return { life, more };
}

function eyeMoveOf(position, view) {
  if (view.eyeMove === undefined) {
    const made = eyeCreation(position, view, position.color, 99);
    if (made.life.length) {
      view.eyeMove = made.life[0];
    }
    else if (made.more.length) {
      view.eyeMove = made.more[0];
    }
    else {
      view.eyeMove = -1;
    }
  }
  return view.eyeMove;
}

/** getEyeBlockingMove: block their only two-eye move, or their only one-eye move. */
function eyeBlockOf(position, view) {
  if (view.eyeBlock === undefined) {
    let theirColor = WHITE;
    if (position.color === WHITE) {
      theirColor = BLACK;
    }
    const made = eyeCreation(position, view, theirColor, 5);
    if (made.life.length === 1) {
      view.eyeBlock = made.life[0];
    }
    else if (!made.life.length && made.more.length === 1) {
      view.eyeBlock = made.more[0];
    }
    else {
      view.eyeBlock = -1;
    }
  }
  return view.eyeBlock;
}

/** Is the box from (fromX, fromY) to (toX, toY), clipped to the board, empty with at least 7 live points? */
function cornerIsFree(cells, size, edge, fromX, fromY, toX, toY) {
  let found = 0;
  for (let pointX = Math.max(0, fromX); pointX <= Math.min(edge, toX); pointX += 1) {
    for (let pointY = Math.max(0, fromY); pointY <= Math.min(edge, toY); pointY += 1) {
      const value = cells[pointX * size + pointY];
      if (value === DEAD) {
        continue;
      }
      if (value !== EMPTY) {
        return false;
      }
      found += 1;
    }
  }
  return found >= 7;
}

/** The point at (pointX, pointY), or -1 when it is offline. */
function cornerPoint(cells, size, pointX, pointY) {
  if (cells[pointX * size + pointY] === DEAD) {
    return -1;
  }
  return pointX * size + pointY;
}

/** getCornerMove: the first untouched 3x3 corner, or nothing. It never tries past a dead point. */
function cornerOf(position) {
  if (position.corner !== undefined) {
    return position.corner;
  }
  const size = position.chainRead.size;
  const cells = position.chainRead.cells;
  const edge = size - 1;
  const far = edge - 2;
  if (cornerIsFree(cells, size, edge, far, far, edge, edge)) {
    position.corner = cornerPoint(cells, size, far, far);
  }
  else if (cornerIsFree(cells, size, edge, 0, far, 2, edge)) {
    position.corner = cornerPoint(cells, size, 2, far);
  }
  else if (cornerIsFree(cells, size, edge, 0, 0, 2, 2)) {
    position.corner = cornerPoint(cells, size, 2, 2);
  }
  else if (cornerIsFree(cells, size, edge, far, 0, edge, 2)) {
    position.corner = cornerPoint(cells, size, far, 2);
  }
  else {
    position.corner = -1;
  }
  return position.corner;
}

// ---------------------------------------------------------------------------
// patternMatching.ts
// ---------------------------------------------------------------------------

const THREE_BY_THREE = [
  ["XOX", "...", "???"],
  ["XO.", "...", "?.?"],
  ["XO?", "X..", "o.?"],
  [".O.", "X..", "..."],
  ["XO?", "O.x", "?x?"],
  ["XO?", "O.X", "???"],
  ["?X?", "O.O", "xxx"],
  ["OX?", "x.O", "???"],
  ["X.?", "O.?", "   "],
  ["OX?", "X.O", "   "],
  ["?X?", "o.O", "   "],
  ["?XO", "o.o", "   "],
  ["?OX", "X.O", "   "],
];

/** One quarter turn of a 3x3 pattern. */
function turnPattern(pattern) {
  const first = `${pattern[2][0]}${pattern[1][0]}${pattern[0][0]}`;
  const second = `${pattern[2][1]}${pattern[1][1]}${pattern[0][1]}`;
  const third = `${pattern[2][2]}${pattern[1][2]}${pattern[0][2]}`;
  return [first, second, third];
}

/** A 3x3 pattern flipped top to bottom. */
function flipPattern(pattern) {
  return [pattern[2], pattern[1], pattern[0]];
}

/** A 3x3 pattern as one 9-letter string. */
function joinPattern(pattern) {
  return pattern.join("");
}

/** The 104 shapes that can match: four turns, each also flipped top to bottom. */
function buildShapes() {
  const once = THREE_BY_THREE.map(turnPattern);
  const twice = once.map(turnPattern);
  const thrice = twice.map(turnPattern);
  const turned = [...THREE_BY_THREE, ...once, ...twice, ...thrice];
  const flipped = turned.map(flipPattern);
  return [...turned, ...flipped].map(joinPattern);
}

const SHAPES = buildShapes();

/**
 * One point of a neighbourhood, as `matches` in patternMatching.ts tells them apart:
 * 0 off the board (undefined), 1 offline (null), 2 empty, 3 the mover, 4 the other side.
 * Off-board and offline differ: " " matches only an offline node.
 */
function cellState(chainMap, pointX, pointY, color) {
  const size = chainMap.size;
  if (pointX < 0 || pointY < 0 || pointX >= size || pointY >= size) {
    return 0;
  }
  const value = chainMap.cells[pointX * size + pointY];
  if (value === DEAD) {
    return 1;
  }
  if (value === EMPTY) {
    return 2;
  }
  if (value === color) {
    return 3;
  }
  return 4;
}

function shapeFits(shape, states) {
  for (let cellIndex = 0; cellIndex < 9; cellIndex += 1) {
    const state = states[cellIndex];
    const letter = shape[cellIndex];
    if (letter === "?") {
      continue;
    }
    let wrong;
    if (letter === "X") {
      wrong = state !== 3;
    }
    else if (letter === "O") {
      wrong = state !== 4;
    }
    else if (letter === "x") {
      wrong = state === 4;
    }
    else if (letter === "o") {
      wrong = state === 3;
    }
    else if (letter === ".") {
      wrong = state !== 2;
    }
    else {
      wrong = state !== 1;
    }
    if (wrong) {
      return false;
    }
  }
  return true;
}

/** findAnyMatchedPatterns before the roll picks one: every open point a shape fits. */
function patternList(position, view) {
  if (view.pattern !== undefined) {
    return view.pattern;
  }
  const chainMap = position.chainRead;
  const color = position.color;
  const size = chainMap.size;
  const points = [];
  const states = new Array(9);
  for (let pointX = 0; pointX < size; pointX += 1) {
    for (let pointY = 0; pointY < size; pointY += 1) {
      const i = pointX * size + pointY;
      if (!view.open[i]) {
        continue;
      }
      let cellIndex = 0;
      for (let dx = -1; dx <= 1; dx += 1) {
        for (let dy = -1; dy <= 1; dy += 1) {
          states[cellIndex] = cellState(chainMap, pointX + dx, pointY + dy, color);
          cellIndex += 1;
        }
      }
      let fits = false;
      for (const shape of SHAPES) {
        if (shapeFits(shape, states)) {
          fits = true;
          break;
        }
      }
      if (fits && (!view.smart || effectiveLiberties(chainMap, i, color) > 1)) {
        points.push(i);
      }
    }
  }
  view.pattern = points;
  return points;
}

/** Is (pointX, pointY) on the board and one of `color`'s routers? */
function ownStoneAt(chainMap, size, pointX, pointY, color) {
  return pointX >= 0 && pointY >= 0 && pointX < size && pointY < size && chainMap.cells[pointX * size + pointY] === color;
}

/** getJumpMove before the roll: open-space points two steps from one of ours. */
function jumpList(position, view) {
  if (view.jump !== undefined) {
    return view.jump;
  }
  const chainMap = position.chainRead;
  const color = position.color;
  const size = chainMap.size;
  view.jump = view.expansion.filter((i) => {
    const pointX = Math.floor(i / size);
    const pointY = i - pointX * size;
    return ownStoneAt(chainMap, size, pointX, pointY + 2, color) || ownStoneAt(chainMap, size, pointX + 2, pointY, color)
      || ownStoneAt(chainMap, size, pointX, pointY - 2, color) || ownStoneAt(chainMap, size, pointX - 2, pointY, color);
  });
  return view.jump;
}

// ---------------------------------------------------------------------------
// goAI.ts: getMove and the faction lists
// ---------------------------------------------------------------------------

/** isSmart. */
function smartFor(code, roll) {
  if (code === NETBURNERS) {
    return false;
  }
  if (code === SNAKES) {
    return roll < 0.3;
  }
  if (code === BLACK_HAND) {
    return roll < 0.8;
  }
  return true;
}

/** getMoveOptions: the getters, each answering a point index or -1 (surround answers an object). */
function optionsFor(position, smart, roll, tie) {
  const view = replyViewFor(position, smart);
  function pickOne(list) {
    if (list.length) {
      return list[Math.floor(roll * list.length)];
    }
    return -1;
  }
  let defendHeld;
  function defendNow() {
    growthLists(position, view);
    const list = view.defend;
    if (list.length) {
      return list[Math.floor(tie() * list.length)];
    }
    return null;
  }
  const options = {
    capture() {
      const surround = surroundOf(position, view);
      if (surround && surround.newLiberties === 0) {
        return surround.movePoint;
      }
      return -1;
    },
    defendCapture() {
      // retrieveMoveOption keeps the first answer for the whole turn.
      if (defendHeld === undefined) {
        defendHeld = defendNow();
      }
      const defend = defendHeld;
      if (defend && defend.oldLiberties == 1 && defend.newLiberties && defend.newLiberties > 1) {
        return defend.movePoint;
      }
      return -1;
    },
    eyeMove() {
      if (view.endGame) {
        return -1;
      }
      return eyeMoveOf(position, view);
    },
    eyeBlock() {
      if (view.endGame) {
        return -1;
      }
      return eyeBlockOf(position, view);
    },
    pattern() {
      if (view.endGame) {
        return -1;
      }
      return pickOne(patternList(position, view));
    },
    growth() {
      if (view.endGame) {
        return -1;
      }
      growthLists(position, view);
      let growth = null;
      if (view.growth.length) {
        growth = view.growth[Math.floor(roll * view.growth.length)];
      }
      if (growth) {
        return growth.movePoint;
      }
      return -1;
    },
    expansion() {
      return pickOne(view.expansion);
    },
    jump() {
      return pickOne(jumpList(position, view));
    },
    defend() {
      const defend = defendNow();
      if (defend) {
        return defend.movePoint;
      }
      return -1;
    },
    surround() {
      return surroundOf(position, view);
    },
    corner() {
      return cornerOf(position);
    },
    anyPoint() {
      if (view.contested.length) {
        return view.spaces[Math.floor(roll * view.spaces.length)];
      }
      return -1;
    },
  };
  return options;
}

function illuminatiMove(options, roll) {
  if (options.capture() >= 0) {
    return options.capture();
  }
  if (options.defendCapture() >= 0) {
    return options.defendCapture();
  }
  if (options.eyeMove() >= 0) {
    return options.eyeMove();
  }
  const surround = options.surround();
  if (surround && surround.newLiberties <= 1) {
    return surround.movePoint;
  }
  if (options.eyeBlock() >= 0) {
    return options.eyeBlock();
  }
  if (options.corner() >= 0) {
    return options.corner();
  }
  // Each of these is asked in turn, and defend() spends a tie roll when it has a candidate.
  let candidates = 0;
  if (options.eyeMove() >= 0) {
    candidates += 1;
  }
  if (options.eyeBlock() >= 0) {
    candidates += 1;
  }
  if (options.growth() >= 0) {
    candidates += 1;
  }
  if (options.defend() >= 0) {
    candidates += 1;
  }
  if (surround) {
    candidates += 1;
  }
  const usePattern = roll > 0.25 || !candidates;
  if (options.pattern() >= 0 && usePattern) {
    return options.pattern();
  }
  if (roll > 0.4 && options.jump() >= 0) {
    return options.jump();
  }
  if (roll < 0.6 && surround && surround.newLiberties <= 2) {
    return surround.movePoint;
  }
  return -1;
}

function factionMove(options, code, roll) {
  if (code === NETBURNERS) {
    if (roll < 0.2) {
      return illuminatiMove(options, roll);
    }
    else if (roll < 0.4 && options.expansion() >= 0) {
      return options.expansion();
    }
    else if (roll < 0.6 && options.growth() >= 0) {
      return options.growth();
    }
    else if (roll < 0.75) {
      return options.anyPoint();
    }
    return -1;
  }
  if (code === SNAKES) {
    if (options.defendCapture() >= 0) {
      return options.defendCapture();
    }
    if (roll < 0.2) {
      return illuminatiMove(options, roll);
    }
    else if (roll < 0.6 && options.growth() >= 0) {
      return options.growth();
    }
    else if (roll < 0.65) {
      return options.anyPoint();
    }
    return -1;
  }
  if (code === BLACK_HAND) {
    if (options.capture() >= 0) {
      return options.capture();
    }
    const surround = options.surround();
    if (surround && surround.newLiberties <= 1) {
      return surround.movePoint;
    }
    if (options.defendCapture() >= 0) {
      return options.defendCapture();
    }
    if (surround && surround.newLiberties <= 2) {
      return surround.movePoint;
    }
    if (roll < 0.3) {
      return illuminatiMove(options, roll);
    }
    else if (roll < 0.75 && surround) {
      return surround.movePoint;
    }
    else if (roll < 0.8) {
      return options.anyPoint();
    }
    return -1;
  }
  if (code === TETRADS) {
    if (options.capture() >= 0) {
      return options.capture();
    }
    if (options.defendCapture() >= 0) {
      return options.defendCapture();
    }
    if (options.pattern() >= 0) {
      return options.pattern();
    }
    const surround = options.surround();
    if (surround && surround.newLiberties <= 1) {
      return surround.movePoint;
    }
    if (roll < 0.4) {
      return illuminatiMove(options, roll);
    }
    return -1;
  }
  if (code === DAEDALUS) {
    if (roll < 0.9) {
      return illuminatiMove(options, roll);
    }
    return -1;
  }
  return illuminatiMove(options, roll);
}

/**
 * getMove for one set of rolls: the point index the AI plays, or -1 for a pass.
 *
 * The fallback pick can land on a point that is no longer legal (the source's filter is a
 * no-op); the game then skips white's turn without counting a pass. The caller decides.
 */
export function chooseReply(position, code, draw, tie = draw) {
  const smart = smartFor(code, draw());
  const roll = draw();
  const options = optionsFor(position, smart, roll, tie);
  const first = factionMove(options, code, draw());
  if (first >= 0) {
    return first;
  }
  const list = [];
  const growth = options.growth();
  if (growth >= 0) {
    list.push(growth);
  }
  const surround = options.surround();
  if (surround) {
    list.push(surround.movePoint);
  }
  const defend = options.defend();
  if (defend >= 0) {
    list.push(defend);
  }
  const expansion = options.expansion();
  if (expansion >= 0) {
    list.push(expansion);
  }
  const pattern = options.pattern();
  if (pattern >= 0) {
    list.push(pattern);
  }
  const eyeMove = options.eyeMove();
  if (eyeMove >= 0) {
    list.push(eyeMove);
  }
  const eyeBlock = options.eyeBlock();
  if (eyeBlock >= 0) {
    list.push(eyeBlock);
  }
  const chosen = list[Math.floor(draw() * list.length)];
  if (chosen === undefined) {
    return -1;
  }
  return chosen;
}

/** One reply as {x, y}, or null for a pass. For tests and one-off questions. */
export function opponentReply(board, name, opts = {}) {
  const code = factionCode(name);
  if (!code) {
    throw new Error(`no opponent AI is called ${name}`);
  }
  const position = readForReply(board, opts.boardHistory, opts.passCount);
  let draw = opts.draw;
  if (!draw) {
    draw = Math.random;
  }
  let tieDraw = opts.tie;
  if (!tieDraw) {
    tieDraw = draw;
  }
  const point = chooseReply(position, code, draw, tieDraw);
  if (point < 0) {
    return null;
  }
  return { x: Math.floor(point / board.size), y: point % board.size };
}

/**
 * The opponent as a sampler, for the searches in plan/go/search.js and plan/go/mcts.js, or null for a name the game
 * has no AI for.
 *
 * `replies` rolls the AI `samples` times on one board and folds identical answers together:
 * [{ index, weight }], index -1 for a pass, weights summing to 1. Pass a `reading` from
 * `read` to reuse the roll-free work across calls on the same board.
 */
export function opponentModel(name) {
  const code = factionCode(name);
  if (!code) {
    return null;
  }
  return {
    name: String(name),
    read: function (board, hist, passCount) {
      return readForReply(board, hist, passCount);
    },
    replies(board, info = {}) {
      let position = info.reading;
      if (!position) {
        position = readForReply(board, info.boardHistory, info.passCount);
      }
      let randomDraw = info.randomDraw;
      if (!randomDraw) {
        randomDraw = Math.random;
      }
      let sampleCount = Number(info.samples);
      if (!sampleCount) {
        sampleCount = 16;
      }
      const samples = Math.max(1, Math.floor(sampleCount));
      const tally = new Map();
      for (let sample = 0; sample < samples; sample += 1) {
        const point = chooseReply(position, code, randomDraw, randomDraw);
        let timesSeen = tally.get(point);
        if (!timesSeen) {
          timesSeen = 0;
        }
        tally.set(point, timesSeen + 1);
      }
      const weights = [];
      for (const [index, count] of tally) {
        weights.push({ index, weight: count / samples });
      }
      return weights;
    },
  };
}
