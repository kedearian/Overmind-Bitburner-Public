// plan/go/ai.js: the opponent, part 1: goAI.ts at v3.0.1 read line for line:
// chains, eye regions, liberties, legal spaces and the move view. plan/go/ai-moves.js picks.
// It answers what the other side WILL play, not what it should.
// Same lists, probabilities and roll order as the source: `draw` = getMove's WHRNG rolls
// (uniform to us), `tie` = Math.random in getDefendMove. Order matters: the AI takes the
// FIRST capture and eye, so chains come in scan order (x, then y), neighbours N, E, S, W.
// Gotchas: no name may match an ns leaf, even an object key (the analyzer bills it). 0 GB.

import { EMPTY, WHITE, BLACK, DEAD, afterPlay, boardKey, historyHas, pointEverHeld } from "/plan/go/board.js";

/** getFactionMove's branches. Anything else, the daemon included, plays the Illuminati list. */
export const NETBURNERS = 1;
export const SNAKES = 2;
export const BLACK_HAND = 3;
export const TETRADS = 4;
export const DAEDALUS = 5;
const ILLUMINATI = 6;

const FACTION_CODES = {
  Netburners: NETBURNERS,
  "Slum Snakes": SNAKES,
  "The Black Hand": BLACK_HAND,
  Tetrads: TETRADS,
  Daedalus: DAEDALUS,
  Illuminati: ILLUMINATI,
  "????????????": ILLUMINATI,
};

/** The code for an opponent's name, or 0 when the game has no such AI. */
export function factionCode(name) {
  let factionName = name;
  if (!factionName) {
    factionName = "";
  }
  const code = FACTION_CODES[String(factionName)];
  if (!code) {
    return 0;
  }
  return code;
}

// ---------------------------------------------------------------------------
// Chains, as updateChains and getAllChains see them
// ---------------------------------------------------------------------------

/** North, east, south, west: findNeighbors' order. Off-board points are left out. */
function around(size, i, neighbours) {
  const pointX = Math.floor(i / size);
  const pointY = i - pointX * size;
  let count = 0;
  if (pointY < size - 1) {
    neighbours[count] = i + 1;
    count += 1;
  }
  if (pointX < size - 1) {
    neighbours[count] = i + size;
    count += 1;
  }
  if (pointY > 0) {
    neighbours[count] = i - 1;
    count += 1;
  }
  if (pointX > 0) {
    neighbours[count] = i - size;
    count += 1;
  }
  return count;
}

/**
 * Every chain on the board, empty regions included, in getAllChains order.
 *
 * `members` is scan order (what getAllChains returns); `libs` follows the depth-first walk of
 * findAdjacentPointsInChain, which is the order updateChains stores on each point.
 */
export function readChains(cells, size) {
  const pointCount = size * size;
  const chainOf = new Int32Array(pointCount).fill(-1);
  const libertyMark = new Int32Array(pointCount);
  const neighbours = new Int32Array(4);
  const chains = [];
  const stack = [];
  let libertyStamp = 0;
  let liveCount = 0;
  for (let i = 0; i < pointCount; i += 1) {
    const color = cells[i];
    if (color === DEAD) {
      continue;
    }
    liveCount += 1;
    if (chainOf[i] !== -1) {
      continue;
    }
    const chainId = chains.length;
    const visitOrder = [i];
    chainOf[i] = chainId;
    stack.length = 0;
    stack.push(i);
    while (stack.length) {
      const point = stack.pop();
      const count = around(size, point, neighbours);
      for (let j = 0; j < count; j += 1) {
        const neighbour = neighbours[j];
        if (cells[neighbour] === color && chainOf[neighbour] === -1) {
          chainOf[neighbour] = chainId;
          visitOrder.push(neighbour);
          stack.push(neighbour);
        }
      }
    }
    const libs = [];
    if (color !== EMPTY) {
      libertyStamp += 1;
      for (const point of visitOrder) {
        const count = around(size, point, neighbours);
        for (let j = 0; j < count; j += 1) {
          const neighbour = neighbours[j];
          if (cells[neighbour] === EMPTY && libertyMark[neighbour] !== libertyStamp) {
            libertyMark[neighbour] = libertyStamp;
            libs.push(neighbour);
          }
        }
      }
    }
    chains.push({
      color,
      members: [],
      libertyPoints: libs,
      nearChains: null,
      spread: null,
    });
  }
  for (let i = 0; i < pointCount; i += 1) {
    if (chainOf[i] >= 0) {
      chains[chainOf[i]].members.push(i);
    }
  }
  return {
    size,
    cells,
    chainOf,
    chains,
    live: liveCount,
    mark: new Int32Array(pointCount),
    stamp: 0,
    near: neighbours,
  };
}

