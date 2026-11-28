// plan/go/board.js: the IPvGO board engine: colors, opponents, a cheap board,
// plays with captures, the repeat history, eyes, chain risk, and the streak maths.
// Chains, captures and score follow boardAnalysis.ts and scoring.ts line for line, for boards
// after a move (getChains/getLiberties/getControlledEmptyNodes bill 16 GB each and read only the board on screen).
// Scoring IS the strategy: a router or an empty node only you touch is 1 point, contested
// empty is 0, black wins a tie. Filling your own area costs nothing. goAI.ts never counts.
// Gotchas: getBoardState gives COLUMNS (columns[x][y], 0,0 bottom left); never name a
// local like an ns leaf (`run`, `share`): the analyzer bills it. Pure, 0 GB.

import { EMPTY, BLACK, WHITE, DEAD, geometryFor, playAt, FATE_ALIVE, FATE_DEAD, FATE_LADDER, FATE_UNSETTLED, FATE_SURROUNDED } from "/plan/go/life.js";
import { numberOrZero } from "/core/helpers.js";

/** A point on the board (plan/go/life-base.js). `#` in the game's own notation is an offline node. */
export { EMPTY, BLACK, WHITE, DEAD };

/**
 * The seven opponents.
 *
 * `faction` is the ns.enums.FactionName key; callers take the string from the enum. The
 * daemon has no enum entry, so its name is spelled out. `komi` and `power` are the game's komi and bonusPower
 * for the opponent (src/Go/Constants.ts).
 */
export const GO_OPPONENTS = [
  { key: "Netburners", name: "Netburners", faction: "Netburners", komi: 1.5, power: 1.3 },
  { key: "SlumSnakes", name: "Slum Snakes", faction: "SlumSnakes", komi: 3.5, power: 1.2 },
  { key: "TheBlackHand", name: "The Black Hand", faction: "TheBlackHand", komi: 3.5, power: 0.9 },
  { key: "Tetrads", name: "Tetrads", faction: "Tetrads", komi: 5.5, power: 0.7 },
  { key: "Daedalus", name: "Daedalus", faction: "Daedalus", komi: 5.5, power: 1.1 },
  { key: "Illuminati", name: "Illuminati", faction: "Illuminati", komi: 7.5, power: 0.7 },
  { key: "daemon", name: "????????????", faction: "", komi: 9.5, power: 2 },
];

/** The daemon's subnet is the bitverse, which is 19 across and full of offline nodes. */
export const DAEMON_SIZE = 19;

/** One opponent by the name the game uses, or null. */
export function opponentByName(name) {
  let want = "";
  if (name) {
    want = String(name);
  }
  const found = GO_OPPONENTS.find((opponent) => opponent.name === want);
  if (found) {
    return found;
  }
  return null;
}

// ---------------------------------------------------------------------------
// The board
// ---------------------------------------------------------------------------

/**
 * Turn the game's SimpleBoard into something cheap to copy.
 *
 * Each STRING is a column and each character a row: `columns[x][y]` is x,y, and x:0 y:0 is
 * the bottom left on screen. Read it as rows and you get the transpose: chains still look
 * like chains, scores still add up, and every move lands in the wrong place.
 *
 * Points live in one flat Uint8Array indexed `x * size + y`, so a candidate board is one
 * `slice()`.
 */
export function readBoard(columns) {
  let list = [];
  if (Array.isArray(columns)) {
    list = columns;
  }
  const size = list.length;
  const cells = new Uint8Array(size * size);
  for (let pointX = 0; pointX < size; pointX += 1) {
    const entry = list[pointX];
    let column = "";
    if (entry) {
      column = String(entry);
    }
    for (let pointY = 0; pointY < size; pointY += 1) {
      const letter = column[pointY];
      let point = EMPTY;
      if (letter === "X") {
        point = BLACK;
      }
      else if (letter === "O") {
        point = WHITE;
      }
      else if (letter === "#") {
        point = DEAD;
      }
      cells[pointX * size + pointY] = point;
    }
  }
  return { size, cells };
}

/** Back to the game's notation, for a dashboard or a log line. */
export function boardLines(board) {
  const { size, cells } = board;
  const lines = [];
  for (let pointX = 0; pointX < size; pointX += 1) {
    let column = "";
    for (let pointY = 0; pointY < size; pointY += 1) {
      const point = cells[pointX * size + pointY];
      if (point === BLACK) {
        column += "X";
      }
      else if (point === WHITE) {
        column += "O";
      }
      else if (point === DEAD) {
        column += "#";
      }
      else {
        column += ".";
      }
    }
    lines.push(column);
  }
  return lines;
}

