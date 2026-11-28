// plan/go/assess.js: one board read and scored: eyes, chain risk from the
// life reader, territory, influence, the exact-ish margin, and judgeBoard's single number.
// Every search leaf and every MCTS root runs assessBoard; it is linear and cached where it
// can be. The AI-aware credits (walls, miai) come from plan/go/assess-regions.js.
// Gotchas: contested empty is worth CONTESTED_SHARE to the nearer color in the estimate,
// never in `margin` (the game's own count). Pure, 0 GB.

import { EMPTY, BLACK, WHITE, DEAD, scratchFor, riskOf } from "/plan/go/board.js";
import { geometryFor, isFalseEye, areaScore } from "/plan/go/life-base.js";
import { lifeOf } from "/plan/go/life-fate.js";
import { blackCredit, EXPLOIT_WEIGHTS } from "/plan/go/assess-regions.js";

export { EXPLOIT_WEIGHTS };

/**
 * Which empty points are eyes, and whose.
 *
 * An eye has only routers of one color around it. An empty neighbour disqualifies it (it's
 * part of a bigger space); an offline neighbour doesn't, since nothing can be played there.
 * A false eye (enemy routers on the diagonals, see isFalseEye) is no eye: it fills in as a
 * connection and leaves the group one eye short. `strict = false` skips that test.
 */
export function eyeMap(cells, size, strict = true) {
  const pointCount = size * size;
  const eyeOwner = new Uint8Array(pointCount);
  const { neighbours: adj, neighbourCount: deg } = geometryFor(size);
  for (let i = 0; i < pointCount; i += 1) {
    if (cells[i] !== EMPTY) {
      continue;
    }
    const firstNeighbour = i * 4;
    let color = 0;
    let isEye = true;
    for (let j = 0; j < deg[i]; j += 1) {
      const neighbourColor = cells[adj[firstNeighbour + j]];
      if (neighbourColor === DEAD) {
        continue;
      }
      if (neighbourColor === EMPTY) {
        isEye = false;
        break;
      }
      if (color === 0) {
        color = neighbourColor;
      } else if (color !== neighbourColor) {
        isEye = false;
        break;
      }
    }
    if (isEye && color !== 0) {
      let falseEye = false;
      if (strict) {
        falseEye = isFalseEye(cells, size, i, color);
      }
      if (!falseEye) {
        eyeOwner[i] = color;
      }
    }
  }
  return eyeOwner;
}

/**
 * Everything one board says, in one walk.
 *
 * `margin` is the exact score if both sides passed now, from black's side: routers plus
 * enclosed empty nodes, less komi.
 *
 * `estimate` is where the score is heading. `margin` is nearly blind mid-game: an empty
 * region counts only when it touches one color, so almost every empty point scores zero
 * and strong and weak moves look alike. So each empty point goes to the color that reaches
 * it in fewer steps. One-color-only points count whole; contested ones count less, since
 * somebody will fill them and it might be them.
 *
 * Atari counts stay separate: what a chain in atari is worth depends on whose turn is next,
 * and only the caller knows.
 *
 * Risk reads life and death from plan/go/life.js (lifeOf: Benson, ladders, small eye
 * spaces), cached per board. `life = false` falls back to the liberty curve and the plain
 * eye test, for timing and for comparison runs. Measured in tools/test-go-life.mjs.
 */