/** getAllNeighboringChains: the distinct router chains touching one chain, first touch first. */
function nearChains(reading, chainId) {
  const chain = reading.chains[chainId];
  if (chain.nearChains) {
    return chain.nearChains;
  }
  const touching = [];
  const { size, cells, chainOf, near: neighbours } = reading;
  for (const member of chain.members) {
    const count = around(size, member, neighbours);
    for (let j = 0; j < count; j += 1) {
      const neighbour = neighbours[j];
      const color = cells[neighbour];
      if (color === DEAD || color === EMPTY) {
        continue;
      }
      const other = chainOf[neighbour];
      if (other !== chainId && !touching.includes(other)) {
        touching.push(other);
      }
    }
  }
  chain.nearChains = touching;
  return touching;
}

/** findFurthestPointsOfChain. */
function spreadOf(reading, chainId) {
  const chain = reading.chains[chainId];
  if (chain.spread) {
    return chain.spread;
  }
  const size = reading.size;
  const first = chain.members[0];
  const firstX = Math.floor(first / size);
  const firstY = first - firstX * size;
  const extent = {
    north: firstY,
    east: firstX,
    south: firstY,
    west: firstX,
  };
  for (const member of chain.members) {
    const memberX = Math.floor(member / size);
    const memberY = member - memberX * size;
    if (memberY > extent.north) {
      extent.north = memberY;
    }
    if (memberY < extent.south) {
      extent.south = memberY;
    }
    if (memberX > extent.east) {
      extent.east = memberX;
    }
    if (memberX < extent.west) {
      extent.west = memberX;
    }
  }
  chain.spread = extent;
  return extent;
}

// ---------------------------------------------------------------------------
// Eyes: boardAnalysis.ts
// ---------------------------------------------------------------------------

/**
 * getAllPotentialEyes: empty regions no bigger than `cap` that only `color` touches.
 * The default cap is `min(live nodes * 0.4, 11)`.
 */
function potentialEyes(reading, color, cap) {
  let limit = cap;
  if (cap === undefined) {
    limit = Math.min(reading.live * 0.4, 11);
  }
  const eyes = [];
  for (let chainId = 0; chainId < reading.chains.length; chainId += 1) {
    const chain = reading.chains[chainId];
    if (chain.color !== EMPTY || chain.members.length > limit) {
      continue;
    }
    const touching = nearChains(reading, chainId);
    let touchesWhite = false;
    let touchesBlack = false;
    for (const other of touching) {
      if (reading.chains[other].color === WHITE) {
        touchesWhite = true;
      }
      else if (reading.chains[other].color === BLACK) {
        touchesBlack = true;
      }
    }
    const onlyWhite = touchesWhite && !touchesBlack && color === WHITE;
    const onlyBlack = !touchesWhite && touchesBlack && color === BLACK;
    if (onlyWhite || onlyBlack) {
      eyes.push({ region: chainId, touching });
    }
  }
  return eyes;
}

/**
 * findNeighboringChainsThatFullyEncircleEmptySpace, for one neighbour: take every OTHER
 * neighbour off the board, and see whether the region then touches this chain alone.
 */
