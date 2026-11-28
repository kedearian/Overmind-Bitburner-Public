// lobe/go.js: the IPvGO lobe. Plays subnets back to back for the
// bonus the brain ranks highest, and keeps the per-subnet record the brain prices on.
// Moves: MCTS (plan/go/mcts.js) on mctsSizes, expectimax (plan/go/search.js)
// above, both against the game's own AI (plan/go/ai*.js). No cheats.
// Order: requests[] of kind `bonus` {bonus: <faction>, weight} and scale (the node's bonus scale); the lobe picks
// the most weighted bonus a second the game still offers (plan/go/subnet.js: 5x5 for a faction, the bitverse for
// the daemon); a change waits for the game to end (an abandoned game is a loss). Report: value (bonus levels won), supply.bonus (the played
// bonus's measured growth an hour), answers. keep {formatVersion, record} carries the record over installs.
// Gotchas: a script killed mid-await loses the opponent's promise, so the wait races
// patienceMs; a running game is adopted after a restart; the search yields with ns.asleep.
// Known replies (plan/go/known.js): on MCTS boards with no bonus cycles each move reads the playtime clock, the
// search knows the AI's reply at each send tick, and the move goes out on the tick it picked. A reply off the
// prediction is a slip: the rest of that game is the plain search. The report counts known moves and slips.
// RAM ~10.3 GB: getBoardState 4, makeMove 4, base 1.6, getPlayer 0.5, ls 0.2 (the rest 0); legal moves are ours
// (rules.js validMoves), since getValidMoves alone cost 8.

import { startLobe, answerRequests } from "/lobe/kit.js";
import { DEFAULTS } from "/lobe/go-cfg.js";
import { pickSubnet, goSupply, totalBonusPercent } from "/plan/go/subnet.js";
import { readBoard, boardLines, historyOf, scratchFor, opponentByName, winRateOf, DAEMON_SIZE } from "/plan/go/board.js";
import { planPlay } from "/plan/go/search.js";
import { opponentModel } from "/plan/go/ai-moves.js";
import { mctsPlay } from "/plan/go/mcts.js";
import { reasonToReroll, validMoves } from "/plan/go/rules.js";
import { TICK_MS, leadTicks, knownSeeds } from "/plan/go/known.js";
import { errorText, finiteNumberOr } from "/core/helpers.js";

/** The engine a record row was measured with; a row with another tag starts over (old under `before`). */
export const RECORD_ENGINE = "mcts-1";

/** A row from another engine restarts at 0/0, its old totals kept under `before`. Returns a copy. */
export function freshenRecord(record) {
  const fresh = {};
  let rows = {};
  if (record && typeof record === "object") {
    rows = record;
  }
  for (const [key, row] of Object.entries(rows)) {
    if (!row || typeof row !== "object") {
      continue;
    }
    if (row.engine === RECORD_ENGINE) {
      fresh[key] = { ...row };
    } else {
      let engine = row.engine;
      if (!engine) {
        engine = "";
      }
      const before = { engine, wins: finiteNumberOr(row.wins), losses: finiteNumberOr(row.losses) };
      fresh[key] = {
        wins: 0,
        losses: 0,
        engine: RECORD_ENGINE,
        before,
      };
    }
  }
  return fresh;
}

/**
 * Add a finished game to its row (score test is the game's: black wins a tie). An abandoned
 * game is a loss with no score; an adopted one keeps out of the timing. Returns {row, won}.
 */
