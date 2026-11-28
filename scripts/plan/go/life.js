// plan/go/life.js: life and death for the IPvGO board engine, part 1.
// Ladders and the surround read, on the fates, geometry, liberties and false eyes of plan/go/life-base.js
// (re-exported here); plan/go/life-fate.js reads groups with them. Never count a group that is already dead.
// It reads nets, snapbacks and throw-ins, which a liberty count cannot see.
// Gotchas: imports only life-base.js, which imports nothing (board.js imports this, and the game refuses a
// cycle). A board is {size, cells}, cells a Uint8Array indexed x * size + y. Pure, 0 GB.

import { EMPTY, BLACK, WHITE, DEAD, FATE_NONE, FATE_ALIVE, FATE_DEAD, FATE_LADDER, FATE_UNSETTLED, FATE_SURROUNDED, SURROUND_SIZES, SURROUND_COLORS,
  MAX_LIFE_SPACE, LADDER_NODES, LEAF_LADDER_NODES, LIFE_NODES, GEOMETRY_BY_SIZE, geometryFor, libertiesUpTo, playAt, markTouched, emptyPointsBeside, isFalseEye } from "/plan/go/life-base.js";

// the ground floor lives in life-base.js; every reader keeps its import (not `export ... from`: the game leaves that
// path unresolved)
export { EMPTY, BLACK, WHITE, DEAD, FATE_NONE, FATE_ALIVE, FATE_DEAD, FATE_LADDER, FATE_UNSETTLED, FATE_SURROUNDED, SURROUND_SIZES, SURROUND_COLORS,
  MAX_LIFE_SPACE, LADDER_NODES, LIFE_NODES, GEOMETRY_BY_SIZE, geometryFor, libertiesUpTo, playAt, markTouched, isFalseEye };

/** Breathing room outside the eyes, in points, beyond which a group isn't surrounded. */
const SURROUND_ROOM = 8;
/** An eye region this big counts as two eyes. */
const SURROUND_BIG_EYE = 7;
/**
 * The largest space that can still get the verdict: one eye of at most six points plus the
 * room. Past this the flood stops, so an open group costs fifteen points of reading, not a
 * board of them.
 */
const SURROUND_SPACE = SURROUND_ROOM + SURROUND_BIG_EYE - 1;

// ---------------------------------------------------------------------------
// Ladders
// ---------------------------------------------------------------------------

/**
 * One node of a ladder read. 1: the target comes off. 0: it escapes. -1: out of budget.
 *
 * The attacker only ever plays a liberty of the target (atari). The defender extends on a
 * liberty or captures an attacking chain that is itself in atari, which is how a
 * ladder-breaker, a snapback and a counter-atari show up. Three liberties is an escape: from
 * there the ladder is over, and a net is the life search's business.
 */
export function chaseLadder(cells, grid, target, defender, attackerToMove, depth, budget, top) {
  if (cells[target] !== defender) {
    return 1;
  }
  budget.nodes -= 1;
  if (budget.nodes < 0) {
    return -1;
  }
  const libs = libertiesUpTo(cells, grid, target, 3);
  if (libs >= 3) {
    return 0;
  }
  let attacker = BLACK;
  if (defender === BLACK) {
    attacker = WHITE;
  }

  if (attackerToMove) {
    if (libs === 1) {
      if (top) {
        budget.move = grid.libertyPoints[0];
      }
      return 1;
    }
    if (depth <= 0) {
      return -1;
    }
    const firstLib = grid.libertyPoints[0];
    const secondLib = grid.libertyPoints[1];
    let result = 0;
    for (let tryIndex = 0; tryIndex < 2; tryIndex += 1) {
      let hit = secondLib;
      let flee = firstLib;
      if (tryIndex === 0) {
        hit = firstLib;
        flee = secondLib;
      }
      // Extending on the other liberty with three empty points beside it escapes for sure,
      // and most chases end here without a board copy.
      if (emptyPointsBeside(cells, grid, flee, hit) >= 3) {
        continue;
      }
      const next = playAt(cells, grid, hit, attacker);
      if (!next) {
        continue;
      }
      const outcome = chaseLadder(next, grid, target, defender, false, depth - 1, budget, false);
      if (outcome === 1) {
        if (top) {
          budget.move = hit;
        }
        return 1;
      }
      if (outcome === -1) {
        result = -1;
      }
    }
    return result;
  }

  // In atari, an extension onto a point with three empty neighbours is out for sure.
  if (libs === 1 && emptyPointsBeside(cells, grid, grid.libertyPoints[0], -1) >= 3) {
    if (top) {
      budget.move = grid.libertyPoints[0];
    }
    return 0;
  }
  if (depth <= 0) {
    return -1;
  }
  const moves = defenderMoves(cells, grid, target, libs, attacker);
  let result = 1;
  let triedAny = false;
  for (const move of moves) {
    const next = playAt(cells, grid, move, defender);
    if (!next) {
      continue;
    }
    triedAny = true;
    const outcome = chaseLadder(next, grid, target, defender, true, depth - 1, budget, false);
    if (outcome === 0) {
      if (top) {
        budget.move = move;
      }
      return 0;
    }
    if (outcome === -1) {
      result = -1;
    }
  }
  if (!triedAny) {
    return chaseLadder(cells, grid, target, defender, true, depth - 1, budget, false);
  }
  return result;
}