function encircles(reading, region, touching, ownerIndex) {
  const lastLine = reading.size - 1;
  const inner = spreadOf(reading, region);
  const outer = spreadOf(reading, touching[ownerIndex]);
  const wrapsNorth = outer.north > inner.north || (inner.north === lastLine && outer.north === lastLine);
  const wrapsEast = outer.east > inner.east || (inner.east === lastLine && outer.east === lastLine);
  const wrapsSouth = outer.south < inner.south || (inner.south === 0 && outer.south === 0);
  const wrapsWest = outer.west < inner.west || (inner.west === 0 && outer.west === 0);
  if (!wrapsNorth || !wrapsEast || !wrapsSouth || !wrapsWest) {
    return false;
  }

  const { size, cells, chainOf, chains, near: neighbours } = reading;
  const removed = new Uint8Array(size * size);
  for (let j = 0; j < touching.length; j += 1) {
    if (j === ownerIndex) {
      continue;
    }
    for (const member of chains[touching[j]].members) {
      removed[member] = 1;
    }
  }
  // The region grows through the emptied routers; whatever routers still border it are
  // the chains that encircle it.
  const seen = new Uint8Array(size * size);
  const queue = [chains[region].members[0]];
  seen[queue[0]] = 1;
  const border = [];
  for (let head = 0; head < queue.length; head += 1) {
    const count = around(size, queue[head], neighbours);
    for (let j = 0; j < count; j += 1) {
      const neighbour = neighbours[j];
      if (seen[neighbour] || cells[neighbour] === DEAD) {
        continue;
      }
      if (cells[neighbour] === EMPTY || removed[neighbour]) {
        seen[neighbour] = 1;
        queue.push(neighbour);
      } else if (!border.includes(chainOf[neighbour])) {
        border.push(chainOf[neighbour]);
      }
    }
  }
  return border.length === 1;
}

/** getAllEyesByChainId: router chain -> the eye regions it owns, as a Map in insertion order. */
export function eyesByChain(reading, color) {
  const eyes = new Map();
  function addEye(chainId, region) {
    const list = eyes.get(chainId);
    if (list) {
      list.push(region);
    }
    else {
      eyes.set(chainId, [region]);
    }
  }
  for (const eye of potentialEyes(reading, color)) {
    if (eye.touching.length === 0) {
      continue;
    }
    if (eye.touching.length === 1) {
      addEye(eye.touching[0], eye.region);
      continue;
    }
    for (let j = 0; j < eye.touching.length; j += 1) {
      if (encircles(reading, eye.region, eye.touching, j)) {
        addEye(eye.touching[j], eye.region);
      }
    }
  }
  return eyes;
}

// ---------------------------------------------------------------------------
// Liberty counts the AI asks about
// ---------------------------------------------------------------------------

/** findEffectiveLibertiesOfNewMove(...).length: own chains' liberties plus open neighbours, less the point. */
export function effectiveLiberties(reading, i, color) {
  const { size, cells, chainOf, chains, mark, near: neighbours } = reading;
  reading.stamp += 1;
  const stamp = reading.stamp;
  let libertyCount = 0;
  const count = around(size, i, neighbours);
  for (let j = 0; j < count; j += 1) {
    const neighbour = neighbours[j];
    const neighbourColor = cells[neighbour];
    if (neighbourColor === EMPTY) {
      if (mark[neighbour] !== stamp) {
        mark[neighbour] = stamp;
        libertyCount += 1;
      }
    } else if (neighbourColor === color) {
      for (const liberty of chains[chainOf[neighbour]].libertyPoints) {
        if (liberty !== i && mark[liberty] !== stamp) {
          mark[liberty] = stamp;
          libertyCount += 1;
        }
      }
    }
  }
  return libertyCount;
}

