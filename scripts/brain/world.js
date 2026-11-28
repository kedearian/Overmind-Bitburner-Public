// brain/world.js: the world read, once a pass, and rootAll.
// Rule: missing is null (unknown), never 0 or [].
// The brain pays only the leaves: getResetInfo, getPlayer, scan, ls, the
// five openers + nuke, hasRootAccess, getServer{MaxRam,UsedRam,NumPortsRequired,
// RequiredHackingLevel}; gang/blade/corp presence probes bill 0. Anything dearer is left to a drone.
// Gotcha: a field read after a dot that matches an ns leaf bills it; keep reads plain.

import { bitNodeMults, sourceFileLevels } from "/core/formulas.js";
import { PORT_OPENERS } from "/core/names.js";
import { lobesView } from "/brain/lobes.js";

export const BITNODES_FILE = "data/os-bitnodes.txt";
const CASINO_TRIES = 3; // a casino job that failed this often this install is off till the next (its hold frees the cash)

/** Call readFn and return its value; a throw or an undefined value gives the fallback. */
function tryOr(readFn, fallback) {
  try {
    const value = readFn();
    if (value === undefined) {
      return fallback;
    }
    return value;
  } catch {
    return fallback;
  }
}

/** Call readFn through tryOr; a missing or empty answer gives an empty list. */
function tryList(readFn) {
  const list = tryOr(readFn, []);
  if (!list) {
    return [];
  }
  return list;
}

export function isHashHost(name) {
  return String(name).startsWith("hacknet-server-") || String(name).startsWith("hacknet-node-");
}

/** Breadth-first crawl from home: the first parent seen is on a shortest route. fixed: per host, the reads that hold
 * for the install (hostRow), filled as the crawl goes. */
export function crawlNetwork(ns, fixed = {}) {
  const seen = new Set(["home"]);
  const queue = ["home"];
  const parent = { home: null };
  const rows = [];
  while (queue.length) {
    const name = queue.shift();
    const neighbours = tryList(() => ns.scan(name));
    for (const next of neighbours) {
      if (seen.has(next)) {
        continue;
      }
      seen.add(next);
      parent[next] = name;
      if (!isHashHost(next)) {
        queue.push(next);
      } else {
        rows.push(hostRow(ns, next, name, fixed));
      }
    }
    rows.push(hostRow(ns, name, parent[name], fixed));
  }
  return rows;
}

/** A host the player owns: home, a hash server, or a cloud server. A cloud server sits next to home and needs 5 ports
 * (GAME Server.ts:87 default); no world server next to home needs more than 1 (GAME Server/data/servers.ts layer 1). */
export function isOwnedHost(host) {
  if (host.name === "home") {
    return true;
  }
  if (host.isHashServer) {
    return host.isHashServer;
  }
  return host.parent === "home" && host.ports === 5;
}

/** One host's row. The ports and level needed never change for a host (GAME Server.ts:73,87), nor does a world server's
 * RAM: those are read once into fixed[name]. Root and used RAM are read live, and so is an owned host's RAM. */
function hostRow(ns, name, from, fixed) {
  let fixedReads = fixed[name];
  if (!fixedReads) {
    fixedReads = {};
    fixed[name] = fixedReads;
  }
  // a fixed read: taken from fixedReads when it is there, else read now and kept
  function readOnce(key, readFn) {
    if (key in fixedReads) {
      return fixedReads[key];
    }
    const value = tryOr(readFn, null);
    fixedReads[key] = value;
    return value;
  }
  const row = {
    name: name,
    parent: from,
    rooted: tryOr(() => ns.hasRootAccess(name), null),
    ports: readOnce("ports", () => ns.getServerNumPortsRequired(name)),
    hackingNeeded: readOnce("hackingNeeded", () => ns.getServerRequiredHackingLevel(name)),
    maxGb: null,
    usedGb: tryOr(() => ns.getServerUsedRam(name), null),
    isHashServer: isHashHost(name),
    cores: null,
    backdoor: null,
  };
  if (isOwnedHost(row)) {
    row.maxGb = tryOr(() => ns.getServerMaxRam(name), null);
  } else {
    row.maxGb = readOnce("maxGb", () => ns.getServerMaxRam(name));
  }
  return row;
}