/** The defender's tries: capture an attacking chain in atari first, then extend. */
function defenderMoves(cells, grid, target, libs, attacker) {
  const firstLib = grid.libertyPoints[0];
  let secondLib = -1;
  if (libs > 1) {
    secondLib = grid.libertyPoints[1];
  }
  // libs < 3, so the flood ran to the end and the queue holds the whole target chain. Routers
  // are never liberties, so libertyMark is free to tag them: `seen` found, `-seen` chain done.
  const { neighbours: adj, neighbourCount: deg, queue, libertyMark: libMark } = grid;
  const attackerStones = [];
  grid.stamp += 1;
  const seen = grid.stamp;
  for (let index = 0; index < grid.tail; index += 1) {
    const stone = queue[index];
    for (let j = 0; j < deg[stone]; j += 1) {
      const neighbour = adj[stone * 4 + j];
      if (cells[neighbour] === attacker && libMark[neighbour] !== seen) {
        libMark[neighbour] = seen;
        attackerStones.push(neighbour);
      }
    }
  }
  const tries = [];
  for (const foe of attackerStones) {
    if (libMark[foe] === -seen) {
      continue;
    }
    if (libertiesUpTo(cells, grid, foe, 2) !== 1) {
      continue;
    }
    for (let index = 0; index < grid.tail; index += 1) {
      libMark[queue[index]] = -seen;
    }
    if (!tries.includes(grid.libertyPoints[0])) {
      tries.push(grid.libertyPoints[0]);
    }
  }
  if (!tries.includes(firstLib)) {
    tries.push(firstLib);
  }
  if (secondLib >= 0 && !tries.includes(secondLib)) {
    tries.push(secondLib);
  }
  return tries;
}

/**
 * Does the attacker take the chain at (x, y) in a ladder?
 *
 * For a chain in atari or with two liberties. `attackerFirst` says who moves now. Returns
 * `captured` true / false, or null when the read ran out of depth or nodes (unknown, never
 * "safe"), with `move`: the attacker's winning first move, or the defender's saving one.
 */
export function readLadder(board, pointX, pointY, attackerFirst = true) {
  const { size, cells } = board;
  const grid = geometryFor(size);
  const target = pointX * size + pointY;
  const defender = cells[target];
  if (defender !== BLACK && defender !== WHITE) {
    return { captured: null, move: null, nodes: 0 };
  }
  const budget = { nodes: LADDER_NODES, move: -1 };
  const outcome = chaseLadder(cells, grid, target, defender, attackerFirst, ladderDepth(size), budget, true);
  let move = null;
  if (budget.move >= 0) {
    move = { x: Math.floor(budget.move / size), y: budget.move % size };
  }
  let captured = null;
  if (outcome !== -1) {
    captured = outcome === 1;
  }
  return { captured, move, nodes: LADDER_NODES - budget.nodes };
}

/** A ladder runs diagonally, two plies a step, so four plies per row of board is plenty. */
export function ladderDepth(size) {
  return Math.min(4 * size, 80);
}

