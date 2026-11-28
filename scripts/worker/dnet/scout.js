// worker/dnet/scout.js: cracks its neighbors and copies the agents onto each one it opens.
// Authenticate, heartbleed and exec all need a direct link, so the tree spreads a scout per row; a session is per pid, and a dead scout's parent restarts it.
// Exec args: none (the lobe starts the first on darkweb; each scout starts its children). Reads only view = DNET_MAZE (null:
// built-in defaults, never retire); writes only finds: password, clue, loose, held, drop, claim, release, agent. Copies AGENT_FILES, nothing else.
// The picks and sizes are the lobe's policy (plan/dnet/policy.js), the crack itself plan/dnet/crack.js.
// Blocked RAM goes to free.js drones started here (this host's, then the neighbors' by policy.js freePlan; every host
// linked to a block frees it and the looter here stands down for the room); while the dig stalls under an air gap
// (view.push) a push.js drone moves the best neighbor down from this host, the push pad, whose looter and free drones
// go home first so the push gets their room. The walker's host sends them home too: the walker launches once.
// Gotchas: no setStasisLink (12 GB, link.js) and no backdoors (each past a free few slows every auth 7%). Claims are advisory.
// The looter and free drones here stand down via STAND_FILE.

import { PORT, peekAtVersion, postOrKeep } from "/core/ports.js";
import { makeLog } from "/core/log.js";
import { AGENT_SCRIPTS, AGENT_FILES, STAND_FILE, WIRE_VERSION, findBody, shouldRetire, stampOf } from "/plan/dnet/book.js";
import { MODEL, threadCap } from "/plan/dnet/solve.js";
import { AGENT_DEFAULTS, claimedByOther, knownPassword, pickCrackTargets, promoteRows, promoteThreadsHere, walkThreads, dronesOn, freePlan, isPushPad, pickPush, isPadRow, FREE_STAND_GB, LAUNCH_COUNT_MS } from "/plan/dnet/policy.js";
import { crackServer, markHeld, openWithKnownPassword, resumeSession, harvestLog } from "/plan/dnet/crack.js";

// Agent row cadence: ~250 hosts' rows against the 50-slot DNET_FIND (Settings.ts:41); agentStaleMs 90 s outlives two misses
const NOTE_MS = 30000;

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

/** Post a find; password/clue/held finds that miss wait in the outbox for the next pass. */
function sendFind(ns, scout, find, keep) {
  return postOrKeep(
    ns,
    PORT["DNET_FIND"],
    scout.outbox,
    find,
    keep,
  );
}

