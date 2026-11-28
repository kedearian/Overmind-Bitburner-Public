// plan/dnet/maze.js: the labyrinth map and the walker's next move. 0 GB, pure.
// The walker (worker/dnet/walk.js) keeps its position only while its pid lives, so the map is
// saved as a `maze` find and picked back up from view.maze.
// Gotchas: rooms sit on odd squares with walls between, a move shifts two squares; mapped
// is not visited (the end only counts once stood on); the walker never calls labradar (a walk takes
// more moves with it), so the end is usually unknown until we trip over it.

export const MOVES = [
  { name: "north", stepX: 0, stepY: -1 },
  { name: "east", stepX: 1, stepY: 0 },
  { name: "south", stepX: 0, stepY: 1 },
  { name: "west", stepX: -1, stepY: 0 },
];

/** cells: raw grid shown so far (1 path, 0 wall); been: rooms stood in; minCell/maxCell: seen box. */
export function newMaze() {
  return {
    cells: {},
    been: {},
    goal: null,
    moves: 0,
    minCell: null,
    maxCell: null,
  };
}

function cellKey(cellX, cellY) {
  return `${cellX},${cellY}`;
}

// The optimistic distance treats unseen squares as floor; unboxed it wanders into the void.
function widen(maze, cellX, cellY) {
  if (!maze.minCell) {
    maze.minCell = [cellX, cellY];
    maze.maxCell = [cellX, cellY];
    return;
  }
  if (cellX < maze.minCell[0]) {
    maze.minCell[0] = cellX;
  }
  if (cellY < maze.minCell[1]) {
    maze.minCell[1] = cellY;
  }
  if (cellX > maze.maxCell[0]) {
    maze.maxCell[0] = cellX;
  }
  if (cellY > maze.maxCell[1]) {
    maze.maxCell[1] = cellY;
  }
}

/**
 * The walker stood here. A search that skips merely mapped rooms can map the whole maze and
 * never win: it can map almost every room and never enter the end.
 */
export function markVisited(maze, cellX, cellY) {
  maze.been[cellKey(cellX, cellY)] = 1;
  maze.cells[cellKey(cellX, cellY)] = 1;
  widen(maze, cellX, cellY);
}

/** True when the walker has stood in this room. */
export function roomVisited(maze, cellX, cellY) {
  return maze.been[cellKey(cellX, cellY)] === 1;
}

/** 1 path, 0 wall, undefined never shown. */
export function cellAt(maze, cellX, cellY) {
  return maze.cells[cellKey(cellX, cellY)];
}

/**
 * Read one drawing of the surroundings (3x3 after a move, 7x7 from labradar): "@" us,
 * "█" wall, space path, "X" the end (labradar only). Returns the squares newly learned.
 */
export function learnView(maze, centerX, centerY, range, text) {
  let drawing = "";
  if (text !== null && text !== undefined) {
    drawing = String(text);
  }
  const lines = drawing.split("\n");
  let learned = 0;
  for (let i = 0; i <= range * 2; i++) {
    const line = lines[i];
    if (line === undefined) {
      continue;
    }
    for (let j = 0; j <= range * 2; j++) {
      const char = line[j];
      if (char === undefined) {
        continue;
      }
      const cellX = centerX - range + j;
      const cellY = centerY - range + i;
      if (char === "X") {
        maze.goal = [cellX, cellY];
      }
      const key = cellKey(cellX, cellY);
      if (maze.cells[key] === undefined) {
        learned += 1;
      }
      const isPath = char === " " || char === "@" || char === "X";
      if (isPath) {
        maze.cells[key] = 1;
      }
      else {
        maze.cells[key] = 0;
      }
      widen(maze, cellX, cellY);
    }
  }
  return learned;
}

/** True when all four walls of a room have been shown. */
export function roomKnown(maze, cellX, cellY) {
  return cellAt(maze, cellX, cellY - 1) !== undefined && cellAt(maze, cellX + 1, cellY) !== undefined
    && cellAt(maze, cellX, cellY + 1) !== undefined && cellAt(maze, cellX - 1, cellY) !== undefined;
}

/** {x, y, moved} out of the move's answer message, or null. */
export function parseMoveMessage(message) {
  let text = "";
  if (message !== null && message !== undefined) {
    text = String(message);
  }
  const moved = text.match(/You have moved to (-?\d+),(-?\d+)\./);
  if (moved) {
    return { x: Number(moved[1]), y: Number(moved[2]), moved: true };
  }
  const blocked = text.match(/You are still at (-?\d+),(-?\d+)\./);
  if (blocked) {
    return { x: Number(blocked[1]), y: Number(blocked[2]), moved: false };
  }
  return null;
}

// Two square lengths per step: pure greed crosses the maze for one square of down-right and
// back. Over 36 mazes it cut the biggest labyrinth's mean walk from 431 moves to 189.
const STEP_COST = 2;

/**
 * The next move {move, why, target}, or null when every reachable room is walked (never in
 * a game maze: the end is one of them). Known end + open path: walk it. Else the unvisited
 * room that best trades nearness to the end (path distance if known, else down-right, where
 * the end always sits) against steps from here. The BFS crosses only walls known open.
 */
