// plan/go/assess-regions.js: where goAI.ts won't go, priced for black.
// protectedRegions masks the points the AI never plays; blackCredit turns safe walls and
// miai eyes into risk credit for assessBoard. Map their defences before we commit a thread.
// Gotchas: `credit` is in risk units, never added to the estimate; buffers are shared per
// board size and stamped, so nothing here is reentrant. Pure, 0 GB.

import { EMPTY, BLACK, WHITE, DEAD, riskOf } from "/plan/go/board.js";
import { geometryFor, isOnePointEye } from "/plan/go/life-base.js";

/**
 * What the evaluation credits black for holes in goAI.ts's reading. Both are shares of the
 * risk penalty assessBoard charges a chain, handed back:
 *
 *   wall   a chain the AI can never touch (see protectedRegions): 1 cancels its risk.
 *   miai   a one-eyed chain with two ways to make the second eye. getEyeBlockingMove only
 *          blocks when exactly one move makes the eye, so two is a promise it never breaks.
 *          Other moves can still land there by accident, hence half.
 *
 * Mutable on purpose: tests set them to 0 to measure the credit.
 */
export const EXPLOIT_WEIGHTS = { wall: 1, miai: 0.5 };

/** Buffers for protectedRegions and blackCredit, one set per board size. */
let ruleScratch = null;

function ruleBuffers(size) {
  if (ruleScratch && ruleScratch.size === size) {
    return ruleScratch;
  }
  const pointCount = size * size;
  ruleScratch = {
    size,
    region: new Int32Array(pointCount),
    group: new Int32Array(pointCount),
    queue: new Int32Array(pointCount),
    mark: new Int32Array(pointCount),
    stamp: 0,
    // Per region id (1-based): point count, bit 1 black border, bit 2 white border, bit 4 open.
    regionSize: new Int32Array(pointCount + 1),
    regionFlags: new Uint8Array(pointCount + 1),
    // Per black chain id (1-based).
    exposed: new Uint8Array(pointCount + 1),
    safe: new Uint8Array(pointCount + 1),
  };
  return ruleScratch;
}

/**
 * A fresh visit stamp. These buffers live as long as the lobe, days of searching, so the
 * counter wraps before Int32Array would: past that a stamp never matches and a walk never ends.
 */
function nextStamp(buffers) {
  if (buffers.stamp >= 1e9) {
    buffers.mark.fill(0);
    buffers.stamp = 0;
  }
  buffers.stamp += 1;
  return buffers.stamp;
}

/**
 * Empty areas goAI.ts will not play in, as a mask: 1 on every point it skips.
 *
 * findDisputedTerritory (src/Go/boardAnalysis/controlledTerritory.ts) drops every empty
 * area that only black routers border and that is no bigger than
 * `min(live nodes * 0.4, 11)` (getAllPotentialEyes). It lets a move back in on one
 * condition: a border chain with 4 liberties or fewer, touching a white router, whose
 * liberties ALL sit inside that one area. Every move type draws from that filtered list
 * except getCornerMove, which wants a 3x3 corner box with 7+ live nodes and no router at
 * all, so an empty box inside our wall still gets invaded.
 *
 * Conservative on the exception: one attackable chain opens the whole area here, where the
 * AI would only play that chain's liberties.
 *
 * Returns the buffers: `region[i]` is the area id + 1 of an empty point, and
 * `regionFlags[id] & 8` marks a protected area. Callers copy what they keep.
 */
