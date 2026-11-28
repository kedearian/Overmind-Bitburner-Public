// plan/go/life-base.js: life and death, the ground floor: the colors, the FATE_* values and the read caps,
// the per-size geometry and scratch, liberties, a move with its captures, ladder footprints and the false eye.
// plan/go/life.js owns it and re-exports every name.
// Gotchas: imports nothing (board.js imports life.js, and the game refuses a cycle), so the color constants
// live here and board.js re-exports them: 0 empty, 1 black (X), 2 white (O), 3 offline (#). Pure, 0 GB.

export const EMPTY = 0;
export const BLACK = 1;
export const WHITE = 2;
export const DEAD = 3;

/** What a chain's reading says. NONE means "no proof either way": the liberty curve decides. */
export const FATE_NONE = 0;
/** Benson-alive, or an enclosed group that lives even if the attacker moves first. */
export const FATE_ALIVE = 1;
/** Taken even if its owner moves first: a lost ladder or a dead eye space. */
export const FATE_DEAD = 2;
/** Taken if the attacker moves first, saved if its owner does: a ladder that works. */
export const FATE_LADDER = 3;
/** An enclosed group where whoever moves first decides. */
export const FATE_UNSETTLED = 4;
/**
 * Walled in by enemy routers: no two eyes, little room, and no enemy neighbour it can outrun.
 * Not a proof, a smell: on recorded daemon games it flagged two thirds of our big groups five
 * moves before they came off, and about one in eighty that lived.
 */
export const FATE_SURROUNDED = 5;

/**
 * Board sizes and colors the surround read runs for: 19x19 and our own (black) groups only.
 * A harness may widen either array; call clearLifeCaches after, since the
 * per-board cache doesn't know the arrays moved.
 */
export const SURROUND_SIZES = [19];
export const SURROUND_COLORS = [BLACK];

/** The largest eye space the life search reads. Seven points and up is too big to kill. */
export const MAX_LIFE_SPACE = 6;
/** Board positions a single ladder read may visit, for readLadder and tacticalMoves. */
export const LADDER_NODES = 300;
/**
 * The same cap at a search leaf, where assessBoard runs hundreds of times a move. A clean
 * ladder costs about two positions a ply, so 60 reads one across a 13x13 board; a messy fight
 * that needs more comes back unknown and the liberty curve prices it.
 */
export const LEAF_LADDER_NODES = 40;
/** Board positions a single life search may visit, per side to move. */
export const LIFE_NODES = 600;

// ---------------------------------------------------------------------------
// Geometry and scratch, once per board size
// ---------------------------------------------------------------------------

export const GEOMETRY_BY_SIZE = new Map();

/** The stamp at which geometryFor() clears the marks and counts from zero again. */
const STAMP_RESET = 1e9;

/** Clear every mark compared against geo.stamp, then restart the count. */
function restartStamps(geo) {
  const allMarks = [geo.mark, geo.libertyMark, geo.scratchMark, geo.spaceMark, geo.surroundMark, geo.surroundChainMark, geo.surroundFoe, geo.surroundOpen];
  for (const marks of allMarks) {
    marks.fill(0);
  }
  geo.stamp = 0;
}

/** The four diagonal steps, as [row step, column step]. */
const DIAGONAL_STEPS = [
  [-1, -1],
  [-1, 1],
  [1, -1],
  [1, 1],
];

/**
 * Neighbour and diagonal tables for one size, plus the scratch every reader shares.
 *
 * Nothing here is reentrant across a flood: each flood finishes before the next starts, and a
 * reader copies what it needs out of `queue` / `libs` before it recurses.
 *
 * Every reader starts its visits from `++g.stamp`, and the table lives as long as the lobe. Past
 * 2^31 an Int32Array mark never matches the stamp, so a caller that asks for the table at the
 * start of its work gets the stamp back near zero once it passes STAMP_RESET. One search uses
 * far fewer stamps than the room left above that.
 */
