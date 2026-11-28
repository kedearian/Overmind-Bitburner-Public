// plan/go/life-fate.js: life and death, part 2: a FATE_* per chain.
// Benson's algorithm, small eye-space search, ladder fates; lifeOf feeds assessBoard's risk,
// tacticalMoves feeds the search's root candidates. Built on plan/go/life.js.
// Gotchas: lifeOf runs at every search leaf, so every read is capped and cached (eye spaces
// across boards, fates per board by hash); clearLifeCaches resets them for timing. Pure, 0 GB.

import { EMPTY, BLACK, WHITE, DEAD, FATE_NONE, FATE_ALIVE, FATE_UNSETTLED, SURROUND_SIZES, SURROUND_COLORS, MAX_LIFE_SPACE,
  LADDER_NODES, GEOMETRY_BY_SIZE, geometryFor, libertiesUpTo, playAt, chaseLadder, ladderDepth, readSurround, ladderFate } from "/plan/go/life.js";
import { LIFE_CACHE, settleGroup } from "/plan/go/life-search.js"; // the enclosed group's search
import { hashCells } from "/plan/go/life-base.js";

// ---------------------------------------------------------------------------
// The whole board
// ---------------------------------------------------------------------------

/**
 * Read one color's chains: Benson first, then enclosed groups, then ladders on what's left,
 * then (with `surround`) the surround read on what's still blank.
 *
 * Writes a FATE_* into `fate` for every router of `color`. With `found`, pushes one entry per
 * enclosed group and per ladder read, for tacticalMoves.
 */