/**
 * Mark FATE_SURROUNDED on this color's blank chains whose group is walled in: the chains
 * sharing one breathing space hold fewer than two eyes (a false one-pointer is none, seven
 * points count twice), at most SURROUND_ROOM points outside them, and every enemy chain
 * touching it has at least as many liberties (the race). Regions holding enemy routers are
 * what readColor calls outside, which is how a group of ours died there with FATE_NONE.
 * Any member can start the flood; a flood that runs open marks its points open.
 */
export function readSurround(cells, grid, color, fate, chains) {
  const { neighbours: adj, neighbourCount: deg, chainId, chainStart: cStart, chainPoints: cList, libertyMark: libMark, queue, scratchMark: tmpMark } = grid;
  const { surroundMark: surMark, surroundList: surList, surroundChains: surChains, surroundChainMark: surChainMark, surroundOpen: surOpen, surroundFoe: surFoe } = grid;
  let enemy = BLACK;
  if (color === BLACK) {
    enemy = WHITE;
  }
  grid.stamp += 1;
  const sweep = grid.stamp;

  for (let startChain = 0; startChain < chains; startChain += 1) {
    if (surChainMark[startChain] >= sweep || fate[cList[cStart[startChain]]] !== FATE_NONE) {
      continue;
    }
    grid.stamp += 1;
    const groupStamp = grid.stamp;
    surChainMark[startChain] = groupStamp;
    surChains[0] = startChain;
    let members = 1;
    let count = 0;
    let groupLibs = 0;
    let leaky = false;

    // Chains add their liberties, space points add their empty and same-color neighbours.
    let chainHead = 0;
    let spaceHead = 0;
    while (!leaky && (chainHead < members || spaceHead < count)) {
      if (chainHead < members) {
        const chain = surChains[chainHead];
        chainHead += 1;
        for (let index = cStart[chain]; !leaky && index < cStart[chain + 1]; index += 1) {
          const point = cList[index];
          for (let j = 0; j < deg[point]; j += 1) {
            const neighbour = adj[point * 4 + j];
            if (cells[neighbour] !== EMPTY) {
              continue;
            }
            if (libMark[neighbour] !== groupStamp) {
              libMark[neighbour] = groupStamp;
              groupLibs += 1;
            }
            if (surMark[neighbour] === groupStamp) {
              continue;
            }
            if (surOpen[neighbour] === sweep || count >= SURROUND_SPACE) {
              leaky = true;
              break;
            }
            surMark[neighbour] = groupStamp;
            surList[count] = neighbour;
            count += 1;
          }
        }
        continue;
      }
      const point = surList[spaceHead];
      spaceHead += 1;
      for (let j = 0; j < deg[point]; j += 1) {
        const neighbour = adj[point * 4 + j];
        const neighbourColor = cells[neighbour];
        if (neighbourColor === EMPTY) {
          if (surMark[neighbour] === groupStamp) {
            continue;
          }
          if (surOpen[neighbour] === sweep || count >= SURROUND_SPACE) {
            leaky = true;
            break;
          }
          surMark[neighbour] = groupStamp;
          surList[count] = neighbour;
          count += 1;
        } else if (neighbourColor === color && surChainMark[chainId[neighbour]] !== groupStamp) {
          surChainMark[chainId[neighbour]] = groupStamp;
          surChains[members] = chainId[neighbour];
          members += 1;
        }
      }
    }
    if (leaky) {
      for (let index = 0; index < count; index += 1) {
        surOpen[surList[index]] = sweep;
      }
      continue;
    }

    // Eyes: the space's empty regions with no enemy router beside them.
    grid.stamp += 1;
    const eyeStamp = grid.stamp;
    let eyes = 0;
    let eyeArea = 0;
    for (let index = 0; index < count && eyes < 2; index += 1) {
      const point = surList[index];
      if (tmpMark[point] === eyeStamp) {
        continue;
      }
      tmpMark[point] = eyeStamp;
      let head = 0;
      let tail = 0;
      queue[tail] = point;
      tail += 1;
      let ownEye = true;
      while (head < tail) {
        const current = queue[head];
        head += 1;
        for (let j = 0; j < deg[current]; j += 1) {
          const neighbour = adj[current * 4 + j];
          const neighbourColor = cells[neighbour];
          if (neighbourColor === EMPTY) {
            if (tmpMark[neighbour] !== eyeStamp) {
              tmpMark[neighbour] = eyeStamp;
              queue[tail] = neighbour;
              tail += 1;
            }
          } else if (neighbourColor === enemy) {
            ownEye = false;
          }
        }
      }
      if (!ownEye || (tail === 1 && isFalseEye(cells, grid.size, point, color))) {
        continue;
      }
      if (tail >= SURROUND_BIG_EYE) {
        eyes += 2;
      } else {
        eyes += 1;
      }
      eyeArea += tail;
    }
    if (eyes >= 2 || count - eyeArea > SURROUND_ROOM) {
      continue;
    }

    // The race: an enemy neighbour with fewer liberties than the group loses it.
    grid.stamp += 1;
    const foeStamp = grid.stamp;
    let saved = false;
    for (let memberIndex = 0; !saved && memberIndex < members; memberIndex += 1) {
      const chain = surChains[memberIndex];
      for (let index = cStart[chain]; !saved && index < cStart[chain + 1]; index += 1) {
        const point = cList[index];
        for (let j = 0; j < deg[point]; j += 1) {
          const neighbour = adj[point * 4 + j];
          if (cells[neighbour] !== enemy || surFoe[neighbour] === foeStamp) {
            continue;
          }
          if (libertiesUpTo(cells, grid, neighbour, groupLibs) < groupLibs) {
            saved = true;
            break;
          }
          surFoe[neighbour] = foeStamp;
        }
      }
    }
    if (saved) {
      continue;
    }

    for (let memberIndex = 0; memberIndex < members; memberIndex += 1) {
      const chain = surChains[memberIndex];
      if (fate[cList[cStart[chain]]] !== FATE_NONE) {
        continue;
      }
      for (let index = cStart[chain]; index < cStart[chain + 1]; index += 1) {
        fate[cList[index]] = FATE_SURROUNDED;
      }
    }
  }
}