export function geometryFor(size) {
  const existing = GEOMETRY_BY_SIZE.get(size);
  if (existing) {
    if (existing.stamp > STAMP_RESET) {
      restartStamps(existing);
    }
    return existing;
  }
  const pointCount = size * size;
  const adj = new Int32Array(pointCount * 4);
  const deg = new Uint8Array(pointCount);
  const diag = new Int32Array(pointCount * 4);
  const diagDeg = new Uint8Array(pointCount);
  for (let row = 0; row < size; row += 1) {
    for (let column = 0; column < size; column += 1) {
      const point = row * size + column;
      let neighbourCount = 0;
      if (row > 0) {
        adj[point * 4 + neighbourCount] = point - size;
        neighbourCount += 1;
      }
      if (row < size - 1) {
        adj[point * 4 + neighbourCount] = point + size;
        neighbourCount += 1;
      }
      if (column > 0) {
        adj[point * 4 + neighbourCount] = point - 1;
        neighbourCount += 1;
      }
      if (column < size - 1) {
        adj[point * 4 + neighbourCount] = point + 1;
        neighbourCount += 1;
      }
      deg[point] = neighbourCount;
      let diagonalCount = 0;
      for (const [rowStep, columnStep] of DIAGONAL_STEPS) {
        const nextRow = row + rowStep;
        const nextColumn = column + columnStep;
        if (nextRow >= 0 && nextColumn >= 0 && nextRow < size && nextColumn < size) {
          diag[point * 4 + diagonalCount] = nextRow * size + nextColumn;
          diagonalCount += 1;
        }
      }
      diagDeg[point] = diagonalCount;
    }
  }
  const geo = {
    size,
    pointCount: pointCount,
    neighbours: adj,
    neighbourCount: deg,
    diagonals: diag,
    diagonalCount: diagDeg,
    stamp: 0,
    mark: new Int32Array(pointCount),
    libertyMark: new Int32Array(pointCount),
    queue: new Int32Array(pointCount),
    libertyPoints: new Int32Array(pointCount),
    tail: 0,
    // What putStone and areaScore leave behind.
    libertiesAfter: 0,
    ko: -1,
    black: 0,
    white: 0,
    // Whole-board analysis, one color at a time.
    chainId: new Int32Array(pointCount),
    regionId: new Int32Array(pointCount),
    chainStart: new Int32Array(pointCount + 1),
    chainPoints: new Int32Array(pointCount),
    chainLiberties: new Int32Array(pointCount),
    chainOuter: new Uint8Array(pointCount),
    chainAlive: new Uint8Array(pointCount),
    chainGroup: new Int32Array(pointCount),
    chainPair: new Int32Array(pointCount + 1),
    regionStart: new Int32Array(pointCount + 1),
    regionPoints: new Int32Array(pointCount),
    regionEmpty: new Int32Array(pointCount),
    regionOk: new Uint8Array(pointCount),
    regionSeen: new Int32Array(pointCount),
    regionBorderStart: new Int32Array(pointCount + 1),
    regionBorder: new Int32Array(pointCount * 4),
    pairChain: new Int32Array(pointCount * 4),
    pairRegion: new Int32Array(pointCount * 4),
    pairVital: new Uint8Array(pointCount * 4),
    // The life search's own labels, so it can run inside an analysis.
    scratchMark: new Int32Array(pointCount),
    scratchId: new Int32Array(pointCount),
    spaceMark: new Int32Array(pointCount),
    spaceIndex: new Int32Array(pointCount),
    // The surround read's space, group and marks.
    surroundMark: new Int32Array(pointCount),
    surroundList: new Int32Array(pointCount),
    surroundChains: new Int32Array(pointCount),
    surroundChainMark: new Int32Array(pointCount),
    surroundOpen: new Int32Array(pointCount),
    surroundFoe: new Int32Array(pointCount),
    // Ladder footprints: every point a read looked at, for the cache in ladderFate.
    track: false,
    touchStamp: 0,
    touchMark: new Int32Array(pointCount),
    touched: new Int32Array(pointCount),
    touchCount: 0,
    ladderCache: new Array(pointCount).fill(null),
  };
  GEOMETRY_BY_SIZE.set(size, geo);
  return geo;
}

/**
 * Distinct liberties of the chain at `start`, stopping once `limit` are found.
 *
 * The liberties land in `g.libs`. When the count comes back under `limit` the flood ran to
 * the end, so `g.queue[0..g.tail)` holds every stone of the chain.
 */