export function countGame(record, key, status, options = {}) {
  let row = record[key];
  if (!row) {
    row = { wins: 0, losses: 0, engine: RECORD_ENGINE };
  }
  const won = !options.abandoned && finiteNumberOr(status.blackScore) >= finiteNumberOr(status.whiteScore);
  if (won) {
    row.wins += 1;
  }
  else {
    row.losses += 1;
  }
  if (!options.adopted && options.seconds > 0) {
    row.seconds = finiteNumberOr(row.seconds) + options.seconds;
  }
  if (won) {
    row.score = finiteNumberOr(row.score) + finiteNumberOr(status.blackScore);
  } else if (!options.abandoned) {
    // A finished loss pays half its score: keep it for the ranking.
    row.lossScore = finiteNumberOr(row.lossScore) + Math.max(0, finiteNumberOr(status.blackScore));
    row.lossGames = finiteNumberOr(row.lossGames) + 1;
  }
  row.lastScore = `${finiteNumberOr(status.blackScore).toFixed(0)}-${finiteNumberOr(status.whiteScore).toFixed(1)}`;
  record[key] = row;
  return { row, won };
}

/** The opponent's name from ns.enums.FactionName where it has one (the game matches names exactly). */
function nameFor(ns, opponent) {
  const opponentInfo = opponentByName(opponent);
  if (!opponentInfo || !opponentInfo.faction) {
    return opponent;
  }
  let factionNames = null;
  try {
    factionNames = ns.enums.FactionName;
  } catch {
    factionNames = null;
  }
  if (factionNames) {
    const enumName = factionNames[opponentInfo.faction];
    if (enumName) {
      return enumName;
    }
  }
  return opponentInfo.name;
}

/** analysis.getStats (0 GB) trimmed to what the ranking reads, or null. */
function statsOf(ns) {
  let allStats = null;
  try {
    allStats = ns.go.analysis.getStats();
  } catch {
    return null;
  }
  const trimmed = {};
  let statsByName = allStats;
  if (!statsByName) {
    statsByName = {};
  }
  for (const [name, opponentStats] of Object.entries(statsByName)) {
    trimmed[name] = {
      bonusPercent: finiteNumberOr(opponentStats.bonusPercent),
      rep: finiteNumberOr(opponentStats.rep),
      wins: finiteNumberOr(opponentStats.wins),
      losses: finiteNumberOr(opponentStats.losses),
      winStreak: finiteNumberOr(opponentStats.winStreak),
    };
  }
  return trimmed;
}

/** Write down the game that just ended (or was abandoned), then forget it. */
function finish(ns, kit, lobeState, status, abandoned = false) {
  if (!lobeState.opponent || !lobeState.size) {
    return;
  }
  const opponent = lobeState.opponent;
  const key = `${opponent}|${lobeState.size}`;
  const seconds = (Date.now() - lobeState.started) / 1000;
  const gameOptions = { abandoned, adopted: lobeState.adopted, seconds };
  const { row, won } = countGame(lobeState.record, key, status, gameOptions);
  lobeState.games += 1;
  if (won) {
    lobeState.wins += 1;
  }
  let outcome = "lost";
  if (won) {
    outcome = "won";
  }
  else if (abandoned) {
    outcome = "abandoned";
  }
  lobeState.lastGame = `${outcome} ${row.lastScore} vs ${opponent} ${lobeState.size}x${lobeState.size}`;
  let bonusBefore = null;
  if (lobeState.stats && lobeState.stats[opponent]) {
    bonusBefore = lobeState.stats[opponent].bonusPercent;
  }
  const freshStats = statsOf(ns);
  if (freshStats) {
    lobeState.stats = freshStats;
  }
  // The opponent's bonus and win streak after this game: the bonus curve of a cycle.
  let statsAfter = {};
  if (lobeState.stats) {
    const found = lobeState.stats[opponent];
    if (found) {
      statsAfter = found;
    }
  }
  kit.log({
    box: "games",
    opponent,
    size: lobeState.size,
    won,
    abandoned,
    black: finiteNumberOr(status.blackScore),
    white: finiteNumberOr(status.whiteScore),
    seconds: Math.round(seconds * 10) / 10,
    moves: lobeState.moves,
    adopted: lobeState.adopted,
    bonus: finiteNumberOr(statsAfter.bonusPercent),
    streakAfter: finiteNumberOr(statsAfter.winStreak),
  });
  // No bonus moved: the opponent sits out one pick.
  lobeState.skip = "";
  if (lobeState.stats && lobeState.stats[opponent] && lobeState.stats[opponent].bonusPercent === bonusBefore) {
    lobeState.skip = opponent;
  }
  // The supply window has a finished game.
  if (lobeState.measure && lobeState.measure.opponent === opponent) {
    lobeState.measure.games += 1;
  }
  lobeState.opponent = "";
  lobeState.size = 0;
}