export function planMove(maze, startX, startY) {
  // a visited "end" that did not win is worse than none: we'd aim at our own feet
  if (maze.goal && roomVisited(maze, maze.goal[0], maze.goal[1])) {
    maze.goal = null;
  }
  let toGoal = null;
  if (maze.goal) {
    toGoal = distancesFrom(maze, maze.goal[0], maze.goal[1], true);
  }
  const from = new Map([[cellKey(startX, startY), null]]);
  const queue = [[startX, startY, 0]];
  let best = null;
  for (let head = 0; head < queue.length; head++) {
    const [roomX, roomY, depth] = queue[head];
    const key = cellKey(roomX, roomY);
    if (maze.goal && roomX === maze.goal[0] && roomY === maze.goal[1]) {
      return { move: firstStep(from, key, startX, startY), why: "walking to the end", target: [roomX, roomY] };
    }
    if (!(roomX === startX && roomY === startY) && !roomVisited(maze, roomX, roomY)) {
      const value = scoreRoom(roomX, roomY, toGoal) - STEP_COST * 2 * depth;
      if (!best || value > best.value) {
        best = { value, key, target: [roomX, roomY] };
      }
    }
    if (!roomKnown(maze, roomX, roomY)) {
      continue; // which sides are open is the unknown
    }
    for (const direction of MOVES) {
      if (cellAt(maze, roomX + direction.stepX, roomY + direction.stepY) !== 1) {
        continue;
      }
      const nextKey = cellKey(roomX + direction.stepX * 2, roomY + direction.stepY * 2);
      if (from.has(nextKey)) {
        continue;
      }
      from.set(nextKey, { key, move: direction.name });
      queue.push([roomX + direction.stepX * 2, roomY + direction.stepY * 2, depth + 1]);
    }
  }
  if (!best) {
    return null;
  }
  return { move: firstStep(from, best.key, startX, startY), why: "exploring", target: best.target };
}

// Steps from one place to every room. Optimistic (unseen walls open) from the end says how
// close an unexplored room could be; pessimistic would rank them all unreachable alike.
function distancesFrom(maze, fromX, fromY, optimistic) {
  let lo = maze.minCell;
  if (!lo) {
    lo = [fromX, fromY];
  }
  let hi = maze.maxCell;
  if (!hi) {
    hi = [fromX, fromY];
  }
  const minX = Math.min(lo[0], fromX) - 2;
  const minY = Math.min(lo[1], fromY) - 2;
  const maxX = Math.max(hi[0], fromX) + 2;
  const maxY = Math.max(hi[1], fromY) + 2;
  const out = new Map([[cellKey(fromX, fromY), 0]]);
  const queue = [[fromX, fromY, 0]];
  for (let head = 0; head < queue.length; head++) {
    const [roomX, roomY, depth] = queue[head];
    for (const direction of MOVES) {
      const wall = cellAt(maze, roomX + direction.stepX, roomY + direction.stepY);
      if (wall === 0 || (wall === undefined && !optimistic)) {
        continue;
      }
      const nextX = roomX + direction.stepX * 2;
      const nextY = roomY + direction.stepY * 2;
      if (nextX < minX || nextY < minY || nextX > maxX || nextY > maxY) {
        continue;
      }
      const key = cellKey(nextX, nextY);
      if (out.has(key)) {
        continue;
      }
      out.set(key, depth + 1);
      queue.push([nextX, nextY, depth + 1]);
    }
  }
  return out;
}

// Path distance to a known end (straight-line ping-pongs across long walls: worst walk
// 405 -> 1,131 moves over 80 mazes); unknown end: furthest down-right wins.
function scoreRoom(cellX, cellY, toGoal) {
  if (toGoal) {
    const steps = toGoal.get(cellKey(cellX, cellY));
    if (steps === undefined) {
      return -1e6;
    }
    return -2 * steps;
  }
  return cellX + cellY;
}

// Walk the parent links back to the start; the last hop taken is the first move.
function firstStep(from, key, startX, startY) {
  const start = cellKey(startX, startY);
  let at = key;
  let step = null;
  while (at !== start) {
    const parent = from.get(at);
    if (!parent) {
      return null;
    }
    step = parent.move;
    at = parent.key;
  }
  return step;
}

/** The map part of a maze, as a `maze` find carries it: {cells, been, goal, minCell, maxCell, moves}. */
export function mapOf(maze, moves = 0) {
  let moveCount = Number(moves);
  if (!moveCount) {
    moveCount = 0;
  }
  return {
    cells: maze.cells,
    been: maze.been,
    goal: maze.goal,
    minCell: maze.minCell,
    maxCell: maze.maxCell,
    moves: moveCount,
  };
}

/** A maze back from a saved map (missing parts stay empty). */
export function mazeFromMap(map) {
  const maze = newMaze();
  if (!map || typeof map !== "object") {
    return maze;
  }
  if (map.cells && typeof map.cells === "object") {
    maze.cells = { ...map.cells };
  }
  if (map.been && typeof map.been === "object") {
    maze.been = { ...map.been };
  }
  if (Array.isArray(map.goal)) {
    maze.goal = [...map.goal];
  }
  if (Array.isArray(map.minCell)) {
    maze.minCell = [...map.minCell];
  }
  if (Array.isArray(map.maxCell)) {
    maze.maxCell = [...map.maxCell];
  }
  return maze;
}

/**
 * The better of two saved maps {labyrinthHost, map} of this lab: a wrong lab does not count; of two,
 * more walked rooms saves more moves.
 */
export function pickMap(first, second, lab) {
  function fits(saved) {
    if (!saved || typeof saved !== "object") {
      return false;
    }
    if (saved.labyrinthHost !== lab) {
      return false;
    }
    return Boolean(saved.map) && typeof saved.map === "object";
  }
  function walkedRooms(saved) {
    if (saved.map.been && typeof saved.map.been === "object") {
      return Object.keys(saved.map.been).length;
    }
    return 0;
  }
  const good = [first, second].filter(fits);
  if (!good.length) {
    return null;
  }
  if (good.length === 1) {
    return good[0];
  }
  if (walkedRooms(good[1]) > walkedRooms(good[0])) {
    return good[1];
  }
  return good[0];
}