/** @param {NS} ns */
export async function main(ns) {
  ns.disableLog("ALL");
  const thisScript = ns.self();
  const host = thisScript.server;
  const scout = {
    host,
    by: `${host}#scout`,
    threads: Math.max(1, thisScript.threads),
    log: makeLog(ns, "dnet-scout", host),
    mine: {},
    held: {},
    dropped: {},
    launched: {},
    outbox: [],
    logsAt: 0,
    notedAt: 0,
    depth: null,
    blocked: null,
    near: {},
    tallies: {
      cracked: 0,
      failed: 0,
      skipped: 0,
      placed: 0,
      freed: 0,
      copied: 0,
    },
    act: "start",
    note: "",
  };

  // plan/dnet/crack.js works through these: the bus and the ns.dnet calls are the worker's, so the plan file stays pure
  function sendForCrack(find, keep) {
    return sendFind(
      ns,
      scout,
      find,
      keep,
    );
  }
  async function tryAuthenticate(hostName, password) {
    try {
      return await ns.dnet.authenticate(hostName, password);
    } catch {
      return null;
    }
  }
  function trySession(hostName, password) {
    try {
      return ns.dnet.connectToSession(hostName, password);
    } catch {
      return null;
    }
  }
  async function tryBleedLogs(hostName, lineCount) {
    try {
      return await ns.dnet.heartbleed(hostName, { logsToCapture: lineCount });
    } catch {
      return null;
    }
  }
  scout.send = sendForCrack;
  scout.auth = tryAuthenticate;
  scout.session = trySession;
  scout.logs = tryBleedLogs;

  const ownStamp = stampOf(AGENT_FILES.map((fileName) => ns.read(fileName)));
  // crack.js checks between batches
  function shouldStop() {
    let liveView = peekAtVersion(ns, PORT["DNET_MAZE"], WIRE_VERSION);
    if (!liveView) {
      liveView = {};
    }
    return shouldRetire(ownStamp, liveView.stamp);
  }
  scout.stop = shouldStop;

  function postAgentRow(keep) {
    const rowData = {
      key: scout.by,
      role: "scout",
      threads: scout.threads,
      act: scout.act,
      held: scout.note.slice(0, 90),
      depth: scout.depth,
      near: scout.near,
      ...scout.tallies,
    };
    const find = findBody(
      "agent",
      host,
      scout.by,
      rowData,
    );
    return sendFind(
      ns,
      scout,
      find,
      keep,
    );
  }

  postAgentRow(true); // the first row carries zero counts: the lobe's start log counts from it
  for (;;) {
    const view = peekAtVersion(ns, PORT["DNET_MAZE"], WIRE_VERSION);
    if (shouldRetire(ownStamp, viewStamp(view))) {
      scout.log.decide("life", "retire", { own: valueOrIfFalsy(ownStamp, "none"), live: view.stamp });
      return;
    }
    let viewConfig = {};
    if (view && view.configuration) {
      viewConfig = view.configuration;
    }
    const config = { ...AGENT_DEFAULTS, ...viewConfig };
    try {
      await onePass(
        ns,
        scout,
        view,
        config,
      );
    } catch (error) {
      scout.log.error("dnet-scout pass", error);
      scout.act = "recovering";
    }
    if (Date.now() - scout.notedAt >= NOTE_MS) {
      scout.notedAt = Date.now();
      postAgentRow(false);
    }
    await ns.sleep(Math.max(1000, numberOrIfFalsy(config.agentPassMs, 5000)));
  }
}

/** Claim a host for this scout (false when another holds it). Advisory: a lost race costs attempts. */
function claim(ns, scout, view, hostName, config) {
  if (claimedByOther(
    view,
    hostName,
    scout.by,
    Date.now(),
  )) {
    return false;
  }
  const find = findBody(
    "claim",
    hostName,
    scout.by,
    { until: Date.now() + config.claimMs },
  );
  sendFind(
    ns,
    scout,
    find,
    false,
  );
  return true;
}

function release(ns, scout, hostName) {
  const find = findBody(
    "release",
    hostName,
    scout.by,
    null,
  );
  return sendFind(
    ns,
    scout,
    find,
    false,
  );
}

/** The row's `near`: a blocked host in reach with its RAM and difficulty, so the lobe counts hosts no scout stands on. */
function noteBlock(ns, scout, name, details) {
  if (details && Number(details.blockedRam) > 0) {
    scout.near[name] = {
      ramGigabytes: Number(details.blockedRam),
      maxGb: tryGameRead(() => ns.getServerMaxRam(name), null),
      difficulty: Number(details.difficulty),
    };
  }
}

/** True when this host or a rooted neighbor holds a block of FREE_STAND_GB or more. */
function hasBigBlock(scout, targets) {
  if (valueOrIfFalsy(scout.blocked, 0) >= FREE_STAND_GB) {
    return true;
  }
  for (const neighbor of targets) {
    if (neighbor.rooted && neighbor.details && Number(neighbor.details.blockedRam) >= FREE_STAND_GB) {
      return true;
    }
  }
  return false;
}