export function libertiesUpTo(cells, geo, start, limit) {
  const color = cells[start];
  geo.stamp += 1;
  const stamp = geo.stamp;
  const track = geo.track;
  if (track) {
    markTouched(geo, start);
  }
  const { neighbours: adj, neighbourCount: deg, mark, libertyMark: libMark, queue, libertyPoints: libs } = geo;
  let head = 0;
  let tail = 0;
  let count = 0;
  queue[tail] = start;
  tail += 1;
  mark[start] = stamp;
  while (head < tail) {
    const stone = queue[head];
    head += 1;
    const base = stone * 4;
    for (let j = 0; j < deg[stone]; j += 1) {
      const neighbour = adj[base + j];
      const neighbourValue = cells[neighbour];
      if (track) {
        markTouched(geo, neighbour);
      }
      if (neighbourValue === EMPTY) {
        if (libMark[neighbour] !== stamp) {
          libMark[neighbour] = stamp;
          libs[count] = neighbour;
          count += 1;
          if (count >= limit) {
            geo.tail = -1;
            return count;
          }
        }
      } else if (neighbourValue === color && mark[neighbour] !== stamp) {
        mark[neighbour] = stamp;
        queue[tail] = neighbour;
        tail += 1;
      }
    }
  }
  geo.tail = tail;
  return count;
}

/**
 * Put a router down in place. Enemy chains left with no liberty come off first, then a move
 * that took nothing and has no liberty is suicide, the order findAllCapturedChains uses.
 * Captures are local: only a chain touching the new router can lose its last liberty.
 *
 * Answers the routers captured, or -1 for an occupied point or suicide (cells untouched).
 * Leaves the new chain's liberties, counted up to two, in g.libsAfter, and the simple-ko
 * point in g.ko. No repeat test: callers check the history where it matters.
 */
export function putStone(cells, geo, point, color) {
  if (cells[point] !== EMPTY) {
    return -1;
  }
  cells[point] = color;
  let enemy = BLACK;
  if (color === BLACK) {
    enemy = WHITE;
  }
  let captured = 0;
  let capturedAt = -1;
  const base = point * 4;
  if (geo.track) {
    markTouched(geo, point);
  }
  for (let j = 0; j < geo.neighbourCount[point]; j += 1) {
    const neighbour = geo.neighbours[base + j];
    if (geo.track) {
      markTouched(geo, neighbour);
    }
    if (cells[neighbour] === enemy && libertiesUpTo(cells, geo, neighbour, 1) === 0) {
      for (let i = 0; i < geo.tail; i += 1) {
        cells[geo.queue[i]] = EMPTY;
      }
      captured += geo.tail;
      capturedAt = neighbour;
    }
  }
  const liberties = libertiesUpTo(cells, geo, point, 2);
  if (captured === 0 && liberties === 0) {
    cells[point] = EMPTY;
    return -1;
  }
  geo.libertiesAfter = liberties;
  if (captured === 1 && geo.tail === 1 && liberties === 1) {
    geo.ko = capturedAt;
  } else {
    geo.ko = -1;
  }
  return captured;
}

/** The cells after `color` plays at `point`, or null for an occupied point or suicide. */
export function playAt(cells, geo, point, color) {
  if (cells[point] !== EMPTY) {
    return null;
  }
  const next = cells.slice();
  if (putStone(next, geo, point, color) < 0) {
    return null;
  }
  return next;
}

/** A one-point eye of `color`: an empty point whose every neighbour is that color or offline, one at least that color. */
export function isOnePointEye(cells, geo, point, color) {
  if (cells[point] !== EMPTY) {
    return false;
  }
  const base = point * 4;
  let own = 0;
  for (let j = 0; j < geo.neighbourCount[point]; j += 1) {
    const neighbourValue = cells[geo.neighbours[base + j]];
    if (neighbourValue === color) {
      own += 1;
    } else if (neighbourValue !== DEAD) {
      return false;
    }
  }
  return own > 0;
}

/**
 * getScore: routers plus empty regions only one color borders. A region bigger than
 * size^2 - 3 is nobody's (checkTerritoryOwnership). Offline nodes neither join a region
 * nor own one. Leaves the sums (black without komi, white without komi) in g.black, g.white.
 */