export function protectedRegions(cells, size) {
  const pointCount = size * size;
  const buffers = ruleBuffers(size);
  const { region, group, queue, regionSize, regionFlags } = buffers;
  const { neighbours: adj, neighbourCount: deg } = geometryFor(size);
  region.fill(0);
  group.fill(0);

  let live = 0;
  for (let i = 0; i < pointCount; i += 1) {
    if (cells[i] !== DEAD) {
      live += 1;
    }
  }
  const maxSize = Math.min(live * 0.4, 11);

  // Empty areas, and who borders each.
  let regions = 0;
  for (let i = 0; i < pointCount; i += 1) {
    if (cells[i] !== EMPTY || region[i]) {
      continue;
    }
    regions += 1;
    const id = regions;
    let head = 0;
    let tail = 0;
    queue[tail] = i;
    tail += 1;
    region[i] = id;
    let flags = 0;
    while (head < tail) {
      const point = queue[head];
      head += 1;
      const firstNeighbour = point * 4;
      for (let side = 0; side < deg[point]; side += 1) {
        const neighbour = adj[firstNeighbour + side];
        const value = cells[neighbour];
        if (value === EMPTY) {
          if (!region[neighbour]) {
            region[neighbour] = id;
            queue[tail] = neighbour;
            tail += 1;
          }
        } else if (value === BLACK) {
          flags |= 1;
        } else if (value === WHITE) {
          flags |= 2;
        }
      }
    }
    regionSize[id] = tail;
    regionFlags[id] = flags;
  }

  // Black chains that the exception lets the AI attack open their area.
  let chains = 0;
  for (let i = 0; i < pointCount; i += 1) {
    if (cells[i] !== BLACK || group[i]) {
      continue;
    }
    chains += 1;
    const id = chains;
    let head = 0;
    let tail = 0;
    queue[tail] = i;
    tail += 1;
    group[i] = id;
    const stamp = nextStamp(buffers);
    let liberties = 0;
    let touchesWhite = false;
    let home = 0;
    let oneArea = true;
    while (head < tail) {
      const point = queue[head];
      head += 1;
      const firstNeighbour = point * 4;
      for (let side = 0; side < deg[point]; side += 1) {
        const neighbour = adj[firstNeighbour + side];
        const value = cells[neighbour];
        if (value === EMPTY) {
          if (buffers.mark[neighbour] !== stamp) {
            buffers.mark[neighbour] = stamp;
            liberties += 1;
            if (!home) {
              home = region[neighbour];
            }
            else if (home !== region[neighbour]) {
              oneArea = false;
            }
          }
        } else if (value === WHITE) {
          touchesWhite = true;
        } else if (value === BLACK && !group[neighbour]) {
          group[neighbour] = id;
          queue[tail] = neighbour;
          tail += 1;
        }
      }
    }
    if (liberties <= 4 && touchesWhite && oneArea && home) {
      regionFlags[home] |= 4;
    }
  }

  // getCornerMove ignores the filter: an empty corner box is fair game wherever it is.
  const edge = size - 1;
  const far = size - 3;
  const boxes = [
    [far, far, edge, edge, far, far],
    [0, far, 2, edge, 2, far],
    [0, 0, 2, 2, 2, 2],
    [far, 0, edge, 2, far, 2],
  ];
  for (const [x1, y1, x2, y2, targetX, targetY] of boxes) {
    if (x1 < 0 || y1 < 0) {
      continue;
    }
    let nodes = 0;
    let routers = 0;
    for (let pointX = x1; pointX <= x2; pointX += 1) {
      for (let pointY = y1; pointY <= y2; pointY += 1) {
        const value = cells[pointX * size + pointY];
        if (value === DEAD) {
          continue;
        }
        nodes += 1;
        if (value !== EMPTY) {
          routers += 1;
        }
      }
    }
    const target = targetX * size + targetY;
    if (nodes >= 7 && routers === 0 && cells[target] === EMPTY) {
      regionFlags[region[target]] |= 4;
    }
  }

  for (let id = 1; id <= regions; id += 1) {
    const flags = regionFlags[id];
    const blackBorder = flags & 1;
    const whiteBorder = flags & 2;
    const open = flags & 4;
    if (blackBorder && !whiteBorder && !open && regionSize[id] <= maxSize) {
      regionFlags[id] = flags | 8;
    }
  }
  buffers.chains = chains;
  return buffers;
}

/**
 * Risk handed back to black for chains goAI.ts can't or won't kill, in blackRisk's units:
 * judgeBoard weighs it with the same `risk` weight that charged it, whatever the caller's
 * weights are.
 *
 * A chain is safe when every liberty sits in a protected area: no move the AI makes can
 * land on one. assessBoard charged it `riskOf * stones` anyway, so the whole charge comes
 * back, scaled by EXPLOIT_WEIGHTS.wall.
 *
 * A chain with one eye and two separate points that would each make the second one is
 * miai: the eye blocker stands down when there are two. Half its charge comes back. A maker
 * that is itself a would-be eye doesn't count, since a two-point space is one white router
 * from nothing.
 *
 * `charged` is the per-stone risk assessBoard billed. The life reading can already have
 * zeroed a proven-alive wall, and paying back a charge nobody billed is free money that
 * doesn't exist. Without it, the plain liberty/eye curve stands in.
 */