function readColor(cells, grid, color, fate, found, surround = false) {
  const {
    pointCount: pointCount,
    neighbours: adj,
    neighbourCount: deg,
    chainId,
    regionId,
    chainStart: cStart,
    chainPoints: cList,
    chainLiberties: cLibs,
    chainOuter: cOuter,
    chainAlive: cAlive,
    chainGroup: cGroup,
    chainPair: cPair,
  } = grid;
  const {
    regionStart: rStart,
    regionPoints: rList,
    regionEmpty: rEmpty,
    regionOk: rOk,
    regionSeen: rSeen,
    regionBorderStart: rBorderStart,
    regionBorder: rBorder,
    pairChain: pairC,
    pairRegion: pairR,
    pairVital,
  } = grid;

  // Chains of this color, stones listed chain by chain.
  chainId.fill(-1);
  let chains = 0;
  let listed = 0;
  for (let i = 0; i < pointCount; i += 1) {
    if (cells[i] !== color || chainId[i] !== -1) {
      continue;
    }
    const chain = chains;
    chains += 1;
    cStart[chain] = listed;
    let head = listed;
    cList[listed] = i;
    listed += 1;
    chainId[i] = chain;
    grid.stamp += 1;
    const stamp = grid.stamp;
    let libs = 0;
    while (head < listed) {
      const point = cList[head];
      head += 1;
      for (let j = 0; j < deg[point]; j += 1) {
        const neighbour = adj[point * 4 + j];
        const neighbourColor = cells[neighbour];
        if (neighbourColor === EMPTY) {
          if (grid.libertyMark[neighbour] !== stamp) {
            grid.libertyMark[neighbour] = stamp;
            libs += 1;
          }
        } else if (neighbourColor === color && chainId[neighbour] === -1) {
          chainId[neighbour] = chain;
          cList[listed] = neighbour;
          listed += 1;
        }
      }
    }
    cLibs[chain] = libs;
  }
  cStart[chains] = listed;
  if (!chains) {
    return;
  }

  // Regions: maximal runs of points that are not this color. Offline nodes are walls.
  regionId.fill(-1);
  let regions = 0;
  let filled = 0;
  for (let i = 0; i < pointCount; i += 1) {
    const pointColor = cells[i];
    if (pointColor === color || pointColor === DEAD || regionId[i] !== -1) {
      continue;
    }
    const region = regions;
    regions += 1;
    rStart[region] = filled;
    let head = filled;
    rList[filled] = i;
    filled += 1;
    regionId[i] = region;
    let empties = 0;
    while (head < filled) {
      const point = rList[head];
      head += 1;
      if (cells[point] === EMPTY) {
        empties += 1;
      }
      for (let j = 0; j < deg[point]; j += 1) {
        const neighbour = adj[point * 4 + j];
        const neighbourColor = cells[neighbour];
        if (neighbourColor !== color && neighbourColor !== DEAD && regionId[neighbour] === -1) {
          regionId[neighbour] = region;
          rList[filled] = neighbour;
          filled += 1;
        }
      }
    }
    rEmpty[region] = empties;
  }
  rStart[regions] = filled;

  // Chain-region pairs, chain by chain. An empty neighbour in a big region is a liberty
  // outside any eye space.
  let pairs = 0;
  rSeen.fill(-1, 0, regions);
  for (let chain = 0; chain < chains; chain += 1) {
    cPair[chain] = pairs;
    cOuter[chain] = 0;
    for (let index = cStart[chain]; index < cStart[chain + 1]; index += 1) {
      const point = cList[index];
      for (let j = 0; j < deg[point]; j += 1) {
        const neighbour = adj[point * 4 + j];
        const region = regionId[neighbour];
        if (region < 0) {
          continue;
        }
        if (cells[neighbour] === EMPTY && rStart[region + 1] - rStart[region] > MAX_LIFE_SPACE) {
          cOuter[chain] = 1;
        }
        if (rSeen[region] === chain) {
          continue;
        }
        rSeen[region] = chain;
        pairC[pairs] = chain;
        pairR[pairs] = region;
        pairs += 1;
      }
    }
  }
  cPair[chains] = pairs;

  // Region -> chains around it, and which pairs are vital: every empty point of the region is
  // a liberty of the chain. A region with more empty points than the chain has liberties can't be.
  rBorderStart.fill(0, 0, regions + 1);
  for (let pair = 0; pair < pairs; pair += 1) {
    rBorderStart[pairR[pair] + 1] += 1;
  }
  for (let region = 0; region < regions; region += 1) {
    rBorderStart[region + 1] += rBorderStart[region];
  }
  const nextBorderSlot = rSeen;
  for (let region = 0; region < regions; region += 1) {
    nextBorderSlot[region] = rBorderStart[region];
  }
  let anyVital = false;
  for (let pair = 0; pair < pairs; pair += 1) {
    const chain = pairC[pair];
    const region = pairR[pair];
    rBorder[nextBorderSlot[region]] = chain;
    nextBorderSlot[region] += 1;
    let isVital = rEmpty[region] > 0 && rEmpty[region] <= cLibs[chain];
    for (let index = rStart[region]; isVital && index < rStart[region + 1]; index += 1) {
      const point = rList[index];
      if (cells[point] !== EMPTY) {
        continue;
      }
      let touches = false;
      for (let j = 0; j < deg[point]; j += 1) {
        if (chainId[adj[point * 4 + j]] === chain && cells[adj[point * 4 + j]] === color) {
          touches = true;
          break;
        }
      }
      isVital = touches;
    }
    if (isVital) {
      pairVital[pair] = 1;
    } else {
      pairVital[pair] = 0;
    }
    if (isVital) {
      anyVital = true;
    }
  }

  // Benson: drop every chain with fewer than two vital regions whose borders are all still
  // standing, until nothing drops. What's left can't be captured by any sequence of moves.
  cAlive.fill(0, 0, chains);
  if (anyVital) {
    for (let chain = 0; chain < chains; chain += 1) {
      let count = 0;
      for (let pair = cPair[chain]; pair < cPair[chain + 1]; pair += 1) {
        count += pairVital[pair];
      }
      if (count >= 2) {
        cAlive[chain] = 1;
      } else {
        cAlive[chain] = 0;
      }
    }
    for (;;) {
      for (let region = 0; region < regions; region += 1) {
        let bordersStand = 1;
        for (let index = rBorderStart[region]; index < rBorderStart[region + 1]; index += 1) {
          if (!cAlive[rBorder[index]]) {
            bordersStand = 0;
            break;
          }
        }
        rOk[region] = bordersStand;
      }
      let changed = false;
      for (let chain = 0; chain < chains; chain += 1) {
        if (!cAlive[chain]) {
          continue;
        }
        let count = 0;
        for (let pair = cPair[chain]; pair < cPair[chain + 1]; pair += 1) {
          if (pairVital[pair] && rOk[pairR[pair]]) {
            count += 1;
          }
        }
        if (count < 2) {
          cAlive[chain] = 0;
          changed = true;
        }
      }
      if (!changed) {
        break;
      }
    }
  }

  function setFate(chain, value) {
    for (let index = cStart[chain]; index < cStart[chain + 1]; index += 1) {
      fate[cList[index]] = value;
    }
  }
  for (let chain = 0; chain < chains; chain += 1) {
    let chainFate = FATE_NONE;
    if (cAlive[chain]) {
      chainFate = FATE_ALIVE;
    }
    setFate(chain, chainFate);
  }

  // Enclosed groups: chains joined through small regions, with no liberty outside them.
  cGroup.fill(-1, 0, chains);
  let groupNo = 0;
  for (let startChain = 0; startChain < chains; startChain += 1) {
    if (cAlive[startChain] || cGroup[startChain] !== -1 || cOuter[startChain]) {
      continue;
    }
    const groupId = groupNo;
    groupNo += 1;
    const members = [startChain];
    const groupRegions = [];
    cGroup[startChain] = groupId;
    let spaceSize = 0;
    let sealed = true;
    for (let memberIndex = 0; memberIndex < members.length; memberIndex += 1) {
      const chain = members[memberIndex];
      if (cOuter[chain] || cAlive[chain]) {
        sealed = false;
      }
      for (let pair = cPair[chain]; pair < cPair[chain + 1]; pair += 1) {
        const region = pairR[pair];
        const big = rStart[region + 1] - rStart[region] > MAX_LIFE_SPACE;
        if (big || groupRegions.includes(region)) {
          continue;
        }
        groupRegions.push(region);
        spaceSize += rStart[region + 1] - rStart[region];
        for (let index = rBorderStart[region]; index < rBorderStart[region + 1]; index += 1) {
          const borderChain = rBorder[index];
          if (cGroup[borderChain] === -1) {
            cGroup[borderChain] = groupId;
            members.push(borderChain);
          }
        }
      }
    }
    if (!sealed || spaceSize === 0 || spaceSize > MAX_LIFE_SPACE) {
      // Mark the members as read-and-open, so the ladder pass still gets them.
      for (const chain of members) {
        cGroup[chain] = -2 - chain;
      }
      continue;
    }
    const space = [];
    for (const region of groupRegions) {
      for (let index = rStart[region]; index < rStart[region + 1]; index += 1) {
        space.push(rList[index]);
      }
    }
    const reps = members.map((chain) => cList[cStart[chain]]);
    const settled = settleGroup(cells, grid, color, space, reps);
    for (const chain of members) {
      setFate(chain, settled.fate);
    }
    if (found) {
      let stones = 0;
      for (const chain of members) {
        stones = stones + cStart[chain + 1] - cStart[chain];
      }
      found.push({
        fate: settled.fate,
        killAt: settled.killAt,
        liveAt: settled.liveAt,
        chainStones: reps,
        stones,
      });
    }
  }

  // Ladders on the rest: two liberties and no proof yet. A chain already in atari is priced
  // at full risk by the curve, so it's read only for tacticalMoves.
  for (let chain = 0; chain < chains; chain += 1) {
    if (cAlive[chain] || cGroup[chain] >= 0 || fate[cList[cStart[chain]]] !== FATE_NONE) {
      continue;
    }
    if (cLibs[chain] !== 2) {
      continue;
    }
    const chainPoint = cList[cStart[chain]];
    const verdict = ladderFate(cells, grid, chainPoint);
    if (verdict !== FATE_NONE) {
      setFate(chain, verdict);
    }
  }

  // Surround after ladders: a ladder read says who must move and where, which is sharper than
  // "walled in", so it keeps its chains and the surround read only fills what both left blank.
  if (surround && SURROUND_SIZES.includes(grid.size) && SURROUND_COLORS.includes(color)) {
    readSurround(cells, grid, color, fate, chains);
  }
}

