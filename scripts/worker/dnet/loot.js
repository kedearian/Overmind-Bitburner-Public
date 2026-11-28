// worker/dnet/loot.js: strips one dark net server bare: caches, clues, phishing (the blocked
// RAM is free.js's, 2.7 GB a thread against 5.9 here).
// openCache takes no host: only a script standing on the server opens its caches.
// Everything here scales per thread.
// Exec args: none (the scout starts it with every thread that fits). Finds: cache {file,
// message} (stock gifts too: the lobe parses them, no PORT_STOCK), clue {passwordByHost, loose, chars},
// agent rows. Maze cache opens only when cacheHoldReason says "" (view.openMazeCaches);
// phishing only with a view. STORM_SEED.exe stays where it lies: it wipes the net.
// Gotchas: stands down (exits) when the scout here writes STAND_FILE; exits to come back
// fatter when the room would double its threads. No view = no phishing, never retire.

import { PORT, peekAtVersion, postOrKeep } from "/core/ports.js";
import { makeLog } from "/core/log.js";
import { AGENT_FILES, STAND_FILE, WIRE_VERSION, findBody, shouldRetire, stampOf } from "/plan/dnet/book.js";
import { cacheHoldReason } from "/plan/dnet/data.js";
import { parseClue, threadCap } from "/plan/dnet/solve-read.js";

// no-view fallback, as policy.js AGENT_DEF
const DEFAULT_CONFIG = {
  agentPassMs: 5000,
  lootThreads: 2,
  lootThreadsMax: 4,
  threadGb: 8,
};
const GROW_AFTER_MS = 60000; // a looter on a server still being filled must not bail at once
const NOTE_MS = 30000; // agent row cadence (DNET_FIND holds 50 slots, Settings.ts:41)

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

/** A find goes now or waits in the outbox (keep) for the next pass; agent rows just drop. */
function sendFind(ns, outbox, find, keep) {
  return postOrKeep(
    ns,
    PORT["DNET_FIND"],
    outbox,
    find,
    keep,
  );
}

/** @param {NS} ns */
export async function main(ns) {
  ns.disableLog("ALL");
  const thisScript = ns.self();
  const host = thisScript.server;
  const threads = Math.max(1, thisScript.threads);
  const ownStamp = stampOf(AGENT_FILES.map((fileName) => ns.read(fileName)));
  const log = makeLog(ns, "dnet-loot", host);
  const lootState = {
    host,
    by: `${host}#loot`,
    threads,
    caches: 0,
    clues: 0,
    phished: 0,
    act: "start",
    hold: "",
    outbox: [],
    done: new Set(),
  };
  const startedAt = Date.now();
  let notedAt = 0;
  for (;;) {
    const view = peekAtVersion(ns, PORT["DNET_MAZE"], WIRE_VERSION);
    if (shouldRetire(ownStamp, viewStamp(view))) {
      log.decide("life", "retire", { own: valueOrIfFalsy(ownStamp, "none"), live: view.stamp });
      return;
    }
    let viewConfig = {};
    if (view && view.configuration) {
      viewConfig = view.configuration;
    }
    const config = { ...DEFAULT_CONFIG, ...viewConfig };
    const stand = String(valueOrIfFalsy(ns.read(STAND_FILE), ""));
    if (stand) {
      // sweep the caches on the way out: a push pad stands for minutes while cleared blocks drop caches here, and no
      // looter would come back for them
      try {
        openCaches(
          ns,
          lootState,
          view,
          log,
        );
      } catch {
        // the next looter here sweeps
      }
      log.decide("life", "standDown", { for: stand });
      return;
    }
    if (Date.now() - startedAt > GROW_AFTER_MS) {
      const canGrow = roomToGrow(
        ns,
        host,
        threads,
        config,
      );
      if (canGrow) {
        log.decide("life", "exitToGrow", { threads });
        return;
      }
    }
    try {
      await lootSweep(
        ns,
        lootState,
        view,
        config,
        log,
      );
    } catch (error) {
      log.error("dnet-loot pass", error);
      await ns.sleep(5000);
    }
    if (Date.now() - notedAt < NOTE_MS) {
      continue;
    }
    notedAt = Date.now();
    const rowData = {
      key: lootState.by,
      role: "loot",
      threads,
      act: lootState.act,
      caches: lootState.caches,
      clues: lootState.clues,
      phished: lootState.phished,
      hold: lootState.hold,
    };
    const find = findBody(
      "agent",
      host,
      lootState.by,
      rowData,
    );
    sendFind(
      ns,
      lootState.outbox,
      find,
      false,
    );
  }
}