/** Footprints kept per starting point. Old ones fall off the end. */
const LADDER_CACHE_SLOTS = 6;

/**
 * LADDER when the attacker's first move wins the chase, DEAD when the owner's doesn't help.
 * Cached by footprint: a read is a pure function of the points it looked at, and sibling
 * boards in a search differ by a router or two, so most reads at a leaf are lookups.
 */
export function ladderFate(cells, grid, chainPoint) {
  const kept = grid.ladderCache[chainPoint];
  if (kept) {
    for (const entry of kept) {
      const { fatePoints: points, fateValues: values } = entry;
      let same = true;
      for (let j = 0; j < points.length; j += 1) {
        if (cells[points[j]] !== values[j]) {
          same = false;
          break;
        }
      }
      if (same) {
        return entry.fate;
      }
    }
  }

  grid.track = true;
  grid.touchStamp += 1;
  grid.touchCount = 0;
  markTouched(grid, chainPoint);
  const defender = cells[chainPoint];
  const depth = ladderDepth(grid.size);
  let fate = FATE_NONE;
  const first = { nodes: LEAF_LADDER_NODES, move: -1 };
  if (chaseLadder(cells, grid, chainPoint, defender, true, depth, first, false) === 1) {
    // Unknown on the second read still leaves the first: a working ladder.
    const second = { nodes: LEAF_LADDER_NODES / 2, move: -1 };
    const secondResult = chaseLadder(cells, grid, chainPoint, defender, false, depth, second, false);
    if (secondResult === 1) {
      fate = FATE_DEAD;
    } else {
      fate = FATE_LADDER;
    }
  }
  grid.track = false;

  const points = grid.touched.slice(0, grid.touchCount);
  const values = new Uint8Array(points.length);
  for (let j = 0; j < points.length; j += 1) {
    values[j] = cells[points[j]];
  }
  let list = kept;
  if (!list) {
    list = [];
    grid.ladderCache[chainPoint] = list;
  }
  if (list.length >= LADDER_CACHE_SLOTS) {
    list.pop();
  }
  list.unshift({ fatePoints: points, fateValues: values, fate });
  return fate;
}
