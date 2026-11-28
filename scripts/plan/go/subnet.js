// plan/go/subnet.js: the go lobe's own tactics, owner the go lobe: which requested bonus to play for, and what the play
// has earned. The brain names the bonuses; the lobe picks the opponent from the request list.
// The board is fixed: 5x5 for a faction, the
// bitverse for the daemon. Pure, 0 GB.

import { DAEMON_SIZE, opponentByName, winRateOf, nextWinMultiplier } from "/plan/go/board.js";
import { isFiniteNumber, numberOrZero } from "/core/helpers.js";

// The bonus curve: bonusPercent = 0.2 * power * scale * curve(nodePower), scale the node's GoPower times 2 with
// SF14 (CalculateEffect in Go/effects/effect.ts).
function bonusCurve(nodePower) {
  return Math.log(nodePower + 1) * Math.pow(nodePower + 1, 0.3);
}
const SCALE = 0.2;

/** The node power behind a bonusPercent, by bisection on the curve. */
function powerOf(bonus, power) {
  const target = Math.max(0, bonus) / (SCALE * power);
  let low = 0;
  let high = 1;
  while (bonusCurve(high) < target) {
    high *= 2;
  }
  for (let i = 0; i < 60; i += 1) {
    const middle = (low + high) / 2;
    if (bonusCurve(middle) < target) {
      low = middle;
    }
    else {
      high = middle;
    }
  }
  return low;
}

/**
 * Weighted bonusPercent one more game adds per second of play, from the record row (wins, losses, seconds,
 * score, lossScore): node power gained is the score times the difficulty multiplier ((komi + 0.5) / 4, 8 for
 * Illuminati on 5x5) times the streak multiplier (the next win's, 0.5 on a loss). Null with no timed games.
 */
function gainRate(opponent, size, row, stats, weight, scale) {
  let wins = 0;
  let losses = 0;
  if (row) {
    wins = numberOrZero(row.wins);
    losses = numberOrZero(row.losses);
  }
  const games = wins + losses;
  const power = opponent.power * scale;
  if (!(games > 0)) {
    return null;
  }
  if (!(Number(row.seconds) > 0)) {
    return null;
  }
  if (!(power > 0)) {
    return null;
  }
  const lossAverage = numberOrZero(row.lossScore) / Math.max(1, numberOrZero(row.losses));
  let winAverage = lossAverage;
  if (row.wins > 0) {
    winAverage = numberOrZero(row.score) / row.wins;
  }
  const winRate = winRateOf(row);
  let difficulty = (opponent.komi + 0.5) * 0.25;
  if (size === 5 && opponent.key === "Illuminati") {
    difficulty = 8;
  }
  let winStreak = stats;
  if (stats) {
    winStreak = stats.winStreak;
  }
  const gained = difficulty * (winRate * winAverage * nextWinMultiplier(winStreak) + (1 - winRate) * lossAverage * 0.5);
  let bonusNow = 0;
  if (stats) {
    bonusNow = numberOrZero(stats.bonusPercent);
  }
  const powerNow = powerOf(bonusNow, power);
  const added = SCALE * power * (bonusCurve(powerNow + gained) - bonusCurve(powerNow));
  return (weight * added) / (row.seconds / games);
}

/**
 * The subnet to play for the brain's bonus requests, of every `bonus` request naming an opponent the game has not
 * refused (context.refused: {name: until ms}). With every open opponent timed in context.record ({"name|size": row}), the one
 * whose next game adds the most weighted bonus a second (gainRate, context.scale the node's bonus scale, default 1); else the one with the lowest bonus now
 * (context.stats, analysis.getStats) over its weight (request.weight, default 1), ties to list order.
 * The bonus grows as ln(P+1)(P+1)^0.3 (Go/effects/effect.ts), so a low bonus gains more from the same game, and every
 * install zeroes them all. context.skip: the opponent whose last game moved no bonus (a game with no black stone left, or
 * abandoned, earns 0: Go/boardAnalysis/scoring.ts endGoGame) sits out one pick while another is open.
 * -> {opponent, size, id} | null, plus skipped {id: why} for the answers.
 */