/**
 * One sweep: (1) everything that costs one call or none (logs, labyrinth, sessions, known passwords, staffing: a
 * migrated server takes its agents along, so re-placing comes first); (2) at most one crack, since a low-charisma
 * crack can take minutes; (3) the free drone, the stand file, the push, the looter and propaganda here.
 */
async function onePass(ns, scout, view, config) {
  const host = scout.host;
  const neighbors = valueOrIfFalsy(ns.dnet.probe(), []);
  let charisma = 0;
  if (view) {
    charisma = numberOrIfFalsy(view.charisma, 0);
  }
  // the net writes its log every logTrafficInterval s; reading faster buys nothing.
  // Claimed: a read REMOVES the lines another scout's crack may be waiting on.
  const hostDetails = ns.dnet.getServerDetails(host);
  // the agent row carries this host's row (the Eye's dig line)
  if (hostDetails) {
    scout.depth = Number(hostDetails.depth);
    scout.blocked = numberOrIfFalsy(hostDetails.blockedRam, 0);
  } else {
    scout.depth = null;
    scout.blocked = null;
  }
  scout.near = {};
  noteBlock(
    ns,
    scout,
    host,
    hostDetails,
  );
  let trafficValue = hostDetails;
  if (hostDetails) {
    trafficValue = hostDetails.logTrafficInterval;
  }
  const trafficInterval = numberOrIfFalsy(trafficValue, 30);
  const harvestEveryMs = Math.max(20000, trafficInterval * 4000);
  if (Date.now() - scout.logsAt > harvestEveryMs) {
    const claimed = claim(
      ns,
      scout,
      view,
      host,
      config,
    );
    if (claimed) {
      scout.logsAt = Date.now();
      await harvestLog(
        ns,
        scout,
        host,
        neighbors,
      );
      release(ns, scout, host);
    }
  }
  const targets = [];
  for (const name of neighbors) {
    const details = tryGameRead(() => ns.dnet.getServerDetails(name), null);
    if (!details || !details.isOnline) {
      continue;
    }
    noteBlock(
      ns,
      scout,
      name,
      details,
    );
    const known = knownPassword(scout, view, name);
    const rooted = tryGameRead(() => ns.hasRootAccess(name), false) === true;
    const scouted = tryGameRead(() => ns.isRunning(AGENT_SCRIPTS.scout, name), false) === true;
    targets.push({
      name,
      details,
      known,
      rooted,
      scouted,
    });
  }
  // settle and the drones below keep this host's room for the push
  scout.pad = false;
  if (view && view.push) {
    scout.pad = isPushPad(targets, view.push);
  }
  let labSeen = "";
  for (const neighbor of targets) {
    // the labyrinth has no password to crack: it is walked, from here (direct link)
    if (neighbor.details.modelId === MODEL.LABYRINTH && neighbor.known === undefined) {
      const charismaNeeded = numberOrIfFalsy(neighbor.details.requiredCharismaSkill, 0);
      if (charisma > 0 && charisma < charismaNeeded) {
        scout.note = `${neighbor.name} cha=${Math.round(charisma)} need=${charismaNeeded}`;
        continue;
      }
      const walkerHere = walkerFor(
        ns,
        scout,
        view,
        neighbor.name,
        config,
        targets,
      );
      if (walkerHere) {
        labSeen = neighbor.name;
      }
      continue;
    }
    let opened = false;
    if (neighbor.rooted) {
      opened = resumeSession(ns, scout, neighbor);
    } else if (neighbor.known !== undefined) {
      const claimed = claim(
        ns,
        scout,
        view,
        neighbor.name,
        config,
      );
      if (claimed) {
        opened = await openWithKnownPassword(ns, scout, neighbor);
        release(ns, scout, neighbor.name);
      }
    }
    if (!opened) {
      continue;
    }
    neighbor.done = true;
    settle(
      ns,
      scout,
      view,
      neighbor,
      config,
    );
  }
  let dig = null;
  if (view && Number.isFinite(view.dig)) {
    dig = view.dig;
  }
  let viewHeld = {};
  if (view && view.held) {
    viewHeld = view.held;
  }
  const held = { ...viewHeld, ...scout.held };
  const { picks, holds } = pickCrackTargets(
    targets,
    held,
    charisma,
    scout.threads,
    config,
    dig,
    Date.now(),
  );
  for (const hold of holds) {
    markHeld(
      ns,
      scout,
      hold.name,
      hold.details,
      hold.need,
      hold.why,
      hold.retry,
      hold.kind,
    );
  }
  for (const pick of picks) {
    const claimed = claim(
      ns,
      scout,
      view,
      pick.name,
      config,
    );
    if (!claimed) {
      continue;
    }
    const opened = await crackServer(
      ns,
      scout,
      view,
      pick,
      config,
      charisma,
    );
    release(ns, scout, pick.name);
    if (opened) {
      settle(
        ns,
        scout,
        view,
        pick,
        config,
      );
    }
    break;
  }
  // the free drone here: the pad frees its own block only (the push takes that room next; padBusy waits for it), any
  // other host whatever is in reach. `freeingHere` reads isRunning, not the view, whose rows lag a pass.
  const freeingHere = freeHere(ns, host, targets);
  let freeOrder = null;
  if (scout.pad) {
    if (scout.blocked > 0) {
      freeOrder = freePlan(
        host,
        scout.blocked,
        [],
        freeingHere,
        freeRam(ns, host),
        ns.getScriptRam(AGENT_SCRIPTS.free, host),
        config,
      );
    }
  } else {
    let labRow = null;
    if (view) {
      labRow = view.labRow;
    }
    freeOrder = freePlan(
      host,
      valueOrIfFalsy(scout.blocked, 0),
      targets,
      freeingHere,
      freeRam(ns, host),
      ns.getScriptRam(AGENT_SCRIPTS.free, host),
      config,
      labRow,
    );
  }
  // the looter (any stand) and the free drones ("push" off the pad's own block, "walk:") read this and exit themselves: no
  // 0.5 GB ns.kill anywhere. "free" = a block in reach: a free thread (2.7 GB) pays 10 x 1.1^(difficulty+1) charisma exp a
  // call against a phishing thread's (5.9 GB) 50 x (p + (1 - p) / 4), p = 0.05 (200 + cha) / 200: more exp from difficulty 6 up
  // ...only for a block of FREE_STAND_GB or more: a small host's 0 to 2 GB block clears in seconds beside the looter
  const bigBlock = hasBigBlock(scout, targets);
  let stand = "";
  if (labSeen) {
    stand = `walk:${labSeen}`;
  } else if (scout.pad) {
    stand = "push";
  } else if ((freeOrder || freeingHere.size) && bigBlock) {
    stand = "free";
  }
  if (String(valueOrIfFalsy(ns.read(STAND_FILE), "")) !== stand) {
    ns.write(STAND_FILE, stand, "w");
  }
  scout.log.decide("stand", valueOrIfFalsy(stand, "none"), { labyrinthHost: valueOrIfFalsy(labSeen, "-") });
  // the push waits until the pad's looter and free drones are gone, then takes their room in one launch; a pad under 64 GB also waits for its own block to free 3 threads' room
  let pushOrder = null;
  if (view && view.push) {
    const pushDrones = dronesOn(view.agents, "push");
    const roomHere = freeRam(ns, host);
    const pushGb = ns.getScriptRam(AGENT_SCRIPTS.push, host);
    let padBlockedGb = 0;
    if (ns.getServerMaxRam(host) < 64) {
      padBlockedGb = valueOrIfFalsy(scout.blocked, 0);
    }
    pushOrder = pickPush(
      targets,
      view.push,
      pushDrones,
      charisma,
      roomHere,
      pushGb,
      config,
      padBlockedGb,
    );
  }
  if (pushOrder && !padBusy(ns, host, targets)) {
    startDrone(
      ns,
      scout,
      AGENT_SCRIPTS.push,
      "push",
      pushOrder.name,
      pushOrder.threads,
      [pushOrder.name, pushOrder.calls],
    );
  }
  // the looter first, then the free drone takes the rest
  if (!labSeen && !stand) {
    placeLooterHere(ns, scout, config);
  }
  if (freeOrder && freeOrder.threads > 0 && !labSeen) {
    // threads 0: the looter leaves first
    startDrone(
      ns,
      scout,
      AGENT_SCRIPTS.free,
      "free",
      freeOrder.target,
      freeOrder.threads,
      [freeOrder.target],
    );
  }
  if (!labSeen) {
    promoteHere(
      ns,
      scout,
      view,
      config,
    );
  }
  if (labSeen) {
    scout.act = `walk:${labSeen}`;
  } else {
    scout.act = `watch:${targets.length}`;
  }
}