/** Open the supply window on a new opponent: its bonus now, the clock now, no game finished yet. */
function measureFrom(lobeState, opponent) {
  if (lobeState.measure && lobeState.measure.opponent === opponent) {
    return;
  }
  let opponentStats = null;
  if (lobeState.stats) {
    opponentStats = lobeState.stats[opponent];
  }
  let bonusNow = 0;
  if (opponentStats) {
    bonusNow = finiteNumberOr(opponentStats.bonusPercent);
  }
  lobeState.measure = {
    opponent,
    at: Date.now(),
    bonus: bonusNow,
    games: 0,
  };
}

/**
 * Open the subnet for the best bonus the brain asks for that the game still offers; a bad deal is thrown back
 * before our first move (free). A refused opponent (the daemon with no pill) sits out refusedMs, so the next
 * request gets its turn.
 */
export function startGame(ns, kit, lobeState, order, config) {
  // The order's requests are read before its scale.
  let requests = order;
  let scale = order;
  if (order) {
    requests = order.requests;
    scale = order.scale;
  }
  const pickContext = {
    refused: lobeState.refused,
    stats: lobeState.stats,
    record: lobeState.record,
    skip: lobeState.skip,
    scale,
    now: Date.now(),
  };
  const { pick } = pickSubnet(requests, pickContext);
  if (!pick) {
    lobeState.mode = "idle";
    lobeState.why = "noRequest";
    return false;
  }
  const chosen = opponentByName(pick.opponent);
  const size = pick.size;
  // The daemon takes any size and the game makes its board 19.
  let askedSize = size;
  if (size === DAEMON_SIZE) {
    askedSize = 13;
  }
  try {
    ns.go.resetBoardState(nameFor(ns, chosen.name), askedSize);
  } catch (error) {
    lobeState.refused[chosen.name] = Date.now() + config.refusedMs;
    lobeState.mode = "idle";
    lobeState.why = `refused=${errorText(error).slice(0, 60)}`;
    return false;
  }
  measureFrom(lobeState, chosen.name);
  Object.assign(lobeState, {
    opponent: chosen.name,
    size,
    komi: finiteNumberOr(ns.go.getGameState().komi),
    moves: 0,
    rerolls: 0,
    opponentPassed: false,
    started: Date.now(),
    adopted: false,
    knownOff: false,
    work: scratchFor(size),
    mode: "play",
  });
  const recordRow = lobeState.record[`${chosen.name}|${size}`];
  let games = 0;
  if (recordRow) {
    games = finiteNumberOr(recordRow.wins) + finiteNumberOr(recordRow.losses);
  }
  kit.decide("subnet", `${chosen.name}|${size}`, { winRate: Math.round(winRateOf(recordRow) * 1000) / 1000, games });
  return true;
}

/**
 * Pick up a game that was already running when this started: its timing is not ours.
 * A game with no AI opponent (a practice board) is not picked up: returns false.
 */
export function adoptRunningGame(ns, lobeState) {
  let opponent = "";
  try {
    opponent = ns.go.getOpponent();
  } catch {
    opponent = "";
  }
  const opponentInfo = opponentByName(opponent);
  if (!opponentInfo) {
    return false;
  }
  let size = ns.go.getBoardState().length;
  if (!size) {
    size = 5;
  }
  Object.assign(lobeState, {
    opponent: opponentInfo.name,
    size,
    komi: finiteNumberOr(ns.go.getGameState().komi),
    moves: 0,
    started: Date.now(),
    adopted: true,
    knownOff: false,
    work: scratchFor(size),
    mode: "play",
  });
  measureFrom(lobeState, lobeState.opponent);
  return true;
}