/**
 * Scratch buffers, allocated once and reused by every assessment in a search.
 *
 * A search assesses hundreds of boards, four walks each. The caller makes one and passes it down.
 */
export function scratchFor(size) {
  const count = size * size;
  return {
    size,
    chain: new Int16Array(count),
    queue: new Int32Array(count),
    distBlack: new Int16Array(count),
    distWhite: new Int16Array(count),
    mark: new Int32Array(count),
    // Per-stone risk assessBoard charged, so blackCredit pays back only what was billed.
    stoneRisk: new Float64Array(count),
    stamp: 0,
  };
}

/**
 * The board after one router is placed, or null when the move is suicide (putStone in
 * plan/go/life-base.js: enemy captures first, then the suicide test).
 *
 * No repeat check here. The root takes its moves from getValidMoves, which knows the whole
 * game; below the root the search checks each capture against historyOf (getMoveHistory,
 * 0 GB) plus the boards on its own path, the same superko rule evaluateIfMoveIsValid applies.
 */
export function afterPlay(board, pointX, pointY, color) {
  const cells = playAt(board.cells, geometryFor(board.size), pointX * board.size + pointY, color);
  if (!cells) {
    return cells;
  }
  return { size: board.size, cells };
}

/** The game's board string for these cells: columns joined, `#` offline. History keys use it. */
export function boardKey(cells) {
  let key = "";
  for (let i = 0; i < cells.length; i += 1) {
    const point = cells[i];
    if (point === BLACK) {
      key += "X";
    }
    else if (point === WHITE) {
      key += "O";
    }
    else if (point === DEAD) {
      key += "#";
    }
    else {
      key += ".";
    }
  }
  return key;
}

/**
 * Every board the game has seen, for the repeat rule: evaluateIfMoveIsValid refuses any move
 * that recreates ANY earlier board (superko), and only tests one when an earlier board held
 * the mover's router on that point. So keep the keys and, per point, whether either color
 * ever stood there.
 *
 * `boards` is getMoveHistory(): SimpleBoards, newest first. `path` holds the boards a search
 * has imagined since, a handful at most, so extending it copies nothing big.
 */
export function historyOf(boards) {
  const keys = new Set();
  let black = null;
  let white = null;
  let list = boards;
  if (!list) {
    list = [];
  }
  for (const entry of list) {
    let key;
    if (Array.isArray(entry)) {
      key = entry.join("");
    }
    else {
      key = "";
      if (entry) {
        key = String(entry);
      }
    }
    if (!key) {
      continue;
    }
    keys.add(key);
    if (!black) {
      black = new Uint8Array(key.length);
      white = new Uint8Array(key.length);
    }
    for (let i = 0; i < key.length && i < black.length; i += 1) {
      if (key[i] === "X") {
        black[i] = 1;
      }
      else if (key[i] === "O") {
        white[i] = 1;
      }
    }
  }
  return {
    keys,
    black,
    white,
    path: [],
  };
}

/** The same history with one more board on the end. */
export function historyWith(history, board) {
  let base = history;
  if (!base) {
    base = historyOf([]);
  }
  const step = { key: boardKey(board.cells), cells: board.cells };
  const path = base.path.concat([step]);
  return {
    keys: base.keys,
    black: base.black,
    white: base.white,
    path,
  };
}

/** Has this exact board been seen? */
export function historyHas(history, key) {
  if (!history) {
    return false;
  }
  if (history.keys.has(key)) {
    return true;
  }
  for (const step of history.path) {
    if (step.key === key) {
      return true;
    }
  }
  return false;
}

/** Did `color` ever hold point i? The game's cheap test before the full repeat check. */
export function pointEverHeld(history, i, color) {
  if (!history) {
    return false;
  }
  let mask = history.white;
  if (color === BLACK) {
    mask = history.black;
  }
  if (mask && mask[i]) {
    return true;
  }
  for (const step of history.path) {
    if (step.cells[i] === color) {
      return true;
    }
  }
  return false;
}

/**
 * The size of the empty area around this point when only `color` borders it, else 0. Flood
 * the empties from it; one enemy router on the rim and it's contested. A move in such an
 * area can't change an area score.
 */