// ns.self().ramUsage is per thread; the scouts' own threadCap, so a capped looter stays.
function roomToGrow(ns, host, threads, config) {
  let ramPerThread = 0;
  try {
    ramPerThread = numberOrIfFalsy(ns.self().ramUsage, 0);
  } catch {
    ramPerThread = 0;
  }
  if (ramPerThread <= 0) {
    return false;
  }
  const maxRam = ns.getServerMaxRam(host);
  const threadLimit = threadCap(
    maxRam,
    config.lootThreads,
    config.lootThreadsMax,
    config.threadGb,
  );
  const freeRam = Math.max(0, maxRam - ns.getServerUsedRam(host));
  const threadsThatFit = threads + Math.floor(freeRam / ramPerThread);
  return Math.min(threadLimit, threadsThatFit) >= threads * 2;
}

/**
 * One sweep, then one phish. Caches open first (a released maze cache opens within one phish;
 * the free drones' cleared blocks drop new ones), then clues. Phishing never runs out, so it goes
 * last and paces the loop (~10 s at low charisma).
 */
export async function lootSweep(ns, lootState, view, config, log) {
  openCaches(
    ns,
    lootState,
    view,
    log,
  );
  readClues(ns, lootState);
  if (!view) {
    lootState.act = "idle";
    log.decide("phish", "off", { view: "none" });
    await ns.sleep(Math.max(1000, numberOrIfFalsy(config.agentPassMs, 5000)));
    return;
  }
  log.decide("phish", "on", { threads: lootState.threads });
  lootState.act = "phishing";
  const phishResult = await ns.dnet.phishingAttack();
  if (!phishResult) {
    // a vanished server answers instead of throwing; this process dies with it soon enough
    await ns.sleep(5000);
  } else {
    // a miss still pays a quarter of the charisma: count attempts
    lootState.phished += 1;
  }
}

// Every cache here, bar a maze cache cacheHoldReason keeps shut (its aug would queue now and
// raise every later aug price 1.9x). Each opened one is a find; the lobe reads the message.
function openCaches(ns, lootState, view, log) {
  lootState.hold = "";
  let openMazeCaches = false;
  if (view) {
    openMazeCaches = view.openMazeCaches;
  }
  for (const file of ns.ls(lootState.host, ".cache")) {
    const holdReason = cacheHoldReason(file, openMazeCaches);
    if (holdReason) {
      lootState.hold = holdReason;
      log.decide(`cache:${file}`, "hold", { why: holdReason });
      continue;
    }
    lootState.act = "opening";
    let cacheResult = null;
    try {
      cacheResult = ns.dnet.openCache(file, true);
    } catch {
      cacheResult = null;
    }
    if (!cacheResult || !cacheResult.success) {
      continue;
    }
    lootState.caches += 1;
    const message = String(valueOrIfFalsy(cacheResult.message, ""));
    log.decide(
      `cache:${file}`,
      "open",
      { msg: message.slice(0, 60) },
      true,
    );
    const find = findBody(
      "cache",
      lootState.host,
      lootState.by,
      { file, message },
    );
    sendFind(ns, lootState.outbox, find);
  }
}

// Clue files, each name once (same name, same text). Ours (the stand file) are no clues.
function readClues(ns, lootState) {
  for (const file of ns.ls(lootState.host, ".txt")) {
    if (lootState.done.has(file) || file.endsWith(STAND_FILE.slice(1))) {
      continue;
    }
    lootState.done.add(file);
    const clue = parseClue(String(valueOrIfFalsy(ns.read(file), "")));
    if (!clue.leaks.length && !clue.loose.length && !clue.chars.length) {
      continue;
    }
    const passwords = {};
    for (const leak of clue.leaks) {
      if (leak.host) {
        passwords[leak.host] = leak.password;
      }
    }
    lootState.clues += 1;
    const clueData = { passwordByHost: passwords, loose: clue.loose, chars: clue.chars };
    const find = findBody(
      "clue",
      lootState.host,
      lootState.by,
      clueData,
    );
    sendFind(ns, lootState.outbox, find);
  }
}