/** findMinLibertyCountOfAdjacentChains: fewest liberties among `color` chains touching i, 99 for none. */
export function fewestLibertiesAround(reading, i, color) {
  const { size, cells, chainOf, chains, near: neighbours } = reading;
  const count = around(size, i, neighbours);
  let fewest = 99;
  let found = false;
  for (let j = 0; j < count; j += 1) {
    const neighbour = neighbours[j];
    if (cells[neighbour] !== color) {
      continue;
    }
    const libertyCount = chains[chainOf[neighbour]].libertyPoints.length;
    if (!found || libertyCount < fewest) {
      fewest = libertyCount;
    }
    found = true;
  }
  return fewest;
}

/** findEnemyNeighborChainWithFewestLiberties: the first touching `color` chain at the minimum, or -1. */
export function weakestChainAround(reading, i, color) {
  const { size, cells, chainOf, chains, near: neighbours } = reading;
  const count = around(size, i, neighbours);
  let fewest = Infinity;
  let weakest = -1;
  for (let j = 0; j < count; j += 1) {
    const neighbour = neighbours[j];
    if (cells[neighbour] !== color) {
      continue;
    }
    const libertyCount = chains[chainOf[neighbour]].libertyPoints.length;
    if (libertyCount < fewest) {
      fewest = libertyCount;
      weakest = chainOf[neighbour];
    }
  }
  return weakest;
}

/** The shortcut half of evaluateIfMoveIsValid: no open neighbour, no spare liberty, no capture. */
function isSuicide(reading, i, color) {
  const { size, cells, chainOf, chains, near: neighbours } = reading;
  const count = around(size, i, neighbours);
  let ownMost = 0;
  let theirFewest = 99;
  for (let j = 0; j < count; j += 1) {
    const neighbourColor = cells[neighbours[j]];
    if (neighbourColor === EMPTY) {
      return false;
    }
    if (neighbourColor === DEAD) {
      continue;
    }
    const libertyCount = chains[chainOf[neighbours[j]]].libertyPoints.length;
    if (neighbourColor === color) {
      ownMost = Math.max(ownMost, libertyCount);
    }
    else {
      theirFewest = Math.min(theirFewest, libertyCount);
    }
  }
  return !(ownMost > 1 || theirFewest < 2);
}

// ---------------------------------------------------------------------------
// One board, read for one mover
// ---------------------------------------------------------------------------

/**
 * Everything about a board that does not depend on a roll, worked out lazily and kept.
 *
 * `seenBoards` is the game's previousBoards (every board before this one), as built by
 * historyOf in plan/go/board.js; the AI's own legality check reads it. `passCount` is the
 * number of passes in a row, which gates the endgame.
 */
export function readForReply(board, seenBoards, passCount, color = WHITE) {
  let history = seenBoards;
  if (!history) {
    history = null;
  }
  let passesInRow = passCount;
  if (!passesInRow) {
    passesInRow = 0;
  }
  return {
    board,
    color,
    boardHistory: history,
    passCount: passesInRow,
    chainRead: readChains(board.cells, board.size),
    views: [null, null],
    corner: undefined,
  };
}

/** getAllValidMoves: not suicide, and not a repeat of any earlier board. */
function isValidFor(replyRead, i, color) {
  const { board, chainRead: reading } = replyRead;
  if (reading.cells[i] !== EMPTY) {
    return false;
  }
  if (!replyRead.boardHistory || !pointEverHeld(replyRead.boardHistory, i, color)) {
    return !isSuicide(reading, i, color);
  }
  const size = board.size;
  const boardAfter = afterPlay(board, Math.floor(i / size), i % size, color);
  if (!boardAfter) {
    return false;
  }
  return !historyHas(replyRead.boardHistory, boardKey(boardAfter.cells));
}