/**
 * Open what we can and nuke every host without root (hash servers left alone). Edits the rows in place.
 */
export function rootAll(ns, hosts, programs) {
  let programList = programs;
  if (!programList) {
    programList = [];
  }
  let openersOwned = 0;
  for (const opener of PORT_OPENERS) {
    if (programList.includes(opener)) {
      openersOwned += 1;
    }
  }
  for (const host of hosts) {
    if (host.name === "home" || host.isHashServer || host.rooted === true) {
      continue;
    }
    if (host.ports === null || host.ports > openersOwned) {
      continue;
    }
    // named calls, never ns[verb]: the RAM analyzer must see each leaf (a dynamic call kills the script)
    tryOr(() => ns.brutessh(host.name), false);
    tryOr(() => ns.ftpcrack(host.name), false);
    tryOr(() => ns.relaysmtp(host.name), false);
    tryOr(() => ns.httpworm(host.name), false);
    tryOr(() => ns.sqlinject(host.name), false);
    tryOr(() => ns.nuke(host.name), false);
    host.rooted = tryOr(() => ns.hasRootAccess(host.name), false) === true;
  }
}

/** Root on the first pass, on a new program, or on a new host. */
export function rootDue(memo, hosts, programs) {
  let programList = programs;
  if (!programList) {
    programList = [];
  }
  const key = `${programList.length}:${hosts.length}`;
  if (memo.rootKey === key) {
    return false;
  }
  memo.rootKey = key;
  return true;
}

/** The level being played: owned SF n + 1, capped at 3 (BN12 has no cap). */
export function nodeLevel(nodeNumber, sourceFiles) {
  let owned = sourceFiles[nodeNumber];
  if (!owned) {
    owned = 0;
  }
  const level = owned + 1;
  if (nodeNumber === 12) {
    return level;
  }
  return Math.min(3, level);
}

/** A number read from the player, or null when it is not a number. */
function numberOrNull(value) {
  if (typeof value === "number") {
    return value;
  }
  return null;
}

function playerOf(raw) {
  if (!raw || typeof raw !== "object") {
    return null;
  }
  let city = raw.city;
  if (city === null || city === undefined) {
    city = null;
  }
  // null when the game gave no faction list, so membership stays unknown
  let joinedFactions = null;
  if (Array.isArray(raw.factions)) {
    joinedFactions = raw.factions.map(String);
  }
  // spreading a missing value gives an empty object
  return {
    skills: { ...raw.skills },
    exp: { ...raw.exp },
    mults: { ...raw.mults },
    money: numberOrNull(raw.money),
    city: city,
    karma: numberOrNull(raw.karma),
    entropy: numberOrNull(raw.entropy), // GAME NetscriptFunctions.ts:1432: the graft stacks held
    joinedFactions: joinedFactions,
  };
}

/** {present: true | false} as the API answers; a throw reads {present: null} (unknown, never "absent"): the gates still
 *  treat null as not placed. */
function present(readFn) {
  try {
    return { present: readFn() === true };
  } catch {
    return { present: null };
  }
}

/**
 * The rep store's rows with membership from getPlayer().factions: the sing read cannot say who
 * is joined (no API), so without this `joined` stays false on the sing path and the aug ladder
 * sees no seller, so the ladder stays empty.
 */
export function withMembership(factions, joined) {
  if (!Array.isArray(joined) || !joined.length) {
    if (factions) {
      return factions;
    }
    return null;
  }
  // spreading a missing value gives an empty object
  const result = { ...factions };
  for (const faction of joined) {
    result[faction] = {
      joined: false,
      invited: false,
      rep: null,
      favor: null,
      ...result[faction],
      joined: true,
      invited: false,
    };
  }
  return result;
}

/** The rows of the talker's table, or an empty object when there is no table. */
function tableRows(table) {
  if (table && table.rows) {
    return table.rows;
  }
  return {};
}

/** Reports per running lobe from the talker's table, with their age. A dead or killed lobe keeps its last report in its row
 *  (only a bye clears it), and the planners read a report as live: none for a row with no pid, none from before this pid's launch. */
export function liveReports(table, now) {
  const reports = {};
  for (const row of Object.values(tableRows(table))) {
    if (row.last && row.pid && row.last.at >= row.startedAt) {
      reports[row.name] = { ...row.last, age: now - row.last.at };
    }
  }
  return reports;
}

