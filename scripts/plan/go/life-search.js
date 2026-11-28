// plan/go/life-search.js: life and death, the enclosed group: settle it (cached by eye space across boards), the
// minimax over the eye space, and Benson's test local to it. plan/go/life-fate.js owns it: readColor calls
// settleGroup and clearLifeCaches clears LIFE_CACHE; nothing is re-exported. Pure, 0 GB.

import { EMPTY, BLACK, WHITE, FATE_NONE, FATE_ALIVE, FATE_DEAD, FATE_UNSETTLED, LIFE_NODES, playAt } from "/plan/go/life.js";

/** Enclosed-group answers, keyed by the eye space and the chains around it. */
export const LIFE_CACHE = new Map();
const LIFE_CACHE_CAP = 20000;

/** The letter for each cell value in a cache key. */
const CELL_LETTERS = "eXOD";

/**
 * Settle an enclosed group: `{ fate, killAt, liveAt }`, with killAt / liveAt the vital points.
 *
 * The group's chains have no liberty outside `space`, so every move that matters is inside it:
 * the attacker places, throws in and fills; the defender makes eyes or captures. The wall
 * around the group is taken as solid; a capturing race against a weak wall is not read.
 */
export function settleGroup(cells, geo, color, space, chainStones) {
  // The space, its contents, and which chain owns each router on its rim: the reading sees
  // nothing else. Called from readColor, so chainId still labels this color's chains.
  let key = "w";
  if (color === BLACK) {
    key = "b";
  }
  for (const point of space) {
    key += `${point}${CELL_LETTERS[cells[point]]}`;
    for (let j = 0; j < geo.neighbourCount[point]; j += 1) {
      const neighbour = geo.neighbours[point * 4 + j];
      if (cells[neighbour] === color) {
        key += `.${geo.chainPoints[geo.chainStart[geo.chainId[neighbour]]]}`;
      }
    }
  }
  for (const stone of chainStones) {
    key += `|${stone}`;
  }
  const cached = LIFE_CACHE.get(key);
  if (cached) {
    return cached;
  }

  let attacker = BLACK;
  if (color === BLACK) {
    attacker = WHITE;
  }
  // Which space points touch which, fixed for the whole search.
  geo.stamp += 1;
  const stamp = geo.stamp;
  for (let i = 0; i < space.length; i += 1) {
    geo.spaceMark[space[i]] = stamp;
    geo.spaceIndex[space[i]] = i;
  }
  const links = [];
  for (const point of space) {
    const linked = [];
    for (let j = 0; j < geo.neighbourCount[point]; j += 1) {
      const neighbour = geo.neighbours[point * 4 + j];
      if (geo.spaceMark[neighbour] === stamp) {
        linked.push(geo.spaceIndex[neighbour]);
      }
    }
    links.push(linked);
  }
  const search = {
    color,
    attacker,
    space,
    links,
    chainStones: chainStones,
    memo: new Map(),
    nodes: LIFE_NODES,
    move: -1,
  };
  const depth = 2 * space.length + 6;

  let result;
  const firstAnswer = lifeSearch(cells, geo, search, true, 0, depth, true);
  if (firstAnswer === 0) {
    result = { fate: FATE_ALIVE, killAt: -1, liveAt: -1 };
  } else if (firstAnswer === -1) {
    result = { fate: FATE_NONE, killAt: -1, liveAt: -1 };
  } else {
    const killAt = search.move;
    search.memo = new Map();
    search.nodes = LIFE_NODES;
    search.move = -1;
    const secondAnswer = lifeSearch(cells, geo, search, false, 0, depth, true);
    if (secondAnswer === 1) {
      result = { fate: FATE_DEAD, killAt, liveAt: -1 };
    } else {
      let liveAt = -1;
      if (secondAnswer === 0) {
        liveAt = search.move;
      }
      result = { fate: FATE_UNSETTLED, killAt, liveAt };
    }
  }
  if (LIFE_CACHE.size >= LIFE_CACHE_CAP) {
    LIFE_CACHE.clear();
  }
  LIFE_CACHE.set(key, result);
  return result;
}

/**
 * Minimax over the eye space. 1: the group comes off. 0: it stands. -1: out of budget.
 *
 * Two passes in a row end the read with the group standing: the attacker had nothing that
 * kills. The memo key is the space contents in base 4, the side to move and the pass count;
 * nothing outside the space changes during a line.
 */