/**
 * Copy AGENT_FILES to an opened neighbor and start scout + looter there. Scout first with one looter thread's room
 * kept.
 * Depth compounds, threads don't. A neighbor still under its block gets a free drone from here (our threads,
 * its RAM), or, with room for one free thread but no scout, a foothold free drone standing on the block itself.
 * The lab links to row labRow (NetworkGenerator.ts:225-229); a scout from the row above on stays at scoutThreads so
 * the walker gets the RAM (view.labRow null: no lab row known, no cap). A scouted host places its own looter, under no stand.
 */
function settle(ns, scout, view, neighbor, config) {
  const target = neighbor.name;
  const scouted = tryGameRead(() => ns.isRunning(AGENT_SCRIPTS.scout, target), false);
  const looted = tryGameRead(() => ns.isRunning(AGENT_SCRIPTS.loot, target), false);
  if (scouted && looted) {
    return;
  }
  const lootGb = ns.getScriptRam(AGENT_SCRIPTS.loot, scout.host);
  const scoutGb = ns.getScriptRam(AGENT_SCRIPTS.scout, scout.host);
  if (!lootGb || !scoutGb) {
    return;
  }
  const maxGb = tryGameRead(() => ns.getServerMaxRam(target), 0);
  if (maxGb < Math.min(lootGb, scoutGb)) {
    return;
  }
  const room = freeRam(ns, target);
  let roomNeeded = 0;
  if (!scouted) {
    roomNeeded += scoutGb;
  }
  if (!looted) {
    roomNeeded += lootGb;
  }
  if (!scout.pad && room < roomNeeded) {
    const blockedThere = valueOrIfFalsy(tryGameRead(() => ns.dnet.getBlockedRam(target), 0), 0);
    if (blockedThere > 0) {
      const blockedTarget = [{ name: target, rooted: true, details: { blockedRam: 1 } }];
      const freeOrder = freePlan(
        scout.host,
        0,
        blockedTarget,
        freeHere(ns, scout.host, [neighbor]),
        freeRam(ns, scout.host),
        ns.getScriptRam(AGENT_SCRIPTS.free, scout.host),
        config,
      );
      if (freeOrder && freeOrder.threads > 0) {
        startDrone(
          ns,
          scout,
          AGENT_SCRIPTS.free,
          "free",
          target,
          freeOrder.threads,
          [target],
        );
      }
    }
  }
  const freeGb = ns.getScriptRam(AGENT_SCRIPTS.free, scout.host);
  if (room < Math.min(lootGb, scoutGb, freeGb)) {
    return;
  }
  let copied = false;
  try {
    copied = ns.scp(AGENT_FILES, target, scout.host) === true;
  } catch {
    copied = false;
  }
  if (!copied) {
    scout.log.decide(`copy:${target}`, "fail", { target });
    return;
  }
  scout.tallies.copied += 1;
  if (room < Math.min(lootGb, scoutGb)) {
    place(
      ns,
      scout,
      AGENT_SCRIPTS.free,
      target,
      freeGb,
      config.freeThreadsMax,
      [target],
    );
    return;
  }
  if (!scouted) {
    let labRow = null;
    if (view && typeof view.labRow === "number") {
      labRow = view.labRow;
    }
    let neighborDepth = neighbor.details;
    if (neighbor.details) {
      neighborDepth = neighbor.details.depth;
    }
    let nearLab = false;
    if (labRow !== null) {
      nearLab = numberOrIfFalsy(neighborDepth, 0) >= labRow - 1;
    }
    // the row under an air gap is the push pad: its scout takes a thread per 64 GB of host, so the push drone (5.6 GB a thread)
    // gets the rest; one crack in eight runs slower
    const padRow = isPadRow(neighborDepth);
    let scoutLimit;
    if (padRow) {
      scoutLimit = Math.max(1, Math.floor(maxGb / 64));
    } else {
      let scoutThreadsMax = config.scoutThreadsMax;
      if (nearLab) {
        scoutThreadsMax = config.scoutThreads;
      }
      scoutLimit = threadCap(
        maxGb,
        config.scoutThreads,
        scoutThreadsMax,
        config.threadGb,
      );
    }
    let spare = room - lootGb;
    if (looted) {
      spare = room;
    }
    const scoutThreads = Math.max(1, Math.min(scoutLimit, Math.floor(spare / scoutGb)));
    place(
      ns,
      scout,
      AGENT_SCRIPTS.scout,
      target,
      scoutGb,
      scoutThreads,
    );
  }
  if (!looted && !scouted) {
    const lootThreads = threadCap(
      maxGb,
      config.lootThreads,
      config.lootThreadsMax,
      config.threadGb,
    );
    place(
      ns,
      scout,
      AGENT_SCRIPTS.loot,
      target,
      lootGb,
      lootThreads,
    );
  }
}