/** The answer to each bonus request: granted for the game on the board, the rest priced behind it. */
export function answersOf(order, lobeState) {
  let requests = order;
  if (order) {
    requests = order.requests;
  }
  const { skipped } = pickSubnet(requests, { refused: lobeState.refused, now: Date.now() });
  function answerBonus(request) {
    if (lobeState.opponent && request.bonus === lobeState.opponent) {
      return {
        granted: true,
        amount: lobeState.size,
        why: `${lobeState.opponent}|${lobeState.size}`,
        hours: 0,
      };
    }
    let idValue = request.id;
    if (!idValue) {
      idValue = request.kind;
    }
    const requestId = String(idValue);
    if (skipped[requestId]) {
      return { granted: false, why: skipped[requestId], hours: null };
    }
    // Behind until the brain re-ranks: no fixed delay.
    let why = "idle";
    if (lobeState.opponent) {
      why = `behind bonus:${lobeState.opponent}`;
    }
    return { granted: false, why, hours: null };
  }
  return answerRequests(order, { bonus: answerBonus });
}

/** MCTS on the configured sizes, against an opponent the AI port knows. */
function mctsOn(config, opponent, size) {
  let sizeList = config.mctsSizes;
  if (!sizeList) {
    sizeList = [5];
  }
  const mctsSizes = sizeList.map(Number);
  if (!mctsSizes.includes(Number(size))) {
    return false;
  }
  return Boolean(opponentModel(opponent));
}

/** Drive a search generator, giving the browser its thread between slices. */
async function drive(ns, job) {
  let step = job.next();
  while (!step.done) {
    await ns.asleep(0);
    step = job.next();
  }
  return step.value;
}

/** The MCTS budget of this move in ms: mctsMs (400 when unset), times the opening scale on the first moves. */
function mctsMsFor(config, moves) {
  let budgetMs = 400;
  if (finiteNumberOr(config.mctsMs) > 0) {
    budgetMs = config.mctsMs;
  }
  const openingScale = finiteNumberOr(config.mctsOpeningScale, 4);
  if (moves < finiteNumberOr(config.mctsOpeningPlies, 2) && openingScale > 0) {
    return budgetMs * openingScale;
  }
  return budgetMs;
}

/** The playtime clock (Player.totalPlaytime), or null when it cannot be read. */
function playtimeNow(ns) {
  try {
    return ns.getPlayer().totalPlaytime;
  } catch {
    return null;
  }
}

/**
 * The clock for a known-reply move: {playtime, steppedAt, lead, seeds}, read 100 ms after the clock steps.
 * Null for the plain search: turned off, a slip this game, no MCTS here, bonus cycles (the AI then waits 40 ms,
 * not measured), or a clock that does not step within a second or steps again during the 100 ms.
 */
async function knownClock(ns, lobeState, config, board, status) {
  if (config.knownReplies === false || lobeState.knownOff || finiteNumberOr(status.bonusCycles) > 0) {
    return null;
  }
  if (!opponentModel(lobeState.opponent) || !mctsOn(config, lobeState.opponent, board.size)) {
    return null;
  }
  const before = playtimeNow(ns);
  if (before === null) {
    return null;
  }
  const giveUpAt = Date.now() + 1000;
  let playtime = before;
  while (playtime === before) {
    if (Date.now() > giveUpAt) {
      return null;
    }
    await ns.asleep(10);
    playtime = playtimeNow(ns);
  }
  const steppedAt = Date.now();
  await ns.asleep(100);
  if (playtimeNow(ns) !== playtime) {
    return null;
  }
  const lead = leadTicks(mctsMsFor(config, lobeState.moves));
  return { playtime, steppedAt, lead, seeds: knownSeeds(playtime, lead) };
}

/**
 * Wait for the send tick of the planned wait, 100 ms into it. True when the clock shows that tick; a clock one
 * tick behind is waited on for up to 150 ms more, then 100 ms after its step.
 */
