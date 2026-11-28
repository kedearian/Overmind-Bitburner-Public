// worker/dnet/walk.js: walks the labyrinth next door. A won walk pays an augmentation (W1ngs, B00ts,
// H4mmer, St4ff, then the Red Pill in BN15). The passwords are north/east/south/west and every
// answer draws the 3x3 around us (plan/dnet/maze.js reads it).
// Exec args: --labyrinthHost <host>. One walker per lab, never restarted mid-walk: the game keys the
// position by pid, a new process starts at the entrance. So the map goes out as `maze` finds
// {labyrinthHost, map} and a new walker resumes from view.maze when its lab matches.
// Gotchas: no labradar (a walk takes more moves with it); a won walk posts the lab's password
// so a scout can take a session and loot the prize cache. A reload builds a new maze under an
// old saved map: when the map runs out of rooms we drop it and walk on from where we stand.
// The agent row carries `why` (the last hitch) and, on the last row, `end`: won, fullyWalkedNoEnd,
// lostLink=<code> or noAnswer=<n>.

import { PORT, peekAtVersion, post } from "/core/ports.js";
import { makeLog } from "/core/log.js";
import { AGENT_FILES, WIRE_VERSION, findBody, shouldRetire, stampOf } from "/plan/dnet/book.js";
import { RESPONSE_CODE } from "/plan/dnet/solve-data.js";
import { learnView, mapOf, markVisited, mazeFromMap, newMaze, parseMoveMessage, pickMap, planMove } from "/plan/dnet/maze.js";

const SAVE_EVERY = 25; // moves between map finds: at most 25 to redo against ~250 a walk
const CHARISMA_RETRY_MS = 5000; // under the gate a move costs a full authenticate and teaches nothing
const NOTE_MS = 30000; // agent row cadence, as the other drones (50-slot DNET_FIND)
const VIEW_WAIT_MS = 30000; // a fresh walker waits this long for the view's saved map

/** Number(value), or the fallback when that is 0 or NaN. */
function numberOrIfFalsy(value, fallback) {
  const result = Number(value);
  if (result) {
    return result;
  }
  return fallback;
}

/** The value, or the fallback when the value is falsy. */
function valueOrIfFalsy(value, fallback) {
  if (value) {
    return value;
  }
  return fallback;
}

/** The view's stamp, or the empty view itself. */
function viewStamp(view) {
  if (view) {
    return view.stamp;
  }
  return view;
}

function viewNow(ns) {
  return peekAtVersion(ns, PORT["DNET_MAZE"], WIRE_VERSION);
}

/** The maze to start from: the view's saved map of this lab, or a blank one. */
export function startingMaze(view, lab) {
  let savedMaps = view;
  if (view) {
    savedMaps = view.maze;
  }
  const saved = pickMap(savedMaps, null, lab);
  if (saved) {
    return mazeFromMap(saved.map);
  }
  return newMaze();
}