export function areaScore(cells, geo) {
  const pointCount = geo.pointCount;
  const regionCap = pointCount - 3;
  let black = 0;
  let white = 0;
  // Never called inside another reader's visits, so it may restart the stamp itself.
  if (geo.stamp > STAMP_RESET) {
    restartStamps(geo);
  }
  geo.stamp += 1;
  const stamp = geo.stamp;
  const { neighbours: adj, neighbourCount: deg, mark, queue } = geo;
  for (let i = 0; i < pointCount; i += 1) {
    const value = cells[i];
    if (value === BLACK) {
      black += 1;
    } else if (value === WHITE) {
      white += 1;
    } else if (value === EMPTY && mark[i] !== stamp) {
      let regionSize = 0;
      queue[regionSize] = i;
      regionSize += 1;
      mark[i] = stamp;
      let touchesBlack = false;
      let touchesWhite = false;
      for (let head = 0; head < regionSize; head += 1) {
        const point = queue[head];
        const base = point * 4;
        for (let j = 0; j < deg[point]; j += 1) {
          const neighbour = adj[base + j];
          const neighbourValue = cells[neighbour];
          if (neighbourValue === EMPTY) {
            if (mark[neighbour] !== stamp) {
              mark[neighbour] = stamp;
              queue[regionSize] = neighbour;
              regionSize += 1;
            }
          } else if (neighbourValue === BLACK) {
            touchesBlack = true;
          } else if (neighbourValue === WHITE) {
            touchesWhite = true;
          }
        }
      }
      if (regionSize > regionCap) {
        continue;
      }
      if (touchesBlack && !touchesWhite) {
        black += regionSize;
      } else if (touchesWhite && !touchesBlack) {
        white += regionSize;
      }
    }
  }
  geo.black = black;
  geo.white = white;
}

/** The game's character for each cell value, as boardKey in plan/go/board.js writes it. */
const KEY_CODES = [46, 88, 79, 35];

/** FNV-1a over a board's key string, without building the string. */
export function hashCells(cells) {
  let hash = 2166136261;
  for (let i = 0; i < cells.length; i += 1) {
    hash = Math.imul(hash ^ KEY_CODES[cells[i]], 16777619);
  }
  // Read the 32 bits as an unsigned number.
  return hash >>> 0;
}

/** Note a point a ladder read looked at. */
export function markTouched(geo, point) {
  if (geo.touchMark[point] !== geo.touchStamp) {
    geo.touchMark[point] = geo.touchStamp;
    geo.touched[geo.touchCount] = point;
    geo.touchCount += 1;
  }
}

/** Empty points next to `point`, not counting `skip`. */
export function emptyPointsBeside(cells, geo, point, skip) {
  let count = 0;
  const base = point * 4;
  if (geo.track) {
    markTouched(geo, point);
  }
  for (let j = 0; j < geo.neighbourCount[point]; j += 1) {
    const neighbour = geo.neighbours[base + j];
    if (geo.track) {
      markTouched(geo, neighbour);
    }
    if (neighbour !== skip && cells[neighbour] === EMPTY) {
      count += 1;
    }
  }
  return count;
}

// ---------------------------------------------------------------------------
// False eyes
// ---------------------------------------------------------------------------

/**
 * Is this eye point of `color` a false eye, by the diagonal rule?
 *
 * In the middle of the board an eye with two enemy routers on its four diagonals is false:
 * the enemy can cut through it, and the "eye" fills in as a connection. On the edge or in the
 * corner there are fewer diagonals, so one enemy router is enough. An offline node counts as
 * the edge, since nobody can ever play there.
 *
 * The standard refinement (an enemy diagonal that is itself capturable doesn't count) is left
 * out: Benson and the life search catch the groups that matter.
 */
export function isFalseEye(cells, size, index, color) {
  // The surround read calls this in the middle of its visits, so it must not restart the stamp.
  let geo = GEOMETRY_BY_SIZE.get(size);
  if (!geo) {
    geo = geometryFor(size);
  }
  let other = BLACK;
  if (color === BLACK) {
    other = WHITE;
  }
  let playable = 0;
  let enemy = 0;
  const base = index * 4;
  for (let j = 0; j < geo.diagonalCount[index]; j += 1) {
    const diagonalValue = cells[geo.diagonals[base + j]];
    if (diagonalValue === DEAD) {
      continue;
    }
    playable += 1;
    if (diagonalValue === other) {
      enemy += 1;
    }
  }
  if (playable === 4) {
    return enemy >= 2;
  }
  return enemy >= 1;
}