/** A free or push drone here on `target`. A push once per LAUNCH_COUNT_MS until the view carries its row (pickPush reads
 *  the view); a free drone whenever none runs here on the target (freeHere), so one that exits to grow is back next pass. */
function startDrone(ns, scout, file, role, target, threads, args) {
  const launchKey = `${scout.host}#${role}:${target}`;
  const lastLaunch = scout.launched[launchKey];
  if (role !== "free" && lastLaunch && Date.now() - lastLaunch.at < LAUNCH_COUNT_MS) {
    return;
  }
  const pid = ns.exec(
    file,
    scout.host,
    { threads, temporary: true },
    ...args,
  );
  let outcome = "execFail";
  if (pid) {
    outcome = "start";
  }
  scout.log.decide(`${role}:${target}`, outcome, { target, threads });
  if (!pid) {
    return;
  }
  scout.launched[launchKey] = {
    role,
    host: scout.host,
    target,
    threads,
    at: Date.now(),
  };
  scout.tallies.placed += 1;
  // freed counts free drones started, not calls
  if (role === "free") {
    scout.tallies.freed += 1;
  }
}

// The looter here, never on darkweb: its 16 GB are worth more as the door.
function placeLooterHere(ns, scout, config) {
  if (scout.host === "darkweb") {
    return;
  }
  if (ns.isRunning(AGENT_SCRIPTS.loot, scout.host)) {
    return;
  }
  const lootGb = ns.getScriptRam(AGENT_SCRIPTS.loot, scout.host);
  if (!lootGb) {
    return;
  }
  const lootThreads = threadCap(
    ns.getServerMaxRam(scout.host),
    config.lootThreads,
    config.lootThreadsMax,
    config.threadGb,
  );
  place(
    ns,
    scout,
    AGENT_SCRIPTS.loot,
    scout.host,
    lootGb,
    lootThreads,
  );
}