/** @param {NS} ns */
export async function main(ns) {
  ns.disableLog("ALL");
  const options = ns.flags([["labyrinthHost", ""]]);
  const lab = String(valueOrIfFalsy(options.labyrinthHost, ""));
  const thisScript = ns.self();
  const host = thisScript.server;
  const sender = `${host}#walk`;
  const log = makeLog(ns, "dnet-walk", host);
  if (!lab) {
    log.decide("life", "exit", { labyrinthHost: "none" });
    return;
  }
  const ownStamp = stampOf(AGENT_FILES.map((fileName) => ns.read(fileName)));
  let view = viewNow(ns);
  let waited = 0;
  while (!view && waited < VIEW_WAIT_MS) {
    await ns.sleep(2000);
    view = viewNow(ns);
    waited += 2000;
  }
  const maze = startingMaze(view, lab);
  const walkState = {
    labyrinthHost: lab,
    moves: 0,
    blocked: 0,
    at: null,
    won: false,
    done: false,
    misses: 0,
    resets: 0,
    why: "",
    foundPassword: null,
  };
  let mapStart = "fresh";
  if (Object.keys(maze.been).length) {
    mapStart = "resume";
  }
  log.decide("map", mapStart, { labyrinthHost: lab, rooms: Object.keys(maze.been).length });
  let charismaNeeded = 0;
  let savedAt = 0;
  let rowAt = 0;

  function saveMap() {
    const mapData = { labyrinthHost: lab, map: mapOf(maze, walkState.moves) };
    const find = findBody(
      "maze",
      lab,
      sender,
      mapData,
    );
    return post(ns, PORT["DNET_FIND"], find);
  }

  for (;;) {
    view = viewNow(ns);
    if (shouldRetire(ownStamp, viewStamp(view))) {
      saveMap();
      log.decide("life", "retire", { own: valueOrIfFalsy(ownStamp, "none"), moves: walkState.moves });
      return;
    }
    let config = {};
    if (view && view.configuration) {
      config = view.configuration;
    }
    if (config.labyrinth === false) {
      await ns.sleep(15000);
      continue;
    }
    // charisma is the maze's first check; wait, never exit (exiting loses our place)
    if (!charismaNeeded) {
      try {
        charismaNeeded = numberOrIfFalsy(ns.dnet.getServerRequiredCharismaLevel(lab), 0);
      } catch {
        charismaNeeded = 0;
      }
    }
    let charismaHave = 0;
    if (view) {
      charismaHave = numberOrIfFalsy(view.charisma, 0);
    }
    if (charismaNeeded > 0 && charismaHave > 0 && charismaHave < charismaNeeded) {
      log.decide("cha", "wait", { have: Math.round(charismaHave), need: charismaNeeded });
      await ns.sleep(CHARISMA_RETRY_MS);
      continue;
    }
    try {
      await walkOneMove(
        ns,
        lab,
        maze,
        walkState,
      );
    } catch (error) {
      log.error("dnet-walk step", error);
      await ns.sleep(5000);
    }
    if (walkState.won || walkState.done || walkState.moves - savedAt >= SAVE_EVERY) {
      savedAt = walkState.moves;
      saveMap();
    }
    let endReason = null;
    if (walkState.won) {
      endReason = "won";
    } else if (walkState.done) {
      endReason = walkState.why;
    }
    if (endReason || Date.now() - rowAt >= NOTE_MS) {
      rowAt = Date.now();
      const rowData = {
        key: sender,
        role: "walk",
        threads: thisScript.threads,
        labyrinthHost: lab,
        moves: walkState.moves,
        blocked: walkState.blocked,
        why: walkState.why,
        end: endReason,
      };
      const find = findBody(
        "agent",
        host,
        sender,
        rowData,
      );
      post(ns, PORT["DNET_FIND"], find);
    }
    if (walkState.won) {
      const passwordFind = findBody(
        "password",
        lab,
        sender,
        { foundPassword: walkState.foundPassword },
      );
      for (let i = 0; i < 10; i++) {
        if (post(ns, PORT["DNET_FIND"], passwordFind)) {
          break;
        }
        await ns.asleep(500);
      }
    }
    if (walkState.won || walkState.done) {
      let lifeChoice = "stop";
      if (walkState.won) {
        lifeChoice = "won";
      }
      const lifeData = { labyrinthHost: lab, moves: walkState.moves, why: valueOrIfFalsy(walkState.why, "-") };
      log.decide(
        "life",
        lifeChoice,
        lifeData,
        true,
      );
      return;
    }
  }
}

/**
 * One move. The first doubles as a probe: a lab walked this run accepts any authenticate
 * and hands back its password. Otherwise the answer gives our square and surroundings.
 */
export async function walkOneMove(ns, lab, maze, walkState) {
  let move = "north";
  if (walkState.at) {
    const plan = planMove(maze, walkState.at[0], walkState.at[1]);
    if ((!plan || !plan.move) && walkState.resets > 0) {
      walkState.done = true;
      walkState.why = "fullyWalkedNoEnd";
      return;
    }
    if (!plan || !plan.move) {
      // a saved map from another maze (a reload rebuilt it): the game keeps our square per pid, so drop
      // the map and probe from here; a second dead end on our own map is a real one
      Object.assign(maze, newMaze());
      walkState.at = null;
      walkState.resets += 1;
      walkState.why = "staleMap";
      return;
    }
    move = plan.move;
  }
  let answer = null;
  try {
    answer = await ns.dnet.authenticate(lab, move);
  } catch {
    answer = null;
  }
  if (!answer) {
    // a throw is nearly always a vanished server; two more tries, since quitting costs the walk
    walkState.misses += 1;
    walkState.why = `noAnswer=${walkState.misses}`;
    if (walkState.misses >= 3) {
      walkState.done = true;
    } else {
      await ns.sleep(2000);
    }
    return;
  }
  walkState.misses = 0;
  if (answer.success) {
    walkState.won = true;
    if (answer.data === undefined || answer.data === null) {
      walkState.foundPassword = "";
    } else {
      walkState.foundPassword = String(answer.data);
    }
    walkState.why = String(valueOrIfFalsy(answer.message, "")).slice(0, 60);
    return;
  }
  if (answer.code === RESPONSE_CODE.DIRECT_CONNECTION_REQUIRED || answer.code === RESPONSE_CODE.SERVICE_UNAVAILABLE) {
    walkState.done = true;
    walkState.why = `lostLink=${answer.code}`;
    return;
  }
  const where = parseMoveMessage(answer.message);
  if (!where) {
    // the maze's 451 reaches us as a 401 with one of four under-charisma lines (Darknet.ts:163-169,
    // labyrinth.ts:243-248): our charisma is below the gate, so wait as the main loop does
    walkState.why = "unreadableAnswer";
    await ns.sleep(CHARISMA_RETRY_MS);
    return;
  }
  walkState.moves += 1;
  if (!where.moved) {
    walkState.blocked += 1;
  }
  walkState.at = [where.x, where.y];
  markVisited(maze, where.x, where.y);
  learnView(
    maze,
    where.x,
    where.y,
    1,
    answer.data,
  );
}
