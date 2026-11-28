// plan/go/rules.js: house rules read out of goAI.ts: the free reroll of a bad handicap, and
// the legal moves. A 5x5 board whose Illuminati handicap took the centre (one time in five: getCornerMove
// aims every corner box there) is thrown back, and so is one with the handicap on a 1,1 / 1,3 / 3,1 / 3,3
// point and OFFLINE_LIMIT or more offline nodes; a subnet reset before our first move counts no loss
// (resetBoardState). An instant reset draws the same offline layout (addObstacles seeds by playtime),
// so the caller waits a game tick between resets. Pure, 0 GB.

import { BLACK, WHITE, DEAD, afterPlay, boardKey, historyHas } from "/plan/go/board.js";

/** The one board with a point we open on (the search finds it), and the point. */
const BOOK = { 5: { x: 2, y: 2 } };

/**
 * Handicap points worth a free reroll besides the book point. Against the Illuminati on
 * 5x5 a router on 3,3 wins about one game in three, every
 * other dealt point 68-91%. The AI's patterns never mirror (the join() bug), so the
 * board's symmetry doesn't carry the verdict to 1,1, 1,3 or 3,1, and those win fine.
 */
const BAD_HANDICAP = { 5: [{ x: 3, y: 3 }] };

/** Handicap points that lose often on a board with OFFLINE_LIMIT or more offline nodes. */
const CROWDED_HANDICAP = {
  5: [
    { x: 1, y: 1 },
    { x: 1, y: 3 },
    { x: 3, y: 1 },
    { x: 3, y: 3 },
  ],
};

/** Offline nodes that make a CROWDED_HANDICAP point worth a reroll. */
export const OFFLINE_LIMIT = 4;

/**
 * Why this fresh board is worth throwing back, or "" to keep it.
 *
 * Only for a board with no black router on it: once we have moved, a reset is a loss.
 * The test is a white router on the book point (the Illuminati's one-in-five centre
 * handicap), on a BAD_HANDICAP point, or on a CROWDED_HANDICAP point with OFFLINE_LIMIT or
 * more offline nodes.
 */
export function reasonToReroll(board) {
  let size = board;
  if (board) {
    size = board.size;
  }
  const bookPoint = BOOK[size];
  if (!bookPoint) {
    return "";
  }
  const cells = board.cells;
  for (let i = 0; i < cells.length; i += 1) {
    if (cells[i] === BLACK) {
      return "";
    }
  }
  if (cells[bookPoint.x * size + bookPoint.y] === WHITE) {
    return `the handicap router holds the ${size}x${size} centre`;
  }
  let badPoints = BAD_HANDICAP[size];
  if (!badPoints) {
    badPoints = [];
  }
  for (const badPoint of badPoints) {
    if (cells[badPoint.x * size + badPoint.y] === WHITE) {
      return `the handicap router sits on ${badPoint.x},${badPoint.y}, a point we lose from`;
    }
  }
  let offline = 0;
  for (let i = 0; i < cells.length; i += 1) {
    if (cells[i] === DEAD) {
      offline += 1;
    }
  }
  let crowdedPoints = CROWDED_HANDICAP[size];
  if (!crowdedPoints || offline < OFFLINE_LIMIT) {
    crowdedPoints = [];
  }
  for (const crowdedPoint of crowdedPoints) {
    if (cells[crowdedPoint.x * size + crowdedPoint.y] === WHITE) {
      return `the handicap router sits on ${crowdedPoint.x},${crowdedPoint.y} with ${offline} offline nodes`;
    }
  }
  return "";
}

/**
 * The legal-move grid ([x][y] booleans), as getValidMoves gives it, for 0 GB instead of 8:
 * evaluateIfMoveIsValid refuses a filled point, a suicide, and a board seen before (superko,
 * `seenBoards` from historyOf(getMoveHistory())); its shortcuts only pick when to play it out.
 */
export function validMoves(board, seenBoards, color = BLACK) {
  const grid = [];
  for (let pointX = 0; pointX < board.size; pointX++) {
    const column = [];
    for (let pointY = 0; pointY < board.size; pointY++) {
      const boardAfter = afterPlay(board, pointX, pointY, color);
      let isLegal = false;
      if (boardAfter) {
        isLegal = !historyHas(seenBoards, boardKey(boardAfter.cells));
      }
      column.push(isLegal);
    }
    grid.push(column);
  }
  return grid;
}