export function blackCredit(cells, size, charged) {
  let wall = Number(EXPLOIT_WEIGHTS.wall);
  if (!wall) {
    wall = 0;
  }
  let miai = Number(EXPLOIT_WEIGHTS.miai);
  if (!miai) {
    miai = 0;
  }
  if (!(wall > 0) && !(miai > 0)) {
    return 0;
  }
  const pointCount = size * size;
  const buffers = protectedRegions(cells, size);
  const { region, group, queue, regionFlags, exposed } = buffers;
  const geo = geometryFor(size);
  const { neighbours: adj, neighbourCount: deg } = geo;
  exposed.fill(0, 0, buffers.chains + 1);

  // A liberty outside every protected area exposes each chain beside it.
  for (let i = 0; i < pointCount; i += 1) {
    if (cells[i] !== EMPTY || regionFlags[region[i]] & 8) {
      continue;
    }
    const firstNeighbour = i * 4;
    for (let side = 0; side < deg[i]; side += 1) {
      const neighbour = adj[firstNeighbour + side];
      if (cells[neighbour] === BLACK) {
        exposed[group[neighbour]] = 1;
      }
    }
  }

  let credit = 0;
  const done = buffers.safe;
  done.fill(0, 0, buffers.chains + 1);
  for (let i = 0; i < pointCount; i += 1) {
    if (cells[i] !== BLACK) {
      continue;
    }
    const id = group[i];
    if (done[id]) {
      continue;
    }
    done[id] = 1;

    // The chain again, for its stones, liberties and eyes.
    let head = 0;
    let tail = 0;
    queue[tail] = i;
    tail += 1;
    const stamp = nextStamp(buffers);
    buffers.mark[i] = stamp;
    let liberties = 0;
    let eyes = 0;
    let makers = 0;
    while (head < tail) {
      const point = queue[head];
      head += 1;
      const firstNeighbour = point * 4;
      for (let side = 0; side < deg[point]; side += 1) {
        const neighbour = adj[firstNeighbour + side];
        if (buffers.mark[neighbour] === stamp) {
          continue;
        }
        const value = cells[neighbour];
        if (value === BLACK) {
          buffers.mark[neighbour] = stamp;
          queue[tail] = neighbour;
          tail += 1;
        } else if (value === EMPTY) {
          buffers.mark[neighbour] = stamp;
          liberties += 1;
          if (isOnePointEye(cells, geo, neighbour, BLACK)) {
            eyes += 1;
          } else if (exposed[id] && miai > 0 && makesEye(cells, geo, neighbour, id, group)) {
            makers += 1;
          }
        }
      }
    }
    const stones = tail;

    let charge;
    if (charged) {
      charge = charged[i];
    }
    else {
      charge = riskOf(liberties, eyes);
    }
    if (!exposed[id]) {
      credit += wall * charge * stones;
    } else if (eyes === 1 && makers >= 2) {
      credit += miai * Math.min(charge, riskOf(liberties, 1) - riskOf(liberties, 2)) * stones;
    }
  }
  return credit;
}

/**
 * Would a black router at `spot` turn a neighbouring point into an eye of chain `id`?
 *
 * The eye-to-be point has `spot` as its only empty neighbour, and every other live neighbour
 * is a router of this chain. `spot` itself must touch the chain, so the new router joins it,
 * and must not be an eye-to-be itself (see blackCredit).
 */
function makesEye(cells, geo, spot, id, group) {
  if (wouldBeEye(cells, geo, spot, id, group, -1)) {
    return false;
  }
  const firstNeighbour = spot * 4;
  let touches = false;
  for (let side = 0; side < geo.neighbourCount[spot]; side += 1) {
    const neighbour = geo.neighbours[firstNeighbour + side];
    if (cells[neighbour] === BLACK && group[neighbour] === id) {
      touches = true;
    }
  }
  if (!touches) {
    return false;
  }
  for (let side = 0; side < geo.neighbourCount[spot]; side += 1) {
    const neighbour = geo.neighbours[firstNeighbour + side];
    if (cells[neighbour] === EMPTY && wouldBeEye(cells, geo, neighbour, id, group, spot)) {
      return true;
    }
  }
  return false;
}

/**
 * Is `point` one router from being an eye of chain `id`: exactly one empty neighbour (`gap`,
 * or any single one when gap is -1), every other live neighbour this chain's?
 */
function wouldBeEye(cells, geo, point, id, group, gap) {
  const firstNeighbour = point * 4;
  let empties = 0;
  let own = 0;
  for (let side = 0; side < geo.neighbourCount[point]; side += 1) {
    const neighbour = geo.neighbours[firstNeighbour + side];
    const value = cells[neighbour];
    if (value === DEAD) {
      continue;
    }
    if (value === EMPTY) {
      empties += 1;
      if (gap >= 0 && neighbour !== gap) {
        return false;
      }
    } else if (value === BLACK && group[neighbour] === id) {
      own += 1;
    } else {
      return false;
    }
  }
  return empties === 1 && own > 0;
}