/** Per-board answers, so a board read twice is read once. Checked by a hash: boards get reused. */
let FATE_CACHE = new WeakMap();

/** Forget every cached reading: ladder footprints, eye spaces, per-board fates. For timing. */
export function clearLifeCaches() {
  FATE_CACHE = new WeakMap();
  LIFE_CACHE.clear();
  for (const grid of GEOMETRY_BY_SIZE.values()) {
    grid.ladderCache.fill(null);
  }
}

/**
 * A FATE_* for every router on the board, both colors.
 *
 * This runs at every search leaf, so it stays cheap: Benson and the group scan are linear, the
 * life search is cached by eye space across boards, a ladder read stops at the first
 * extension that reaches three liberties, and a surround flood stops at SURROUND_SPACE points.
 * Only lifeOf runs the surround read: readLife, bensonAlive and tacticalMoves never look at it.
 */
export function lifeOf(board) {
  const { size, cells } = board;
  const hash = hashCells(cells);
  const kept = FATE_CACHE.get(cells);
  if (kept && kept.hash === hash) {
    return kept.fate;
  }
  const grid = geometryFor(size);
  const fate = new Uint8Array(size * size);
  readColor(cells, grid, BLACK, fate, null, true);
  readColor(cells, grid, WHITE, fate, null, true);
  FATE_CACHE.set(cells, { hash, fate });
  return fate;
}

/**
 * Benson-alive routers of one color: 1 where no sequence of moves can take the chain.
 * The same pass lifeOf runs, without the searches on top.
 */
export function bensonAlive(board, color) {
  const { size, cells } = board;
  const grid = geometryFor(size);
  const fate = new Uint8Array(size * size);
  readColor(cells, grid, color, fate, null);
  const alive = new Uint8Array(size * size);
  for (let i = 0; i < alive.length; i += 1) {
    if (cells[i] === color && grid.chainAlive[grid.chainId[i]]) {
      alive[i] = 1;
    }
  }
  return alive;
}