export function assessBoard(board, komi, work, contested = CONTESTED_SHARE, life = true) {
  const { size, cells } = board;
  const pointCount = size * size;
  let workspace = work;
  if (!workspace) {
    workspace = scratchFor(size);
  }
  const { chain, queue } = workspace;
  const boardGeometry = geometryFor(size);
  const { neighbours: adj, neighbourCount: deg } = boardGeometry;

  let blackStones = 0;
  let whiteStones = 0;
  let blackAtari = 0;
  let whiteAtari = 0;
  let blackRisk = 0;
  let whiteRisk = 0;
  let blackChains = 0;
  let whiteChains = 0;

  // Liberties alone don't say whether a chain lives. Two open liberties is one move from
  // trouble; two eye liberties can never be taken. Without the difference the search walks
  // a whole group into a net: every router counts one right up to the turn they all come off.
  const eyes = eyeMap(cells, size, life);
  let fates = null;
  if (life) {
    fates = lifeOf(board);
  }

  chain.fill(0);
  for (let i = 0; i < pointCount; i += 1) {
    const color = cells[i];
    if (color === BLACK) {
      blackStones += 1;
    } else if (color === WHITE) {
      whiteStones += 1;
    } else {
      continue;
    }
    if (chain[i] === 1) {
      continue;
    }

    // One chain and its DISTINCT liberties. Counting once per neighbouring stone would call
    // a two-liberty chain safe at four.
    let head = 0;
    let tail = 0;
    queue[tail] = i;
    tail += 1;
    chain[i] = 1;
    let stones = 0;
    let liberties = 0;
    let eyeCount = 0;
    workspace.stamp += 1;
    const stamp = workspace.stamp;
    while (head < tail) {
      const point = queue[head];
      head += 1;
      stones += 1;
      const firstNeighbour = point * 4;
      for (let j = 0; j < deg[point]; j += 1) {
        const neighbour = adj[firstNeighbour + j];
        const neighbourColor = cells[neighbour];
        if (neighbourColor === EMPTY) {
          if (workspace.mark[neighbour] !== stamp) {
            workspace.mark[neighbour] = stamp;
            liberties += 1;
            if (eyes[neighbour] === color) {
              eyeCount += 1;
            }
          }
        } else if (neighbourColor === color && chain[neighbour] === 0) {
          chain[neighbour] = 1;
          queue[tail] = neighbour;
          tail += 1;
        }
      }
    }
    let chainFate = 0;
    if (fates) {
      chainFate = fates[i];
    }
    const riskPerStone = riskOf(liberties, eyeCount, chainFate);
    for (let j = 0; j < tail; j += 1) {
      workspace.stoneRisk[queue[j]] = riskPerStone;
    }
    const risk = riskPerStone * stones;
    if (color === BLACK) {
      blackRisk += risk;
      blackChains += 1;
      if (liberties === 1) {
        blackAtari += stones;
      }
    } else {
      whiteRisk += risk;
      whiteChains += 1;
      if (liberties === 1) {
        whiteAtari += stones;
      }
    }
  }

  // The game's own count: routers plus empty areas only one color borders.
  areaScore(cells, boardGeometry);
  const blackTerritory = boardGeometry.black - blackStones;
  const whiteTerritory = boardGeometry.white - whiteStones;
  const control = countControl(cells, size, workspace, contested);
  // Risk handed back, in blackRisk's units. Kept out of `estimate`: it refunds a penalty only
  // judgeBoard charges, so inside the estimate it would read as points on the scoreboard.
  const credit = blackCredit(cells, size, workspace.stoneRisk);

  const blackSum = boardGeometry.black;
  const whiteSum = boardGeometry.white + komi;
  return {
    size,
    blackStones,
    whiteStones,
    blackTerritory,
    whiteTerritory,
    blackAtari,
    whiteAtari,
    blackRisk,
    whiteRisk,
    credit,
    blackChains,
    whiteChains,
    control,
    margin: blackSum - whiteSum,
    estimate: blackStones - whiteStones + control - komi,
  };
}

/** How much of an empty point a contested region is worth to the nearer color. */
export const CONTESTED_SHARE = 0.45;

/**
 * Who is nearer to each empty node, summed from black's side.
 *
 * Two flood fills through empty nodes, one per color. Routers and offline nodes are walls:
 * a wall of white routers is exactly what keeps black out of the space behind it.
 *
 * Reachable by one color only: a whole point. By both: a fraction to the nearer one, since
 * somebody will fill it before the end. By neither: nothing, same as the game says.
 *
 * An area only black touches is already a whole point here, which is also exactly the
 * shape goAI.ts refuses to invade. What the flood can't see is the wall around it: riskOf
 * charges a three-liberty wall as if the AI would come for it, and it won't. blackCredit
 * pays that back, through assessBoard's `credit`.
 */