function lifeSearch(cells, geo, search, attackerToMove, passes, depth, top) {
  const { color, attacker, space, chainStones: chainStones, memo } = search;
  for (const stone of chainStones) {
    if (cells[stone] !== color) {
      return 1;
    }
  }
  let key = 0;
  for (const point of space) {
    key = key * 4 + cells[point];
  }
  let moverPart = 0;
  if (attackerToMove) {
    moverPart = 2;
  }
  key = key * 4 + moverPart + passes;
  if (!top) {
    const seen = memo.get(key);
    if (seen !== undefined) {
      return seen;
    }
  }
  if (livesNow(cells, geo, search)) {
    memo.set(key, 0);
    return 0;
  }
  if (passes >= 2) {
    return 0;
  }
  if (depth <= 0) {
    return -1;
  }
  search.nodes -= 1;
  if (search.nodes < 0) {
    return -1;
  }

  let mover = color;
  let want = 0;
  if (attackerToMove) {
    mover = attacker;
    want = 1;
  }
  let unknown = false;
  for (const point of space) {
    if (cells[point] !== EMPTY) {
      continue;
    }
    const next = playAt(cells, geo, point, mover);
    if (!next) {
      continue;
    }
    const answer = lifeSearch(next, geo, search, !attackerToMove, 0, depth - 1, false);
    if (answer === want) {
      if (top) {
        search.move = point;
      }
      memo.set(key, want);
      return want;
    }
    if (answer === -1) {
      unknown = true;
    }
  }
  const passAnswer = lifeSearch(cells, geo, search, !attackerToMove, passes + 1, depth - 1, false);
  if (passAnswer === want) {
    memo.set(key, want);
    return want;
  }
  if (passAnswer === -1) {
    unknown = true;
  }
  let result = 1 - want;
  if (unknown) {
    result = -1;
  }
  memo.set(key, result);
  return result;
}

/**
 * Benson's test, local to the eye space: does every one of the group's chains have two vital
 * regions inside it? Chains and regions are few (a space of six points touches at most 24
 * routers), so they ride in bitmasks.
 */
function livesNow(cells, geo, search) {
  const { color, space, links, chainStones: chainStones } = search;
  geo.stamp += 1;
  const stamp = geo.stamp;
  const { neighbours: adj, neighbourCount: deg, scratchMark: tmpMark, scratchId: tmpId, queue } = geo;
  let chainCount = 0;
  for (const point of space) {
    for (let j = 0; j < deg[point]; j += 1) {
      const neighbour = adj[point * 4 + j];
      if (cells[neighbour] !== color || tmpMark[neighbour] === stamp) {
        continue;
      }
      if (chainCount >= 30) {
        return false;
      }
      // Flood the chain at this neighbour and label every stone with its chain number.
      let head = 0;
      let tail = 0;
      queue[tail] = neighbour;
      tail += 1;
      tmpMark[neighbour] = stamp;
      while (head < tail) {
        const stone = queue[head];
        head += 1;
        tmpId[stone] = chainCount;
        for (let side = 0; side < deg[stone]; side += 1) {
          const nextStone = adj[stone * 4 + side];
          if (cells[nextStone] === color && tmpMark[nextStone] !== stamp) {
            tmpMark[nextStone] = stamp;
            queue[tail] = nextStone;
            tail += 1;
          }
        }
      }
      chainCount += 1;
    }
  }
  if (chainCount === 0) {
    return false;
  }

  // Regions: the space's non-group points, joined through each other.
  const spaceSize = space.length;
  const regionOf = new Int8Array(spaceSize).fill(-1);
  const borderChains = [];
  const vitalChains = [];
  for (let i = 0; i < spaceSize; i += 1) {
    if (regionOf[i] !== -1 || cells[space[i]] === color) {
      continue;
    }
    const regionNumber = borderChains.length;
    let border = 0;
    let vital = -1;
    let empties = 0;
    const stack = [i];
    regionOf[i] = regionNumber;
    while (stack.length) {
      const spaceIndex = stack.pop();
      const point = space[spaceIndex];
      // Bit c is set when chain c touches this point.
      let touching = 0;
      for (let j = 0; j < deg[point]; j += 1) {
        const neighbour = adj[point * 4 + j];
        if (cells[neighbour] === color && tmpMark[neighbour] === stamp) {
          touching |= 1 << tmpId[neighbour];
        }
      }
      border |= touching;
      if (cells[point] === EMPTY) {
        empties += 1;
        vital &= touching;
      }
      for (const linkedIndex of links[spaceIndex]) {
        if (regionOf[linkedIndex] === -1 && cells[space[linkedIndex]] !== color) {
          regionOf[linkedIndex] = regionNumber;
          stack.push(linkedIndex);
        }
      }
    }
    borderChains.push(border);
    if (empties > 0) {
      vitalChains.push(vital);
    } else {
      vitalChains.push(0);
    }
  }

  // Drop chains with fewer than two vital regions whose border chains all still stand, until nothing changes.
  let alive = (1 << chainCount) - 1;
  while (true) {
    let healthyRegions = 0;
    for (let region = 0; region < borderChains.length; region += 1) {
      if ((borderChains[region] & alive) === borderChains[region]) {
        healthyRegions |= 1 << region;
      }
    }
    let stillAlive = alive;
    for (let chain = 0; chain < chainCount; chain += 1) {
      if (!(alive & (1 << chain))) {
        continue;
      }
      let vitalCount = 0;
      for (let region = 0; region < vitalChains.length; region += 1) {
        if (healthyRegions & (1 << region) && vitalChains[region] & (1 << chain)) {
          vitalCount += 1;
        }
      }
      if (vitalCount < 2) {
        stillAlive &= ~(1 << chain);
      }
    }
    if (stillAlive === alive) {
      break;
    }
    alive = stillAlive;
  }
  for (const stone of chainStones) {
    if (tmpMark[stone] !== stamp || !(alive & (1 << tmpId[stone]))) {
      return false;
    }
  }
  return true;
}