/** findDisputedTerritory(boardState, player, smart), in scan order. */
function availableSpaces(replyRead, smart) {
  const { chainRead: reading, color } = replyRead;
  const { size, chains, chainOf } = reading;
  const pointCount = size * size;
  let opponent = WHITE;
  if (color === WHITE) {
    opponent = BLACK;
  }

  const skipped = new Uint8Array(pointCount);
  if (smart) {
    for (const list of eyesByChain(reading, color).values()) {
      if (list.length < 2) {
        continue;
      }
      for (const region of list) {
        for (const member of chains[region].members) {
          skipped[member] = 1;
        }
      }
    }
  }

  const inside = new Uint8Array(pointCount);
  const playable = new Uint8Array(pointCount);
  for (const space of potentialEyes(reading, opponent)) {
    for (const member of chains[space.region].members) {
      inside[member] = 1;
    }
    for (const chainId of space.touching) {
      const libs = chains[chainId].libertyPoints;
      if (libs.length > 4) {
        continue;
      }
      let touchesUs = false;
      for (const other of nearChains(reading, chainId)) {
        if (chains[other].color === color) {
          touchesUs = true;
        }
      }
      if (!touchesUs) {
        continue;
      }
      let allInside = true;
      for (const liberty of libs) {
        if (chainOf[liberty] !== space.region) {
          allInside = false;
        }
      }
      if (allInside) {
        for (const liberty of libs) {
          playable[liberty] = 1;
        }
      }
    }
  }

  const spaces = [];
  for (let i = 0; i < pointCount; i += 1) {
    if (reading.cells[i] !== EMPTY) {
      continue;
    }
    if (!isValidFor(replyRead, i, color)) {
      continue;
    }
    if (skipped[i]) {
      continue;
    }
    if (inside[i] && !playable[i]) {
      continue;
    }
    spaces.push(i);
  }
  return spaces;
}

/** getDisputedTerritoryMoves: open points whose region, if small enough, touches both colors' small chains. */
function disputedMoves(reading, spaces, cap) {
  const { chains, chainOf } = reading;
  const moves = [];
  for (const i of spaces) {
    const region = chainOf[i];
    if (chains[region].members.length > cap) {
      continue;
    }
    let touchesWhite = false;
    let touchesBlack = false;
    for (const other of nearChains(reading, region)) {
      const chain = chains[other];
      if (chain.members.length > cap) {
        continue;
      }
      if (chain.color === WHITE) {
        touchesWhite = true;
      }
      else if (chain.color === BLACK) {
        touchesBlack = true;
      }
    }
    if (touchesWhite && touchesBlack) {
      moves.push(i);
    }
  }
  return moves;
}

/** getExpansionMoveArray: points in open space, else the one-point disputed gaps. */
function expansionMoves(reading, spaces) {
  const { size, cells } = reading;
  const moves = [];
  for (const i of spaces) {
    const pointX = Math.floor(i / size);
    const pointY = i - pointX * size;
    if (pointX === 0 || pointY === 0 || pointX === size - 1 || pointY === size - 1) {
      continue;
    }
    if (cells[i + 1] === EMPTY && cells[i - 1] === EMPTY && cells[i + size] === EMPTY && cells[i - size] === EMPTY) {
      moves.push(i);
    }
  }
  if (moves.length) {
    return moves;
  }
  return disputedMoves(reading, spaces, 1);
}

/** The roll-free parts of getMoveOptions for one `smart` setting. */
export function replyViewFor(replyRead, smart) {
  let slot = 0;
  if (smart) {
    slot = 1;
  }
  if (replyRead.views[slot]) {
    return replyRead.views[slot];
  }
  const reading = replyRead.chainRead;
  const spaces = availableSpaces(replyRead, smart);
  const open = new Uint8Array(reading.size * reading.size);
  for (const i of spaces) {
    open[i] = 1;
  }
  const contested = disputedMoves(reading, spaces, 99);
  const view = {
    smart,
    spaces,
    open,
    contested,
    expansion: expansionMoves(reading, spaces),
    endGame: !contested.length && replyRead.passCount > 0,
    surround: undefined,
    growth: undefined,
    defend: undefined,
    eyeMove: undefined,
    eyeBlock: undefined,
    pattern: undefined,
    jump: undefined,
  };
  replyRead.views[slot] = view;
  return view;
}