async function waitForSendTick(ns, clock, waitTicks) {
  const ticks = clock.lead + waitTicks;
  const sendPlaytime = clock.playtime + TICK_MS * ticks;
  const sendAt = clock.steppedAt + TICK_MS * ticks + 100;
  await ns.asleep(Math.max(0, sendAt - Date.now()));
  let playtime = playtimeNow(ns);
  if (playtime === sendPlaytime - TICK_MS) {
    const giveUpAt = Date.now() + 150;
    while (playtime === sendPlaytime - TICK_MS && Date.now() < giveUpAt) {
      await ns.asleep(10);
      playtime = playtimeNow(ns);
    }
    await ns.asleep(100);
    playtime = playtimeNow(ns);
  }
  return playtime === sendPlaytime;
}

/** The AI's reply as a point (-1 a pass), or null for any other answer. */
function replyPoint(result, size) {
  if (result.type === "move") {
    return result.x * size + result.y;
  }
  if (result.type === "pass") {
    return -1;
  }
  return null;
}

/** A known-reply move gone wrong: the rest of the game is the plain search, and the slip is counted and logged. */
function slip(kit, lobeState, why) {
  lobeState.knownOff = true;
  lobeState.known.slips += 1;
  kit.log({ box: "decisions", line: kit.line("go", "slip", { why, move: lobeState.moves }) });
}

/** Our move: MCTS where it runs, else expectimax against the model (one ply without one). */
async function choose(ns, lobeState, config, board, legal, status, seenBoards, clock) {
  const model = opponentModel(lobeState.opponent);
  const base = {
    komi: status.komi,
    opponentPassed: lobeState.opponentPassed === true,
    work: lobeState.work,
    model,
    history: seenBoards,
    sliceMs: config.sliceMs,
  };
  if (model && mctsOn(config, lobeState.opponent, board.size)) {
    try {
      let budgetMs = 400;
      if (finiteNumberOr(config.mctsMs) > 0) {
        budgetMs = config.mctsMs;
      }
      let seeds = null;
      if (clock) {
        seeds = clock.seeds;
      }
      const mctsOptions = {
        ...base,
        playouts: Math.max(0, finiteNumberOr(config.mctsPlayouts)),
        budgetMs,
        moveNumber: lobeState.moves,
        openingPlies: finiteNumberOr(config.mctsOpeningPlies, 2),
        openingScale: finiteNumberOr(config.mctsOpeningScale, 4),
        earlyStop: config.mctsEarlyStop !== false,
        knownSeeds: seeds,
      };
      return await drive(ns, mctsPlay(board, legal, mctsOptions));
    } catch (error) {
      // Expectimax answers this move.
      lobeState.engineWhy = `mctsFailed=${errorText(error).slice(0, 40)}`;
    }
  }
  let searchBudgetMs = 250;
  if (finiteNumberOr(config.searchMs) > 0) {
    searchBudgetMs = config.searchMs;
  }
  const searchOptions = {
    ...base,
    width: finiteNumberOr(config.searchWidth, 8),
    plies: finiteNumberOr(config.searchPlies, 4),
    samples: finiteNumberOr(config.opponentSamples, 12),
    maxSamples: finiteNumberOr(config.opponentSamplesMax, 48),
    budgetMs: searchBudgetMs,
  };
  return drive(ns, planPlay(board, legal, searchOptions));
}

/** The game's answer, or null when it stays silent for patienceMs (a lost promise, or an AI that never answers). */
function answerOf(ns, config, promise) {
  const silence = ns.asleep(config.patienceMs).then(() => null);
  return Promise.race([promise, silence]);
}

/**
 * Write a silent game down as an abandoned loss and open the next one. With no subnet to open,
 * the silent game stays dropped: it is not adopted again until it ends or a subnet replaces it.
 */
function abandon(ns, kit, lobeState, order, config) {
  finish(ns, kit, lobeState, ns.go.getGameState(), true);
  kit.log({ box: "decisions", line: kit.line("go", "abandon", { silentMs: config.patienceMs }) });
  lobeState.dropped = !startGame(ns, kit, lobeState, order, config);
}

