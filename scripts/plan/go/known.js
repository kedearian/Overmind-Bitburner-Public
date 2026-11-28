// plan/go/known.js: the AI's reply from the playtime clock. getMove seeds its rolls with
// new WHRNG(Player.totalPlaytime) after one waitCycle (GAME Go/boardAnalysis/goAI.ts:183-184), so a move sent
// 100 ms after the clock steps to T gets the reply rolled from T + 200. Only the tie in getDefendMove uses
// Math.random (goAI.ts:621); repliesAt keeps every tied reply. Pure, 0 GB.

import { BLACK, historyWith } from "/plan/go/board.js";
import { readForReply } from "/plan/go/ai.js";
import { chooseReply } from "/plan/go/ai-moves.js";
import { putStone } from "/plan/go/life-base.js";

/** One game cycle: the clock steps by this much (CONSTANTS.MilliPerCycle). */
export const TICK_MS = 200;

/** Most extra ticks one move may wait for a better roll. */
export const MAX_WAIT_TICKS = 2;

/** Time kept free between the end of the search and the send. */
const SEND_MARGIN_MS = 40;

/** Tie rolls swept by repliesAt. */
const TIE_STEPS = 32;

/** The game's WHRNG rolls for one playtime value (GAME Casino/RNG.ts). */
export function playtimeRolls(playtime) {
  let s1 = (playtime / 1000) % 30000;
  let s2 = s1;
  let s3 = s1;
  return () => {
    s1 = (171 * s1) % 30269;
    s2 = (172 * s2) % 30307;
    s3 = (170 * s3) % 30323;
    return (s1 / 30269 + s2 / 30307 + s3 / 30323) % 1;
  };
}

/** Every reply the AI can give to this reading at this seed, sorted: one entry unless a tie is open. */
export function repliesAt(reading, code, playtime) {
  const found = new Set();
  for (let tieStep = 0; tieStep < TIE_STEPS; tieStep++) {
    const rolls = playtimeRolls(playtime);
    found.add(chooseReply(reading, code, rolls, () => (tieStep + 0.5) / TIE_STEPS));
  }
  return [...found].sort((lower, higher) => lower - higher);
}

/** Whole ticks between reading the clock and sending, so a search of searchMs ends in time. */
export function leadTicks(searchMs) {
  return Math.max(1, Math.ceil((searchMs + SEND_MARGIN_MS) / TICK_MS));
}

/**
 * The AI's seed for each wait: entry k is the seed when the move is sent k ticks after the
 * first send tick. playtime is the clock read 100 ms after it stepped; lead is leadTicks.
 */
export function knownSeeds(playtime, lead) {
  const seeds = [];
  for (let wait = 0; wait <= MAX_WAIT_TICKS; wait++) {
    seeds.push(playtime + TICK_MS * (lead + wait + 1));
  }
  return seeds;
}

/**
 * Root actions for known seeds: every move once per seed, block by block (seed number b holds
 * the actions from b * blockSize up to the next block).
 */
export function widenRoot(root, seeds) {
  const blockSize = root.actionPoints.length;
  const points = new Int16Array(blockSize * seeds.length);
  for (let block = 0; block < seeds.length; block++) {
    points.set(root.actionPoints, block * blockSize);
  }
  root.actionPoints = points;
  root.kids = new Array(points.length).fill(null);
  root.visitCounts = new Int32Array(points.length);
  root.winTotals = new Float64Array(points.length);
  root.seeds = seeds;
  root.blockSize = blockSize;
}

/** The AI's reading after our point (-1 a pass), or null when our pass ends the game. */
function replyReading(env, root, point) {
  const size = env.boardGeometry.size;
  if (point < 0) {
    if (root.passes >= 1) {
      return null;
    }
    return readForReply({ size, cells: root.cells }, root.boardHistory, 1);
  }
  const cells = root.cells.slice();
  putStone(cells, env.boardGeometry, point, BLACK);
  return readForReply({ size, cells }, historyWith(root.boardHistory, root), 0);
}

/** The plan's wait and the replies the AI can give, for a root point played at seed index wait. */
export function knownPart(env, root, point, wait) {
  const reading = replyReading(env, root, point);
  let replies = null;
  if (reading) {
    replies = repliesAt(reading, env.code, root.seeds[wait]);
  }
  return { waitTicks: wait, knownReplies: replies };
}