/**
 * The last state reading of each lobe with no live report (liveReports): a dead, stopped or absent row, or one placed again
 * that has not reported yet. A state (a book of shares, a Bladeburner rank) is held by the game whether or not the lobe
 * runs, so its last reading stands, with its age. Its rates stand too, inside one install: a restarted brain reads the
 * income from here until the lobe reports again (no reading is not zero, brain/lobes.js seenOf). No reading crosses an
 * install: the index's lobes block is install-scoped (core/state.js SCOPES), so the new cycle starts with none. The newest
 * of the row's last report and the one a bye kept (brain/lobes.js onBye seen). After a brain restart: the index's copy,
 * its small fields.
 */
export function lastSeenReports(table, now, reports = liveReports(table, now)) {
  const lastSeen = {};
  for (const row of Object.values(tableRows(table))) {
    let lastReading = row.last;
    if (!lastReading) {
      lastReading = row.seen;
    }
    if (lastReading && !reports[row.name]) {
      lastSeen[row.name] = {
        at: lastReading.at,
        age: now - lastReading.at,
        state: lastReading.state,
        value: lastReading.value,
      };
    }
  }
  return lastSeen;
}

/** TIX / 4S API access as the game holds it (dark net gifts and hand buys included); a failed read stays out. The page's
 * data (the WSE account and 4S Market Data) is not read, 0.05 GB each: the buy drone's ok is kept in the node's feats (jobs.js). */
function stockAccess(ns) {
  const access = {};
  const tix = tryOr(() => ns.stock.hasTixApiAccess(), null);
  const fourSApi = tryOr(() => ns.stock.has4SDataTixApi(), null);
  if (tix !== null) {
    access.tix = tix;
  }
  if (fourSApi !== null) {
    access.fourSApi = fourSApi;
  }
  return access;
}

/** The node's feats, or an empty object when there are none yet. */
function featsOf(brainState) {
  if (brainState.feats) {
    return brainState.feats;
  }
  return {};
}

/** When the game last built the market, ms: the install, or the node's first WSE account or TIX after it, which builds
 * one when none exists; a later one builds nothing (GAME Prestige.ts:169-172, NetscriptFunctions/StockMarket.ts:309-311,
 * 328-331, DarkNet/effects/cacheFiles.ts:151-164). The stock lobe's trader starts from the market's age. That first
 * time is kept in the node's feats: the pass TIX appears, or before it the pass the dark net lobe reports a WSE gift
 * (wse: its state.caches.market, a fact the brain holds; the game's own flag would cost a read the brain has no RAM
 * for). A brain that never saw TIX missing since the install reads the install.
 * Not read: a WSE account bought by hand before TIX (the market is then older than the TIX buy). */
export function marketBuiltAt(brainState, tix, lastAugReset, now, wse = false) {
  let built = false;
  if (tix === false) {
    built = wse;
  } else if (tix === true && brainState.noTix) {
    built = true;
  }
  if (built && !featsOf(brainState).marketAt) {
    brainState.feats = { ...brainState.feats, marketAt: now };
  }
  if (tix === false) {
    brainState.noTix = true;
  } else if (tix === true) {
    brainState.noTix = false;
  }
  let installAt = Number(lastAugReset);
  if (!installAt) {
    installAt = 0;
  }
  let marketAt = Number(featsOf(brainState).marketAt);
  if (!marketAt) {
    marketAt = 0;
  }
  const newest = Math.max(installAt, marketAt);
  if (newest) {
    return newest;
  }
  return null;
}

/** The casino counter: the highest of the screen's report and the last casino done (S.casinoWon), null when neither read.
 * It only rises in an install (GAME moneySourceA, reset by each; the brain restarts with it), so the highest is the newest:
 * a report and a done filed in one pass can carry one stamp. */
export function casinoWon(state, brainState) {
  let fromReport = state;
  if (state) {
    fromReport = state.casinoWon;
  }
  const candidates = [fromReport, brainState.casinoWon];
  const seen = [];
  for (const value of candidates) {
    if (typeof value === "number" && Number.isFinite(value)) {
      seen.push(value);
    }
  }
  if (seen.length) {
    return Math.max(...seen);
  }
  return null;
}