/** Propaganda here for view.promote {stockSymbol, threads, gen}; the lobe's policy sizes it. */
function promoteHere(ns, scout, view, config) {
  let promoteOrder = view;
  if (view) {
    promoteOrder = view.promote;
  }
  if (!promoteOrder || typeof promoteOrder.stockSymbol !== "string" || !promoteOrder.stockSymbol) {
    return;
  }
  const promoteGb = ns.getScriptRam(AGENT_SCRIPTS.promote, scout.host);
  if (!promoteGb) {
    return;
  }
  const now = Date.now();
  const { rows, stale } = promoteRows(view.agents, scout.launched, now);
  for (const staleKey of stale) {
    delete scout.launched[staleKey];
  }
  const { threads, gap, here } = promoteThreadsHere(
    rows,
    promoteOrder,
    scout.host,
    promoteGb,
    freeRam(ns, scout.host),
    ns.getServerMaxRam(scout.host),
    config,
  );
  if (threads < 1) {
    return;
  }
  const gen = numberOrIfFalsy(promoteOrder.gen, 0);
  const pid = ns.exec(
    AGENT_SCRIPTS.promote,
    scout.host,
    { threads, temporary: true },
    promoteOrder.stockSymbol,
    gen,
  );
  if (!pid) {
    return;
  }
  scout.launched[`${scout.host}#promote${pid}`] = {
    role: "promote",
    host: scout.host,
    threads,
    stockSymbol: promoteOrder.stockSymbol,
    gen,
    at: now,
  };
  scout.tallies.placed += 1;
  scout.log.decide("promote", `${promoteOrder.stockSymbol}:${gen}`, { threads, gap, here });
}