/**
 * What the life search says about the enclosed group at (pointX, pointY): `{ fate, killAt, liveAt }`, the
 * vital points as `{ x, y }` or null. `fate` is FATE_NONE when the group isn't enclosed in a
 * small eye space, or the search ran out of nodes.
 */
export function readLife(board, pointX, pointY) {
  const { size, cells } = board;
  const color = cells[pointX * size + pointY];
  const none = { fate: FATE_NONE, killAt: null, liveAt: null };
  if (color !== BLACK && color !== WHITE) {
    return none;
  }
  const grid = geometryFor(size);
  const fate = new Uint8Array(size * size);
  const found = [];
  readColor(cells, grid, color, fate, found);
  const chain = grid.chainId[pointX * size + pointY];
  const chainPoint = grid.chainPoints[grid.chainStart[chain]];
  const group = found.find((entry) => entry.chainStones.includes(chainPoint));
  if (!group) {
    let pointFate = FATE_NONE;
    if (fate[pointX * size + pointY] === FATE_ALIVE) {
      pointFate = FATE_ALIVE;
    }
    return { ...none, fate: pointFate };
  }
  function pointOf(i) {
    if (i >= 0) {
      return { x: Math.floor(i / size), y: i % size };
    }
    return null;
  }
  return { fate: group.fate, killAt: pointOf(group.killAt), liveAt: pointOf(group.liveAt) };
}

// ---------------------------------------------------------------------------
// Moves for the search
// ---------------------------------------------------------------------------

/**
 * Moves that decide a fight, for `color` to play now.
 *
 * Each entry is `{ x, y, kind, stones }`, where `stones` is how many routers the move wins or
 * saves:
 *   capture  takes an enemy chain in atari
 *   ladder   starts a ladder that takes an enemy chain with two liberties
 *   escape   saves one of our chains that would fall to a ladder or a capture
 *   kill     the vital point of an unsettled enemy group
 *   live     the vital point of an unsettled group of ours
 * Sorted by `stones`, largest first, one entry per point (the bigger reason wins).
 *
 * Only suicide is checked, not ko: the caller filters by getValidMoves before playing one.
 * Meant as extra candidates for the search, since a width-capped search ranks moves by the
 * fast judgement and a ladder's first move rarely looks good there.
 */
export function tacticalMoves(board, color) {
  const { size, cells } = board;
  const grid = geometryFor(size);
  let enemy = BLACK;
  if (color === BLACK) {
    enemy = WHITE;
  }
  const best = new Map();
  function offer(i, kind, stones) {
    if (i < 0 || cells[i] !== EMPTY) {
      return;
    }
    const had = best.get(i);
    if (had && had.stones >= stones) {
      return;
    }
    if (!playAt(cells, grid, i, color)) {
      return;
    }
    best.set(i, {
      x: Math.floor(i / size),
      y: i % size,
      kind,
      stones,
    });
  }

  // Chains in reach of a ladder, both colors.
  const seen = new Uint8Array(size * size);
  for (let i = 0; i < size * size; i += 1) {
    const owner = cells[i];
    if ((owner !== BLACK && owner !== WHITE) || seen[i]) {
      continue;
    }
    const libs = libertiesUpTo(cells, grid, i, 3);
    if (libs >= 3) {
      seen[i] = 1;
      continue;
    }
    // Visit each chain once: libs < 3 means the queue holds all of it.
    for (let index = 0; index < grid.tail; index += 1) {
      seen[grid.queue[index]] = 1;
    }
    const stones = grid.tail;
    if (owner === enemy) {
      const attack = { nodes: LADDER_NODES, move: -1 };
      let kind = "ladder";
      if (libs === 1) {
        kind = "capture";
      }
      if (chaseLadder(cells, grid, i, owner, true, ladderDepth(size), attack, true) === 1) {
        offer(attack.move, kind, stones);
      }
    } else {
      const threat = { nodes: LADDER_NODES, move: -1 };
      if (chaseLadder(cells, grid, i, owner, true, ladderDepth(size), threat, false) !== 1) {
        continue;
      }
      const save = { nodes: LADDER_NODES, move: -1 };
      if (chaseLadder(cells, grid, i, owner, false, ladderDepth(size), save, true) === 0) {
        offer(save.move, "escape", stones);
      }
    }
  }

  // Unsettled enclosed groups: take the vital point first.
  for (const side of [enemy, color]) {
    const fate = new Uint8Array(size * size);
    const found = [];
    readColor(cells, grid, side, fate, found);
    for (const group of found) {
      if (group.fate !== FATE_UNSETTLED) {
        continue;
      }
      if (side === enemy) {
        offer(group.killAt, "kill", group.stones);
      }
      else {
        offer(group.liveAt, "live", group.stones);
      }
    }
  }

  return [...best.values()].sort((first, second) => second.stones - first.stones);
}