/** Home's cores, kept in the node's feats: unknown is 1, as on a fresh save or a new node. */
function homeCoresOf(brainState) {
  const cores = Number(featsOf(brainState).homeCores);
  if (!cores) {
    return 1;
  }
  return cores;
}

/** The hosts a lobe's report names as holding contracts (state.contractHosts), or none. */
function cctHostsOf(report) {
  if (report && report.state && report.state.contractHosts) {
    return report.state.contractHosts;
  }
  return [];
}

/** True when the dark net lobe's report says a WSE account came as a gift (state.caches.market). */
function wseGiftOf(reports) {
  const dnetReport = reports.dnet;
  if (!dnetReport || !dnetReport.state || !dnetReport.state.caches || !dnetReport.state.caches.market) {
    return false;
  }
  return dnetReport.state.caches.market.includes("wse");
}

/** A value, or null when it is null or undefined. */
function valueOrNullIfMissing(value) {
  if (value === null || value === undefined) {
    return null;
  }
  return value;
}

/**
 * readWorld(ns, S, now) -> world. S holds what the index and the inbox know:
 * {lobeTable, bitnodes, played, factions, queued, feats.homeCores, backdoors}.
 */
export function readWorld(ns, brainState, now) {
  const reset = tryOr(() => ns.getResetInfo(), null);
  let nodeNumber = null;
  if (reset && Number.isFinite(reset.currentNode)) {
    nodeNumber = reset.currentNode;
  }
  let ownedSF = null;
  if (reset) {
    ownedSF = reset.ownedSF;
  }
  const sourceFiles = sourceFileLevels(ownedSF);
  let level = null;
  if (nodeNumber !== null) {
    level = nodeLevel(nodeNumber, sourceFiles);
  }
  if (!brainState.bitnodes) {
    brainState.bitnodes = tryOr(() => JSON.parse(ns.read(BITNODES_FILE)), null);
  }
  let mults = null;
  if (brainState.bitnodes && nodeNumber !== null) {
    mults = bitNodeMults(brainState.bitnodes, nodeNumber, level);
  }
  // the fixed host reads hold for one install: a new install or node starts them again
  let installAt = null;
  if (reset) {
    installAt = reset.lastAugReset;
  }
  if (!brainState.fixedHosts || brainState.fixedHosts.at !== installAt) {
    brainState.fixedHosts = { at: installAt, hosts: {} };
  }
  let fixedReads = brainState.fixedHosts.hosts;
  if (installAt === null) {
    fixedReads = {};
  }
  const hosts = crawlNetwork(ns, fixedReads);
  const programs = tryOr(() => ns.ls("home", ".exe"), null);
  const contracts = [];
  // one row per host:file: a host the scan lists can also be named by a lobe below
  function addContract(host, file) {
    const known = contracts.some((contract) => contract.host === host && contract.file === file);
    if (!known) {
      contracts.push({ host, file });
    }
  }
  // the game places contracts on world servers only (GAME ContractGenerator.ts:203-207)
  for (const host of hosts) {
    if (isOwnedHost(host)) {
      continue;
    }
    const files = tryList(() => ns.ls(host.name, ".cct"));
    for (const file of files) {
      addContract(host.name, file);
    }
  }
  for (const host of hosts) {
    if (host.name === "home") {
      host.cores = homeCoresOf(brainState);
    }
    if (brainState.backdoors && host.name in brainState.backdoors) {
      host.backdoor = brainState.backdoors[host.name] === true;
    }
  }
  let home = hosts.find((host) => host.name === "home");
  if (!home) {
    home = {};
  }
  let hasAugMap = false;
  if (reset && reset.ownedAugs instanceof Map) {
    hasAugMap = true;
  }
  let installed = null;
  if (hasAugMap) {
    installed = [...reset.ownedAugs.keys()];
  }
  const reports = liveReports(brainState.lobeTable, now);
  // hosts the scan never lists: a lobe names the ones that hold contracts in its report (state.contractHosts)
  const reportedHosts = Object.values(reports).flatMap(cctHostsOf);
  for (const host of reportedHosts) {
    const files = tryList(() => ns.ls(host, ".cct"));
    for (const file of files) {
      addContract(host, file);
    }
  }
  const player = playerOf(tryOr(() => ns.getPlayer(), null));
  // sinceInstall is wall hours (the Eye's "installed X ago")
  let nodeStart = null;
  let lastAugReset = null;
  let sinceInstall = null;
  if (reset) {
    nodeStart = reset.lastNodeReset;
    lastAugReset = reset.lastAugReset;
    if (Number.isFinite(reset.lastAugReset)) {
      sinceInstall = (now - reset.lastAugReset) / 3600e3;
    }
  }
  let played = brainState.played;
  if (played === null || played === undefined) {
    played = 0;
  }
  const time = {
    now,
    nodeStart: nodeStart,
    lastAugReset: lastAugReset,
    played: played,
    sinceInstall: sinceInstall,
  };
  const access = stockAccess(ns);
  const wseGift = wseGiftOf(reports);

  let options = null;
  if (reset && reset.bitNodeOptions) {
    options = reset.bitNodeOptions;
  }
  let queued = null;
  if (Array.isArray(brainState.queued)) {
    queued = brainState.queued;
  }
  let nfgLevel = null; // the NeuroFlux level, which the NFG pricer needs
  if (hasAugMap) {
    nfgLevel = Number(reset.ownedAugs.get("NeuroFlux Governor"));
    if (!nfgLevel) {
      nfgLevel = 0;
    }
  }
  let joinedFactions = player;
  if (player) {
    joinedFactions = player.joinedFactions;
  }
  const factions = withMembership(brainState.factions, joinedFactions);
  const net = {
    hosts,
    homeGb: valueOrNullIfMissing(home.maxGb),
    homeUsedGb: valueOrNullIfMissing(home.usedGb),
    homeCores: homeCoresOf(brainState),
    programs,
    tor: tryOr(() => ns.hasTorRouter(), null), // read live: darkweb is the Navigator, not TOR
    contracts,
  };
  let table = brainState.lobeTable;
  if (!table) {
    table = { rows: {} };
  }
  const lobes = lobesView(table, now);
  const lastSeen = lastSeenReports(brainState.lobeTable, now, reports);
  const market = {
    tix: null,
    fourSApi: null,
    ...access,
    at: marketBuiltAt(brainState, access.tix, time.lastAugReset, now, wseGift),
    page: featsOf(brainState).pageData === true,
  };
  const systems = {
    gang: present(() => ns.gang.inGang()),
    blade: present(() => ns.bladeburner.inBladeburner()),
    corp: present(() => ns.corporation.hasCorporation()),
  };
  let screen = null;
  if (reports.screen) {
    let casinoFails = brainState.casinoFails;
    if (!casinoFails) {
      casinoFails = 0;
    }
    screen = {
      ...reports.screen.state,
      casinoOff: casinoFails >= CASINO_TRIES,
      casinoWon: casinoWon(reports.screen.state, brainState),
    };
  }
  let infilRepPerS = 0;
  if (!brainState.switches || brainState.switches.infilAuto !== false) {
    infilRepPerS = Number(brainState.infilRepPerS);
    if (!infilRepPerS) {
      infilRepPerS = 0;
    }
  }
  let graft = null; // the running graft {aug, cycles, at}
  if (brainState.graft) {
    graft = brainState.graft;
  }
  let won = []; // the won nodes' rows: our pace (steps.js paceHours)
  if (brainState.won) {
    won = brainState.won;
  }
  return {
    formatVersion: 1,
    time,
    node: {
      bitNodeNumber: nodeNumber,
      level,
      mults,
      ownedSourceFiles: sourceFiles,
      options: options,
    },
    player,
    augs: {
      installed,
      queued: queued,
      graft: graft,
      neurofluxLevel: nfgLevel,
    },
    factions: factions,
    net: net,
    lobes: lobes,
    reports,
    lastSeen: lastSeen,
    market: market,
    systems: systems,
    screen: screen,
    won: won,
    feats: featsOf(brainState), // kept per node: OPEN reads the casino cap here while the screen has not reported since a reboot
    // the rep a second infiltration trades and the faction this pass's run trades for (os-brain.js sets it from the pass's
    // target; null on a money run): rules.js doorPays and giftGoes count the trades at that faction only
    infil: { repPerS: infilRepPerS, faction: null },
  };
}