/**
 * Throw a fresh board back before our first move. The wait comes first: a reset in the same
 * game tick deals the same offline nodes. The board is read again after the wait, and kept if
 * a move was made meanwhile or the reason is gone.
 */
async function rerollBoard(ns, kit, lobeState, config) {
  lobeState.rerolls = finiteNumberOr(lobeState.rerolls) + 1;
  await ns.asleep(config.rerollWaitMs);
  let pastBoards = ns.go.getMoveHistory();
  if (!pastBoards) {
    pastBoards = [];
  }
  if (pastBoards.length > 0) {
    return;
  }
  const rerollReason = reasonToReroll(readBoard(ns.go.getBoardState()));
  if (!rerollReason) {
    return;
  }
  let askedSize = lobeState.size;
  if (askedSize === DAEMON_SIZE) {
    askedSize = 13;
  }
  try {
    ns.go.resetBoardState(nameFor(ns, lobeState.opponent), askedSize);
  } catch {
    return;
  }
  lobeState.komi = finiteNumberOr(ns.go.getGameState().komi);
  const why = rerollReason.replace(/\s+/g, "_").slice(0, 40);
  kit.log({ box: "decisions", line: kit.line("go", "reroll", { why }) });
}

/** One turn: read the game, wait for the AI, or move. Ends a game into the record. */
export async function playTurn(ns, kit, lobeState, order, config) {
  const status = ns.go.getGameState();
  if (status.currentPlayer === "None") {
    finish(ns, kit, lobeState, status);
    lobeState.dropped = false;
  }
  // a go-pause-<end ms>.txt on home before its end: the game in play ends, then no game starts and none is adopted
  const paused = !lobeState.opponent && ns.ls("home", "go-pause-").some((name) => Number(name.replace(/\D/g, "")) > Date.now());
  if (paused) {
    lobeState.mode = "pause";
    lobeState.why = "paused by go-pause on home";
    return;
  }
  if (status.currentPlayer === "None") {
    startGame(ns, kit, lobeState, order, config);
    return;
  }
  lobeState.mode = "play";
  if (!lobeState.opponent) {
    let cannotPlay = lobeState.dropped;
    if (!cannotPlay) {
      cannotPlay = !adoptRunningGame(ns, lobeState);
    }
    if (cannotPlay) {
      // A requested subnet replaces a game we cannot play or dropped.
      startGame(ns, kit, lobeState, order, config);
      return;
    }
  }
  if (status.currentPlayer === "White") {
    const opponentMove = ns.go.opponentNextTurn(false).then((reply) => {
      if (reply) {
        return reply;
      }
      return { type: "pass" };
    });
    const answered = await answerOf(ns, config, opponentMove);
    if (!answered) {
      abandon(ns, kit, lobeState, order, config);
    }
    else {
      lobeState.opponentPassed = answered.type === "pass";
    }
    return;
  }
  const columns = ns.go.getBoardState();
  const board = readBoard(columns);
  if (!lobeState.work || lobeState.work.size !== board.size) {
    lobeState.work = scratchFor(board.size);
  }
  let pastBoards = ns.go.getMoveHistory();
  if (!pastBoards) {
    pastBoards = [];
  }
  const seenBoards = historyOf(pastBoards);
  // A board with any move in its history is never reset: the reset would count a loss.
  if (pastBoards.length === 0 && lobeState.moves === 0 && finiteNumberOr(lobeState.rerolls) < config.maxRerolls) {
    if (reasonToReroll(board)) {
      await rerollBoard(ns, kit, lobeState, config);
      return;
    }
  }
  // getValidMoves' rule at 0 GB (it costs 8).
  const legal = validMoves(board, seenBoards);
  const clock = await knownClock(ns, lobeState, config, board, status);
  const plan = await choose(ns, lobeState, config, board, legal, status, seenBoards, clock);
  // The game can move while we think (a reset from the screen, a game over).
  const statusNow = ns.go.getGameState();
  const columnsNow = ns.go.getBoardState();
  if (statusNow.currentPlayer !== "Black" || columnsNow.join("") !== columns.join("")) {
    lobeState.lastMove = "boardChanged";
    return;
  }
  lobeState.komi = status.komi;
  lobeState.margin = null;
  if (plan.base) {
    lobeState.margin = plan.base.margin;
  }
  lobeState.board = boardLines(board);
  let knownReplies = null;
  if (clock && plan.waitTicks !== undefined) {
    knownReplies = plan.knownReplies;
    lobeState.known.waits += plan.waitTicks;
    const onTime = await waitForSendTick(ns, clock, plan.waitTicks);
    if (!onTime) {
      knownReplies = null;
      slip(kit, lobeState, "lateTick");
    }
  }
  let result;
  if (plan.move) {
    lobeState.lastMove = `${plan.move.x},${plan.move.y}`;
    result = await answerOf(ns, config, ns.go.makeMove(plan.move.x, plan.move.y));
  } else {
    let reason = "";
    if (plan.reason) {
      reason = String(plan.reason);
    }
    lobeState.lastMove = `pass:${reason.slice(0, 40)}`;
    result = await answerOf(ns, config, ns.go.passTurn());
  }
  lobeState.moves += 1;
  if (!result) {
    abandon(ns, kit, lobeState, order, config);
    return;
  }
  if (result.type === "gameOver") {
    finish(ns, kit, lobeState, ns.go.getGameState());
    return;
  }
  if (knownReplies) {
    lobeState.known.moves += 1;
    const point = replyPoint(result, board.size);
    if (point !== null && !knownReplies.includes(point)) {
      slip(kit, lobeState, "reply");
    }
  }
  lobeState.opponentPassed = result.type === "pass";
}