/**
 * One walker here for the lab next door, never a second (the game keys position by pid). Link first, then every
 * thread that fits up to labThreads. True when the looter and the free drones here must stand down: link in progress,
 * no room, or their RAM would buy the walker more threads (it launches once and never regrows, so it waits for the
 * room). Only on the maze route: the view says labyrinth true (an off-route walk queues the maze aug early).
 */
function walkerFor(ns, scout, view, lab, config, targets) {
  if (config.labyrinth !== true) {
    return false;
  }
  const walking = ns.isRunning(
    AGENT_SCRIPTS.walk,
    scout.host,
    "--labyrinthHost",
    lab,
  );
  if (walking) {
    return false;
  }
  const walkGb = ns.getScriptRam(AGENT_SCRIPTS.walk, scout.host);
  if (!walkGb) {
    return false;
  }
  const roomHere = freeRam(ns, scout.host);
  const looting = ns.isRunning(AGENT_SCRIPTS.loot, scout.host);
  const linkStep = linkFirst(
    ns,
    scout,
    view,
    roomHere,
    looting,
    config,
  );
  if (linkStep !== "skip") {
    return true;
  }
  let agents = {};
  if (view && view.agents) {
    agents = view.agents;
  }
  const rowsHere = [];
  for (const agentRow of Object.values(agents)) {
    if (agentRow && agentRow.host === scout.host) {
      rowsHere.push(agentRow);
    }
  }
  const lootRow = rowsHere.find((agentRow) => agentRow.role === "loot");
  let lootHeld = 0;
  if (looting) {
    let lootThreadsValue = lootRow;
    if (lootRow) {
      lootThreadsValue = lootRow.threads;
    }
    lootHeld = Math.max(1, numberOrIfFalsy(lootThreadsValue, 1)) * ns.getScriptRam(AGENT_SCRIPTS.loot, scout.host);
  }
  const freeing = freeHere(ns, scout.host, targets).size > 0; // their rows may lag a pass: at least one thread counts
  let freeHeld = 0;
  if (freeing) {
    let freeThreads = 0;
    for (const agentRow of rowsHere) {
      if (agentRow.role === "free") {
        freeThreads = freeThreads + numberOrIfFalsy(agentRow.threads, 0);
      }
    }
    freeHeld = Math.max(1, freeThreads) * ns.getScriptRam(AGENT_SCRIPTS.free, scout.host);
  }
  const { want, could } = walkThreads(
    roomHere,
    lootHeld + freeHeld,
    walkGb,
    config,
  );
  if (((looting || freeing) && could > want) || want < 1) {
    scout.note = `${scout.host} walkRoom want=${want} could=${could}`;
    return true;
  }
  const pid = ns.exec(
    AGENT_SCRIPTS.walk,
    scout.host,
    want,
    "--labyrinthHost",
    lab,
  );
  if (!pid) {
    return true;
  }
  scout.tallies.placed += 1;
  scout.log.decide(`walk:${lab}`, "start", { labyrinthHost: lab, threads: want });
  return false;
}