export function ownGroundSize(board, pointX, pointY, color) {
  const { size, cells } = board;
  const start = pointX * size + pointY;
  if (cells[start] !== EMPTY) {
    return 0;
  }
  let enemy = BLACK;
  if (color === BLACK) {
    enemy = WHITE;
  }
  const seen = new Uint8Array(size * size);
  const queue = [start];
  const { neighbours: adj, neighbourCount: deg } = geometryFor(size);
  seen[start] = 1;
  let own = false;
  for (let head = 0; head < queue.length; head += 1) {
    const point = queue[head];
    const firstNeighbour = point * 4;
    for (let side = 0; side < deg[point]; side += 1) {
      const neighbour = adj[firstNeighbour + side];
      const value = cells[neighbour];
      if (value === enemy) {
        return 0;
      }
      if (value === color) {
        own = true;
      }
      else if (value === EMPTY && !seen[neighbour]) {
        seen[neighbour] = 1;
        queue.push(neighbour);
      }
    }
  }
  if (own) {
    return queue.length;
  }
  return 0;
}

// ---------------------------------------------------------------------------
// Reading a board
// ---------------------------------------------------------------------------

/** Risk of a chain that falls to a working ladder if the attacker moves first. */
export const LADDER_RISK = 0.85;
/** Risk of a chain taken even if its owner moves first. Short of 1: the reading has caps. */
export const DEAD_RISK = 0.95;
/** Floor for an enclosed group whose fate goes to whoever moves first. */
export const UNSETTLED_RISK = 0.5;
/**
 * Floor for a group walled in by enemy routers: 0.66, the share of such groups that came off
 * the board in recorded 19x19 games.
 */
export const SURROUND_RISK = 0.66;

/**
 * How likely a chain is to come off the board: 0 alive, 1 gone.
 *
 * `fate` is what plan/go/life.js read (a FATE_* value, or nothing). A proof beats the
 * curve: Benson-alive or a group that lives against the first move is 0, a chain taken
 * whoever moves first is DEAD_RISK, a lost ladder at least LADDER_RISK, a walled-in group at
 * least SURROUND_RISK.
 *
 * Without a proof: two true eyes is life against anything, since filling either eye is
 * suicide. With no end-of-game removal of groups, a living group keeps every router and
 * every point it surrounds for good. Short of that, the risk falls with liberties: one liberty
 * is dead against every opponent, and each liberty past it cuts the risk steeply.
 */
export function riskOf(liberties, eyes, fate = 0) {
  if (fate === FATE_ALIVE) {
    return 0;
  }
  if (fate === FATE_DEAD) {
    if (liberties <= 1) {
      return 1;
    }
    return DEAD_RISK;
  }
  const curve = curveRisk(liberties, eyes);
  if (fate === FATE_LADDER) {
    return Math.max(curve, LADDER_RISK);
  }
  if (fate === FATE_UNSETTLED) {
    return Math.max(curve, UNSETTLED_RISK);
  }
  if (fate === FATE_SURROUNDED) {
    return Math.max(curve, SURROUND_RISK);
  }
  return curve;
}

function curveRisk(liberties, eyes) {
  if (eyes >= 2) {
    return 0;
  }
  if (liberties <= 1) {
    return 1;
  }
  if (liberties === 2) {
    if (eyes >= 1) {
      return 0.25;
    }
    return 0.5;
  }
  if (liberties === 3) {
    if (eyes >= 1) {
      return 0.1;
    }
    return 0.22;
  }
  if (liberties === 4) {
    return 0.09;
  }
  return 0.03;
}

/**
 * The streak multiplier the next win pays, from getStats' winStreak (getWinstreakMultiplier
 * in src/Go/effects/effect.ts). A win after losses pays 1 + 0.5 per loss in the dry streak it
 * breaks, at most 8. A win in a streak pays 1 + 0.25 per win in the streak, this one included,
 * at most 8.
 */
export function nextWinMultiplier(winStreak) {
  const streak = Math.trunc(numberOrZero(winStreak));
  if (streak < 0) {
    return 1 + 0.5 * Math.min(-streak, 8);
  }
  return 1 + 0.25 * Math.min(streak + 1, 8);
}

/** The share of games won, with a prior so that one lucky game is not proof of anything. */
export function winRateOf(record, prior = 0.6, weight = 3) {
  let wins = 0;
  let losses = 0;
  if (record) {
    wins = numberOrZero(record.wins);
    losses = numberOrZero(record.losses);
  }
  return (wins + prior * weight) / (wins + losses + weight);
}