/** The report body: the whole state (record, stats, the game in play, minutes played under a run order). */
export function buildReportState(lobeState) {
  let game = null;
  if (lobeState.opponent) {
    game = {
      opponent: lobeState.opponent,
      size: lobeState.size,
      moves: lobeState.moves,
      komi: lobeState.komi,
      margin: lobeState.margin,
      adopted: lobeState.adopted,
    };
  }
  // Whole minutes: the supply window, not a report a tick.
  let runMinutes = 0;
  if (lobeState.runSince) {
    runMinutes = Math.round((Date.now() - lobeState.runSince) / 60000);
  }
  // rates: {opponent: bonus points an hour}, each opponent's last measured supply this cycle (the supply names the played one only); record only.
  let board = null;
  if (lobeState.board) {
    board = lobeState.board;
  }
  let rates = null;
  if (lobeState.rates) {
    rates = lobeState.rates;
  }
  return {
    formatVersion: 1,
    engine: RECORD_ENGINE,
    record: lobeState.record,
    stats: lobeState.stats,
    game,
    games: lobeState.games,
    wins: lobeState.wins,
    last: lobeState.lastGame,
    board,
    rates,
    runMin: runMinutes,
    known: lobeState.known,
  };
}

/** @param {NS} ns */
export async function main(ns) {
  const kit = startLobe(ns, { name: "go", reportMs: DEFAULTS.reportMs });
  let config = { ...DEFAULTS };
  const lobeState = {
    record: {},
    stats: null,
    seeded: false,
    opponent: "",
    size: 0,
    komi: 0,
    moves: 0,
    games: 0,
    wins: 0,
    started: Date.now(),
    adopted: false,
    opponentPassed: false,
    dropped: false,
    work: null,
    lastGame: "",
    lastMove: "",
    margin: null,
    board: null,
    mode: "wait",
    why: "",
    stuck: 0,
    lastErrorText: "",
    errorShownAt: 0,
    engineWhy: "",
    refused: {},
    measure: null,
    runSince: 0,
    knownOff: false,
    known: { moves: 0, slips: 0, waits: 0 },
  };
  for (;;) {
    // No order yet: look again soon.
    let waitMs = 500;
    if (lobeState.mode === "play") {
      waitMs = config.turnMs;
    } else if (lobeState.seeded) {
      waitMs = config.idleMs;
    }
    await kit.tick(waitMs);
    const order = kit.order;
    if (kit.stopping) {
      // A game in play stays on the board; the next start adopts it.
      let stopWhy = kit.stopWhy;
      if (!stopWhy) {
        stopWhy = "stop";
      }
      kit.bye(stopWhy);
      return;
    }
    if (order) {
      let orderConfig = order.configuration;
      if (!orderConfig) {
        orderConfig = {};
      }
      config = { ...DEFAULTS, ...orderConfig };
    }
    for (const job of kit.jobs) {
      kit.done(job.id, false, "unknownCmd");
    }
    if (!order) {
      continue;
    }
    if (!lobeState.seeded) {
      let kept = null;
      if (order.keep && typeof order.keep === "object") {
        kept = order.keep;
      }
      let keptRecord = kept;
      if (kept) {
        keptRecord = kept.record;
      }
      lobeState.record = freshenRecord(keptRecord);
      try {
        lobeState.stats = statsOf(ns);
      } catch {
        lobeState.stats = null;
      }
      lobeState.seeded = true;
    }
    try {
      ns.go.getGameState();
    } catch {
      const noApiState = {
        formatVersion: 1,
        engine: RECORD_ENGINE,
        record: lobeState.record,
        stats: null,
        game: null,
      };
      kit.report(noApiState, { mode: "noApi", why: "noApi", keep: { formatVersion: 1, record: lobeState.record } });
      lobeState.mode = "noApi";
      lobeState.runSince = 0;
      continue;
    }
    if (!lobeState.runSince) {
      lobeState.runSince = Date.now();
    }
    try {
      await playTurn(ns, kit, lobeState, order, config);
      lobeState.stuck = 0;
    } catch (error) {
      const message = errorText(error);
      // One log line a minute per message.
      if (message !== lobeState.lastErrorText || Date.now() - lobeState.errorShownAt > 60000) {
        kit.error("turn", error);
      }
      lobeState.lastErrorText = message;
      lobeState.errorShownAt = Date.now();
      lobeState.stuck += 1;
      if (lobeState.stuck >= 3 && lobeState.opponent) {
        // The game moved under us: a fresh subnet always recovers.
        lobeState.stuck = 0;
        const opponentName = nameFor(ns, lobeState.opponent);
        let size = lobeState.size;
        if (lobeState.size === DAEMON_SIZE) {
          size = 13;
        }
        let status = {};
        try {
          status = ns.go.getGameState();
        } catch {
          // Scored as 0-0.
        }
        finish(ns, kit, lobeState, status, true);
        try {
          ns.go.resetBoardState(opponentName, size);
        } catch {
          // The next turn reads again.
        }
      }
    }
    let why = lobeState.why;
    if (lobeState.mode === "play") {
      why = `${lobeState.opponent}|${lobeState.size} move=${lobeState.moves} ${lobeState.lastMove}`.trim();
    }
    const supply = goSupply(lobeState.measure, lobeState.stats, Date.now());
    if (supply) {
      lobeState.rates = { ...lobeState.rates, ...supply.bonus };
    }
    const doing = { opponent: null, size: null, move: null };
    if (lobeState.opponent) {
      doing.opponent = lobeState.opponent;
    }
    if (lobeState.size) {
      doing.size = lobeState.size;
    }
    if (lobeState.lastMove) {
      doing.move = lobeState.lastMove;
    }
    let reportWhy = why;
    if (lobeState.engineWhy) {
      reportWhy = lobeState.engineWhy;
    }
    kit.report(buildReportState(lobeState), {
      mode: lobeState.mode,
      why: reportWhy.slice(0, 80),
      value: totalBonusPercent(lobeState.stats),
      supply,
      answers: answersOf(order, lobeState),
      doing,
      keep: { formatVersion: 1, record: lobeState.record },
    });
    lobeState.engineWhy = "";
  }
}