export function pickSubnet(requests, context = {}) {
  const skipped = {};
  const open = [];
  let requestList = [];
  if (Array.isArray(requests)) {
    requestList = requests;
  }
  for (const request of requestList) {
    if (!request || request.kind !== "bonus") {
      continue;
    }
    let idValue = request.id;
    if (!idValue) {
      idValue = request.kind;
    }
    const id = String(idValue);
    const opponent = opponentByName(request.bonus);
    if (!opponent) {
      skipped[id] = "unknown";
      continue;
    }
    let refusedUntil = context.refused;
    if (context.refused) {
      refusedUntil = Number(context.refused[opponent.name]);
    }
    if (isFiniteNumber(refusedUntil) && refusedUntil > numberOrZero(context.now)) {
      skipped[id] = "unavailable";
      continue;
    }
    let size = 5;
    if (opponent.key === "daemon") {
      size = DAEMON_SIZE;
    }
    let weight = 1;
    if (Number(request.weight) > 0) {
      weight = Number(request.weight);
    }
    open.push({
      opponentRow: opponent,
      id,
      size,
      weight,
    });
  }

  function statsOf(entry) {
    if (context.stats) {
      const found = context.stats[entry.opponentRow.name];
      if (found) {
        return found;
      }
    }
    return {};
  }

  let pool = open;
  if (open.length > 1) {
    pool = open.filter((entry) => entry.opponentRow.name !== context.skip);
  }
  let scale = 1;
  if (Number(context.scale) > 0) {
    scale = Number(context.scale);
  }
  for (const entry of pool) {
    let row = context.record;
    if (context.record) {
      row = context.record[`${entry.opponentRow.name}|${entry.size}`];
    }
    entry.rate = gainRate(entry.opponentRow, entry.size, row, statsOf(entry), entry.weight, scale);
  }
  const allTimed = pool.length > 0 && pool.every((entry) => entry.rate !== null);

  function sortKey(entry) {
    if (allTimed) {
      return -entry.rate;
    }
    return numberOrZero(statsOf(entry).bonusPercent) / entry.weight;
  }

  // The lowest key; ties keep the earlier entry.
  let best = null;
  for (const entry of pool) {
    if (best && sortKey(best) <= sortKey(entry)) {
      continue;
    }
    best = entry;
  }
  let pick = null;
  if (best) {
    pick = { opponent: best.opponentRow.name, size: best.size, id: best.id };
  }
  return { pick, skipped };
}

/** The measured growth of the played bonus, percent points an hour since the window opened; null before a finished game. */
export function goSupply(measure, stats, now) {
  if (!measure || !(measure.games > 0)) {
    return null;
  }
  const hours = (Number(now) - Number(measure.at)) / 3.6e6;
  let opponentStats = stats;
  if (stats) {
    opponentStats = stats[measure.opponent];
  }
  if (!(hours > 0) || !opponentStats || !isFiniteNumber(opponentStats.bonusPercent)) {
    return null;
  }
  // Rounded: a drifting float would re-send the report.
  const perHour = Math.round(((opponentStats.bonusPercent - measure.bonus) / hours) * 100) / 100;
  return { bonus: { [measure.opponent]: perHour } };
}

/** The bonus levels won so far, one number: the sum of every opponent's bonusPercent (null with no stats). */
export function totalBonusPercent(stats) {
  if (!stats || typeof stats !== "object") {
    return null;
  }
  let total = 0;
  for (const opponentStats of Object.values(stats)) {
    if (opponentStats && isFiniteNumber(opponentStats.bonusPercent)) {
      total = total + opponentStats.bonusPercent;
    }
  }
  return total;
}