/** Stasis link on this server before the walk (the row above the maze migrates constantly; a linked server stays).
 *  "wait" while link.js runs, "room" when the looter must leave for it, "skip" to walk without (linked, limit full, a recent fail). */
function linkFirst(ns, scout, view, roomHere, looting, config) {
  const linked = valueOrIfFalsy(ns.dnet.getStasisLinkedServers(), []);
  if (linked.includes(scout.host)) {
    return "skip";
  }
  if (ns.isRunning(AGENT_SCRIPTS.link, scout.host)) {
    return "wait";
  }
  let lastLink = null;
  if (view && view.links) {
    lastLink = view.links[scout.host];
  }
  if (lastLink && lastLink.on === false && Date.now() - numberOrIfFalsy(lastLink.at, 0) < config.linkRetryMs) {
    return "skip";
  }
  if (linked.length >= valueOrIfFalsy(ns.dnet.getStasisLinkLimit(), 1)) {
    return "skip";
  }
  const linkGb = ns.getScriptRam(AGENT_SCRIPTS.link, scout.host);
  if (!linkGb) {
    return "skip";
  }
  if (roomHere < linkGb) {
    if (looting) {
      return "room";
    }
    return "skip";
  }
  if (!ns.exec(AGENT_SCRIPTS.link, scout.host, 1)) {
    return "skip";
  }
  scout.tallies.placed += 1;
  scout.log.decide("link", "start", { host: scout.host });
  return "wait";
}

// One agent with as many threads as fit, up to a cap.
function place(ns, scout, file, target, gbPerThread, threadLimit, args = []) {
  if (ns.isRunning(file, target, ...args)) {
    return;
  }
  const want = Math.min(threadLimit, Math.floor(freeRam(ns, target) / gbPerThread));
  if (want < 1) {
    return;
  }
  const pid = ns.exec(
    file,
    target,
    want,
    ...args,
  );
  let outcome = "execFail";
  if (pid) {
    outcome = "start";
  }
  scout.log.decide(
    `place:${target}:${file}`,
    outcome,
    { target, threads: want },
    true,
  );
  if (pid) {
    scout.tallies.placed += 1;
  }
}

// The targets a free drone of ours here works on (isRunning matches args exactly: free.js runs with [target])
function freeHere(ns, host, targets) {
  const working = new Set();
  if (ns.isRunning(AGENT_SCRIPTS.free, host, host)) {
    working.add(host);
  }
  for (const neighbor of targets) {
    if (ns.isRunning(AGENT_SCRIPTS.free, host, neighbor.name)) {
      working.add(neighbor.name);
    }
  }
  return working;
}

// padBusy: a free drone here or the looter holds room
function padBusy(ns, host, targets) {
  if (ns.isRunning(AGENT_SCRIPTS.loot, host)) {
    return true;
  }
  return freeHere(ns, host, targets).size > 0;
}

function freeRam(ns, hostName) {
  return tryGameRead(() => Math.max(0, ns.getServerMaxRam(hostName) - ns.getServerUsedRam(hostName)), 0);
}

// A game read that may throw on a server the net just deleted: the fallback instead.
function tryGameRead(readFn, fallback) {
  try {
    return readFn();
  } catch {
    return fallback;
  }
}