function countControl(cells, size, work, contested = CONTESTED_SHARE) {
  const pointCount = size * size;
  spread(cells, size, BLACK, work.distBlack, work);
  spread(cells, size, WHITE, work.distWhite, work);
  let total = 0;
  for (let i = 0; i < pointCount; i += 1) {
    if (cells[i] !== EMPTY) {
      continue;
    }
    const blackDistance = work.distBlack[i];
    const whiteDistance = work.distWhite[i];
    if (blackDistance < 0 && whiteDistance < 0) {
      continue;
    }
    if (whiteDistance < 0) {
      total += 1;
    } else if (blackDistance < 0) {
      total -= 1;
    } else if (blackDistance < whiteDistance) {
      total += contested;
    } else if (whiteDistance < blackDistance) {
      total -= contested;
    }
  }
  return total;
}

/** Steps from the nearest router of one color to each empty node. -1 means unreachable. */
function spread(cells, size, color, distance, work) {
  const pointCount = size * size;
  const { queue } = work;
  const { neighbours: adj, neighbourCount: deg } = geometryFor(size);
  distance.fill(-1);
  let head = 0;
  let tail = 0;
  for (let i = 0; i < pointCount; i += 1) {
    if (cells[i] === color) {
      distance[i] = 0;
      queue[tail] = i;
      tail += 1;
    }
  }
  while (head < tail) {
    const point = queue[head];
    head += 1;
    const step = distance[point] + 1;
    const firstNeighbour = point * 4;
    for (let j = 0; j < deg[point]; j += 1) {
      const neighbour = adj[firstNeighbour + j];
      if (distance[neighbour] !== -1 || cells[neighbour] !== EMPTY) {
        continue;
      }
      distance[neighbour] = step;
      queue[tail] = neighbour;
      tail += 1;
    }
  }
}

// ---------------------------------------------------------------------------
// Judging a board
// ---------------------------------------------------------------------------

/**
 * How the parts of an assessment add up to one number, from black's side.
 *
 * `risk` is the heaviest weight. riskOf gives how many routers are likely to come off;
 * each lost router costs about two points, not one: it stops counting for us and its
 * point starts counting for them.
 *
 * Pricing only atari, at about one point a router, loses every game against opponents
 * that read: it hangs a router whenever the space it reaches for looks worth more, and an
 * opponent that always captures takes one every turn.
 *
 * `riskGain` is smaller: it's their turn next, so a weak chain of theirs is a chance, not
 * a fact.
 *
 * `eye` blocks the tempting mistake of filling our own eye. The score reads it as even
 * (territory point for router point), but it removes the liberty keeping the chain alive.
 */
export const JUDGE_WEIGHTS = {
  risk: 2,
  riskGain: 1.1,
  cut: 0,
  eye: 3,
};

/**
 * The weights for one board size. Only `cut` varies.
 *
 * Cutting needs room. On 5x5 a second chain is usually two moves from joining the first,
 * so avoiding one buys nothing. From 7x7 up there's room to be cut off and left for dead.
 */
export function weightsFor(size) {
  let cut = 0;
  if (size >= 7) {
    cut = 0.7;
  }
  return { ...JUDGE_WEIGHTS, cut };
}

/** One number for one board, from black's side. Higher is better for black. */
export function judgeBoard(assessment, weights = JUDGE_WEIGHTS) {
  let credit = assessment.credit;
  if (!credit) {
    credit = 0;
  }
  let cutWeight = weights.cut;
  if (!cutWeight) {
    cutWeight = 0;
  }
  return (
    assessment.estimate -
    weights.risk * (assessment.blackRisk - credit) +
    weights.riskGain * assessment.whiteRisk -
    cutWeight * assessment.blackChains
  );
}
