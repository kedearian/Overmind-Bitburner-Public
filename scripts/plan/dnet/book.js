// plan/dnet/book.js: the dark net password book and the agent wire shapes. 0 GB, pure.
// One writer: agents post finds on DNET_FIND (queue); the lobe folds them into the book
// (applyFind), publishes the agents' view on DNET_MAZE (agentView), and ships the durable part
// in report.keep (keepToSave, <= 32 KB, schema BOOK_VERSION). No agent rewrites the whole
// book on a port; claims are advisory (a lost race costs attempts only).
// Gotchas: bookFromKeep wipes on a schema or epoch change (an install rebuilds the net);
// shouldRetire never lets an agent with an empty stamp live on. The keep never holds the maze map: the save
// keeps no maze (DarkNet/effects/SaveLoad.ts:6-9), so a reload regenerates it and an old map deadlocks the
// walker; DNET_MAZE carries the map across a lobe restart (a new lobe seeds book.maze from it) and a reload clears it.

import { cacheReward, LAB_TABLE } from "/plan/dnet/data.js";

export const BOOK_VERSION = 1;
export const WIRE_VERSION = 1; // finds, view and generation bodies

/** Agent scripts. Farm runs on home only and is never copied. */
export const AGENT_SCRIPTS = {
  scout: "/worker/dnet/scout.js",
  loot: "/worker/dnet/loot.js",
  walk: "/worker/dnet/walk.js",
  link: "/worker/dnet/link.js",
  promote: "/worker/dnet/promote.js",
  farm: "/worker/dnet/farm.js",
  free: "/worker/dnet/free.js",
  push: "/worker/dnet/push.js",
};
/** What an agent host needs: dark net code, the lobe's scout policy and crack, the bus and logger, no config. */
export const AGENT_LIBS = [
  "/plan/dnet/data.js", "/plan/dnet/solve.js", "/plan/dnet/solve-data.js", "/plan/dnet/solve-read.js",
  "/plan/dnet/solve-hint.js", "/plan/dnet/solve-probe.js", "/plan/dnet/solve-place.js", "/plan/dnet/solve-number.js", "/plan/dnet/solve-hill.js",
  "/plan/dnet/maze.js", "/plan/dnet/book.js", "/core/ports.js", "/core/log.js",
  "/plan/dnet/policy.js", "/plan/dnet/crack.js",
];
export const AGENT_FILES = [AGENT_SCRIPTS.scout, AGENT_SCRIPTS.loot, AGENT_SCRIPTS.walk, AGENT_SCRIPTS.link, AGENT_SCRIPTS.promote, AGENT_SCRIPTS.free, AGENT_SCRIPTS.push, ...AGENT_LIBS];

// digLog 24: one entry an epoch, about 150 bytes each; pushes 40: three gaps a
// dig, a re-push when the band lands short, about 120 bytes each
export const BOOK_LIMITS = {
  passwordByHost: 400,
  seen: 400,
  agents: 400,
  farm: 400,
  held: 120,
  links: 40,
  loose: 40,
  chars: 40,
  prizes: 20,
  digLog: 24,
  pushes: 40,
};
export const HELD_KEEP_MS = 2 * 3600e3;
export const KEEP_MAX_BYTES = 32000;
/** The scout on a host writes why its looter must leave (walk, link); "" = stay. */
export const STAND_FILE = "/dnet-stand.txt";

/** The value when it is a plain object, else an empty object. */
function asObject(value) {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value;
  }
  return {};
}

/** The value when it is an array, else an empty array. */
function asArray(value) {
  if (Array.isArray(value)) {
    return value;
  }
  return [];
}

/** The value as a number, or the fallback when that number is 0 or NaN. */
export function nonZeroNumberOr(value, fallback) {
  const converted = Number(value);
  if (converted) {
    return converted;
  }
  return fallback;
}

/** The value as text, or "" when the value is empty. */
export function textOrEmptyIfFalsy(value) {
  if (value) {
    return String(value);
  }
  return "";
}

/** The value, or the fallback when the value is falsy. */
export function valueOrIfFalsy(value, fallback) {
  if (value) {
    return value;
  }
  return fallback;
}

/** The view's stamp, or the empty view itself. */
export function viewStamp(view) {
  if (view) {
    return view.stamp;
  }
  return view;
}

// a write moves its key to the end, so trimming drops the least recently written
function putLast(record, key, value) {
  delete record[key];
  record[key] = value;
}

/** Delete the oldest keys until at most `limit` are left. */
function trimOldest(record, limit) {
  const keys = Object.keys(record);
  const extra = keys.slice(0, Math.max(0, keys.length - limit));
  for (const key of extra) {
    delete record[key];
  }
}

export function emptyBook() {
  return {
    formatVersion: BOOK_VERSION,
    passwordByHost: {},
    seen: {},
    loose: [],
    chars: [],
    held: {},
    links: {},
    claims: {},
    agents: {},
    farm: {},
    caches: {
      opened: 0,
      money: 0,
      programs: [],
      market: [],
      gifts: {},
      prizes: [],
    },
    maze: null,
    stats: emptyStats(),
  };
}

/**
 * The measured side of the dig: rowAt {depth: first crack ms} this epoch (rows/min and the dig ETA read it),
 * digLog [{digEpoch, startStamp, secondsToRow}] the earlier epochs' rowAt this node (startStamp = row 0's stamp, secondsToRow[d] = seconds to row d, null
 * unopened: the air-gap crossings show as the long steps), walks {lab: {at, seconds}} (wall time from the
 * first walker to the lab's password; null until won; kept across nodes, the grids are the game's constants),
 * digs = epochs this node, rowsLost = rows the installs threw away, pushes [{at, target, difficulty, threads,
 * calls, moved, row}] every finished push drone this node (the air-gap crossings priced per push; null unknown),
 * freedGb = blocked RAM the free drones cleared this epoch (the lobe's ring reads it as GB a minute).
 */
export function emptyStats(node = "") {
  return {
    node: textOrEmptyIfFalsy(node),
    digs: 1,
    rowsLost: 0,
    rowAt: {},
    digLog: [],
    walks: {},
    pushes: [],
    freedGb: 0,
  };
}

/** The value when it is a finite number, else null. */
function finiteNumberOrNull(value) {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  return null;
}

/** A push drone's last row as a stats.pushes entry: difficulty from the target's seen row. */
function pushEntry(book, row, now) {
  let seen = book.seen[String(row.target)];
  if (!seen) {
    seen = {};
  }
  return {
    at: now,
    target: textOrEmptyIfFalsy(row.target),
    difficulty: finiteNumberOrNull(seen.difficulty),
    threads: nonZeroNumberOr(row.threads, 0),
    calls: nonZeroNumberOr(row.calls, 0),
    moved: row.moved === true,
    row: finiteNumberOrNull(row.row),
  };
}

/**
 * A walk whose clock runs: a walker row started it and the lab's password has not landed. The flag is
 * `timing`, never `run`: a bare `run` bills ns.run's 1 GB to every drone that imports this file.
 */
export function isWalkRunning(walk) {
  if (!walk) {
    return false;
  }
  if (!Number.isFinite(Number(walk.at))) {
    return false;
  }
  return walk.timing === true || walk.seconds === null;
}

/** One epoch's rowAt as a digLog row {digEpoch, startStamp, secondsToRow}, or null under one row. */
export function digLogRow(rowAt, epoch) {
  const rows = [];
  for (const [depthKey, stampValue] of Object.entries(asObject(rowAt))) {
    const depth = Number(depthKey);
    const stamp = Number(stampValue);
    if (Number.isInteger(depth) && depth >= 0 && Number.isFinite(stamp)) {
      rows.push([depth, stamp]);
    }
  }
  if (!rows.length) {
    return null;
  }
  const stamps = rows.map((row) => row[1]);
  const firstStamp = Math.min(...stamps);
  const depths = rows.map((row) => row[0]);
  const seconds = Array(Math.max(...depths) + 1).fill(null);
  for (const [depth, stamp] of rows) {
    seconds[depth] = Math.round((stamp - firstStamp) / 1000);
  }
  return { digEpoch: nonZeroNumberOr(epoch, 0), startStamp: firstStamp, secondsToRow: seconds };
}

/** A find body: {formatVersion, kind, host, by, data, at}. */
export function findBody(kind, host, by, data = null, at = Date.now()) {
  return {
    formatVersion: WIRE_VERSION,
    kind: String(kind),
    host: textOrEmptyIfFalsy(host),
    by: textOrEmptyIfFalsy(by),
    data,
    at,
  };
}

/** An agent row's find body: a copy of the row, with gone set when the row is leaving (the lobe drops it at once). */
export function agentRowFind(host, key, row, gone) {
  const rowData = { ...row };
  if (gone) {
    rowData.gone = true;
  }
  return findBody(
    "agent",
    host,
    key,
    rowData,
  );
}

/** Save each string password of a {host: password} map, and drop its held mark. */
function savePasswords(book, passwords) {
  for (const [host, password] of Object.entries(asObject(passwords))) {
    if (typeof password === "string") {
      putLast(book.passwordByHost, host, password);
      delete book.held[host];
    }
  }
}

/** Add new loose passwords and new character rows, then keep only the newest of each. */
function addLists(book, loose, chars) {
  for (const password of asArray(loose)) {
    if (typeof password === "string" && !book.loose.includes(password)) {
      book.loose.push(password);
    }
  }
  for (const row of asArray(chars)) {
    if (!row) {
      continue;
    }
    const already = book.chars.some((other) => other.host === row.host && other.firstChar === row.firstChar && other.secondChar === row.secondChar);
    if (!already) {
      book.chars.push(row);
    }
  }
  book.loose = book.loose.slice(-BOOK_LIMITS.loose);
  book.chars = book.chars.slice(-BOOK_LIMITS.chars);
}

/**
 * Fold one find into the book (mutates, returns it). Kinds: password {foundPassword, seen}, clue {passwordByHost:
 * {host: pw}, loose, chars}, loose {list}, chars {list}, held {mark}|null, drop, claim
 * {until}, release, link {on, why}|null, agent {key, role, threads, ...}, cache {file,
 * message}, maze {labyrinthHost, map}. Unknown kinds and bad versions are ignored (false).
 */
export function applyFind(book, find, now = Date.now()) {
  if (!find || find.formatVersion !== WIRE_VERSION) {
    return false;
  }
  const host = textOrEmptyIfFalsy(find.host);
  const data = find.data;
  // the fields of the data; an empty data has none
  let fields = data;
  if (!fields) {
    fields = {};
  }
  switch (find.kind) {
    case "password": {
      if (!host || !data || typeof data.foundPassword !== "string") {
        return false;
      }
      savePasswords(book, { [host]: data.foundPassword });
      if (data.seen) {
        putLast(book.seen, host, { ...asObject(data.seen) });
      }
      let depth = NaN;
      if (data.seen) {
        depth = Number(data.seen.depth);
      }
      if (Number.isFinite(depth) && !(String(depth) in book.stats.rowAt)) {
        book.stats.rowAt[String(depth)] = now;
      }
      const walk = book.stats.walks[host];
      if (host in LAB_TABLE && isWalkRunning(walk)) {
        // a lab's password is the walk's win
        book.stats.walks[host] = { at: walk.at, seconds: Math.round((now - walk.at) / 1000) };
      }
      break;
    }
    case "clue":
      savePasswords(book, fields.passwordByHost);
      addLists(book, fields.loose, fields.chars);
      break;
    case "loose":
      addLists(book, fields.list, null);
      break;
    case "chars":
      addLists(book, null, fields.list);
      break;
    case "held":
      if (data === null || data === undefined) {
        delete book.held[host];
      } else {
        putLast(book.held, host, { ...asObject(data), at: nonZeroNumberOr(data.at, now) });
      }
      break;
    case "drop":
      delete book.passwordByHost[host];
      delete book.seen[host];
      delete book.held[host];
      break;
    case "claim":
      book.claims[host] = { by: String(find.by), until: nonZeroNumberOr(fields.until, now + 45000) };
      break;
    case "release":
      if (book.claims[host] && book.claims[host].by === String(find.by)) {
        delete book.claims[host];
      }
      break;
    case "link":
      if (data === null || data === undefined) {
        delete book.links[host];
      } else {
        putLast(book.links, host, { on: data.on === true, why: textOrEmptyIfFalsy(data.why), at: now });
      }
      break;
    case "agent": {
      let keyName = fields.key;
      if (!keyName) {
        let role = fields.role;
        if (!role) {
          role = "agent";
        }
        keyName = `${host}#${role}`;
      }
      const key = String(keyName);
      // farm rows are the lobe's alone: their own map keeps them out of the agents' view and the agents cap
      let rows = book.agents;
      if (fields.role === "farm") {
        rows = book.farm;
      }
      if (fields.role === "free") {
        // a free row's gb is its own cumulative count: the delta since its last row is what the net freed
        const previous = book.agents[key];
        let previousGb = 0;
        if (previous && previous.role === "free") {
          previousGb = nonZeroNumberOr(previous.ramGigabytes, 0);
        }
        const freedNow = Math.max(0, nonZeroNumberOr(data.ramGigabytes, 0) - previousGb);
        book.stats.freedGb = Math.round((nonZeroNumberOr(book.stats.freedGb, 0) + freedNow) * 100) / 100;
      }
      if (fields.gone === true) {
        // a drone's last row: its target is free to staff again now, not in agentStaleMs
        delete rows[key];
        if (data.role === "push") {
          book.stats.pushes = [...book.stats.pushes, pushEntry(book, data, now)].slice(-BOOK_LIMITS.pushes);
        }
        break;
      }
      putLast(rows, key, { ...asObject(data), host, at: now });
      // the first walker row starts the clock; a walk timed earlier keeps its seconds until this one lands.
      // A lab whose password we hold is walked: a walker the scout starts before the view carries it wins on its
      // first move, so its row would re-time the walk to 0 s. A first row that is the walker's last (end set:
      // the mid-walk rows were lost to a full port) gives no start: the walk stays unknown
      let isWalker = false;
      if (fields.role === "walk" && fields.labyrinthHost) {
        isWalker = true;
      }
      let walk;
      if (isWalker) {
        walk = book.stats.walks[data.labyrinthHost];
      }
      if (isWalker && !data.end && !(data.labyrinthHost in book.passwordByHost) && !isWalkRunning(walk)) {
        let seconds = null;
        if (walk) {
          seconds = walk.seconds;
        }
        book.stats.walks[data.labyrinthHost] = { at: now, seconds, timing: true };
      }
      break;
    }
    case "cache": {
      const reward = cacheReward(fields.message);
      const caches = book.caches;
      if (reward.kind === "contracts" && host) {
        // the brain lists these: ns.scan skips the dark net
        let known = caches.contractCacheHosts;
        if (!known) {
          known = [];
        }
        const contractHosts = new Set([...known, host]);
        caches.contractCacheHosts = [...contractHosts].slice(-12);
      }
      caches.opened += 1;
      if (reward.kind === "money" && Number.isFinite(reward.amount)) {
        caches.money += reward.amount;
      }
      if (reward.kind === "program" && !caches.programs.includes(reward.name)) {
        caches.programs.push(reward.name);
      }
      if (reward.kind === "market" && !caches.market.includes(reward.item)) {
        caches.market.push(reward.item);
      }
      if (reward.kind === "gift") {
        caches.gifts[reward.stockSymbol] = nonZeroNumberOr(caches.gifts[reward.stockSymbol], 0) + reward.shares;
      }
      if (reward.kind === "aug" && !caches.prizes.includes(reward.name)) {
        caches.prizes = [...caches.prizes, reward.name].slice(-BOOK_LIMITS.prizes);
      }
      break;
    }
    case "maze":
      if (fields.labyrinthHost) {
        let map = data.map;
        if (map === undefined) {
          map = null;
        }
        book.maze = { labyrinthHost: String(data.labyrinthHost), map, at: now };
      }
      break;
    default:
      return false;
  }
  for (const [key, mark] of Object.entries(book.held)) {
    if (!mark || now - nonZeroNumberOr(mark.at, 0) > HELD_KEEP_MS) {
      delete book.held[key];
    }
  }
  for (const [key, claim] of Object.entries(book.claims)) {
    if (!(Number(claim.until) > now)) {
      delete book.claims[key];
    }
  }
  for (const name of ["passwordByHost", "seen", "agents", "farm", "held", "links"]) {
    trimOldest(book[name], BOOK_LIMITS[name]);
  }
  return true;
}

/** Drop agent and farm rows not heard from in staleMs. Returns the dropped keys. */
export function pruneAgents(book, now, staleMs) {
  const dead = [];
  for (const rows of [book.agents, book.farm]) {
    for (const key of Object.keys(rows)) {
      const lastHeard = nonZeroNumberOr(rows[key].at, 0);
      if (!(now - lastHeard <= staleMs)) {
        delete rows[key];
        dead.push(key);
      }
    }
  }
  return dead;
}

/** Hosts the book names that `exists(host)` says are gone (false; unknown keeps them). */
export function staleBookHosts(book, exists) {
  const hosts = new Set([...Object.keys(book.passwordByHost), ...Object.keys(book.seen), ...Object.keys(book.held)]);
  return [...hosts].filter((host) => exists(host) === false);
}

/**
 * The agents' view, published on DNET_MAZE: {formatVersion, at, stamp, charisma, configuration, passwordByHost, held, loose,
 * chars, claims, links, agents{key: {role, host, threads, stockSymbol, gen}}, promote,
 * dig, maze}. `lobe` carries the lobe's fields.
 */
export function agentView(book, lobe = {}) {
  const agents = {};
  for (const [key, agent] of Object.entries(book.agents)) {
    // target: policy.js dronesOn keeps one free/push drone per target
    agents[key] = {
      role: agent.role,
      host: agent.host,
      threads: nonZeroNumberOr(agent.threads, 0),
      stockSymbol: agent.stockSymbol,
      gen: agent.gen,
      target: agent.target,
    };
  }
  let promote = lobe.promote;
  if (!promote) {
    promote = null;
  }
  let dig = null;
  if (Number.isFinite(lobe.dig)) {
    dig = lobe.dig;
  }
  // the stalled frontier row
  let push = null;
  if (lobe.push && Number.isFinite(Number(lobe.push.row))) {
    push = { row: Number(lobe.push.row), since: nonZeroNumberOr(lobe.push.since, 0) };
  }
  // the target lab's row: the scout next to it stays small so the walker gets the RAM (Number(null) is 0: never coerce)
  let labRow = null;
  if (typeof lobe.labRow === "number" && Number.isFinite(lobe.labRow)) {
    labRow = lobe.labRow;
  }
  return {
    formatVersion: WIRE_VERSION,
    at: nonZeroNumberOr(lobe.at, 0),
    stamp: textOrEmptyIfFalsy(lobe.stamp),
    charisma: nonZeroNumberOr(lobe.charisma, 0),
    configuration: asObject(lobe.configuration),
    passwordByHost: { ...book.passwordByHost },
    held: { ...book.held },
    loose: [...book.loose],
    chars: [...book.chars],
    claims: { ...book.claims },
    links: { ...book.links },
    agents,
    promote,
    dig,
    maze: book.maze,
    push,
    labRow,
  };
}

/** The generation body on DNET_GEN: farm workers exit when `gen` changes. */
export function generationBody(gen) {
  return { formatVersion: WIRE_VERSION, gen: nonZeroNumberOr(gen, 0) };
}

/**
 * The durable part for report.keep: {formatVersion, epoch, passwordByHost, seen, loose, chars, caches, stats}, at most
 * maxBytes as JSON. Over it: uncracked seen rows go first, then the oldest passwords. No maze map
 * (the file header says why).
 */
export function keepToSave(book, epoch = 0, maxBytes = KEEP_MAX_BYTES) {
  const keep = {
    formatVersion: BOOK_VERSION,
    epoch: nonZeroNumberOr(epoch, 0),
    passwordByHost: { ...book.passwordByHost },
    seen: { ...book.seen },
    loose: [...book.loose],
    chars: [...book.chars],
    caches: book.caches,
    stats: book.stats,
  };
  function keepSize() {
    return JSON.stringify(keep).length;
  }
  for (const host of Object.keys(keep.seen)) {
    if (keepSize() <= maxBytes) {
      break;
    }
    if (!(host in keep.passwordByHost)) {
      delete keep.seen[host];
    }
  }
  while (keepSize() > maxBytes && Object.keys(keep.passwordByHost).length) {
    const oldest = Object.keys(keep.passwordByHost)[0];
    delete keep.passwordByHost[oldest];
    delete keep.seen[oldest];
  }
  if (keepSize() > maxBytes) {
    keep.loose = [];
    keep.chars = [];
    keep.seen = {};
  }
  return keep;
}

/** The stats a keep carries, as a book holds them (an old keep has none). */
function statsOf(keep, node) {
  let stats;
  if (keep) {
    stats = keep.stats;
  }
  const saved = asObject(stats);
  let nodeName = saved.node;
  if (!nodeName) {
    nodeName = node;
  }
  if (!nodeName) {
    nodeName = "";
  }
  return {
    ...emptyStats(node),
    ...saved,
    node: String(nodeName),
    rowAt: asObject(saved.rowAt),
    digLog: asArray(saved.digLog),
    walks: asObject(saved.walks),
    pushes: asArray(saved.pushes).slice(-BOOK_LIMITS.pushes),
  };
}

/**
 * {book, why}: a keep back into a book; schema or epoch mismatch -> empty (why says so). A new
 * epoch in the same node keeps the stats: one more dig, the rows it opened counted as lost, its
 * rowAt folded into digLog. The walks carry on every new epoch, any node (the maze grids repeat).
 */
export function bookFromKeep(keep, epoch = 0, node = "") {
  const book = emptyBook();
  book.stats.node = textOrEmptyIfFalsy(node);
  if (!keep || typeof keep !== "object") {
    return { book, why: "none" };
  }
  if (keep.formatVersion !== BOOK_VERSION) {
    return { book, why: `schema:${keep.formatVersion}` };
  }
  if (Number(epoch) && Number(keep.epoch) && Number(keep.epoch) !== Number(epoch)) {
    const old = statsOf(keep, node);
    // a walk cut by the install never finished: only timed walks carry, as {at, seconds}
    const walks = {};
    for (const [lab, walk] of Object.entries(old.walks)) {
      if (walk && Number.isFinite(Number(walk.seconds)) && walk.seconds !== null) {
        walks[lab] = { at: nonZeroNumberOr(walk.at, 0), seconds: Number(walk.seconds) };
      }
    }
    book.stats.walks = walks;
    if (old.node && old.node === textOrEmptyIfFalsy(node)) {
      // row 0 is a real row: depth 0 counts, so a missing depth is -1, never `|| -1`
      let deepest = -1;
      for (const host of Object.keys(asObject(keep.passwordByHost))) {
        let seen = asObject(keep.seen)[host];
        if (!seen) {
          seen = {};
        }
        const depth = seen.depth;
        let rowDepth = -1;
        if (typeof depth === "number" && Number.isFinite(depth)) {
          rowDepth = depth;
        }
        deepest = Math.max(deepest, rowDepth);
      }
      const rows = deepest + 1;
      const dug = digLogRow(old.rowAt, keep.epoch);
      const digLog = [...old.digLog];
      if (dug) {
        digLog.push(dug);
      }
      book.stats = {
        ...old,
        digs: nonZeroNumberOr(old.digs, 1) + 1,
        rowsLost: nonZeroNumberOr(old.rowsLost, 0) + rows,
        rowAt: {},
        digLog: digLog.slice(-BOOK_LIMITS.digLog),
        walks,
        freedGb: 0,
      };
    }
    return { book, why: "newEpoch" };
  }
  for (const [host, password] of Object.entries(asObject(keep.passwordByHost))) {
    if (typeof password === "string") {
      book.passwordByHost[host] = password;
    }
  }
  for (const [host, saved] of Object.entries(asObject(keep.seen))) {
    book.seen[host] = { ...asObject(saved) };
  }
  book.loose = asArray(keep.loose).filter((password) => typeof password === "string").slice(-BOOK_LIMITS.loose);
  book.chars = asArray(keep.chars).slice(-BOOK_LIMITS.chars);
  const caches = asObject(keep.caches);
  book.caches = {
    opened: nonZeroNumberOr(caches.opened, 0),
    money: nonZeroNumberOr(caches.money, 0),
    programs: asArray(caches.programs),
    market: asArray(caches.market),
    gifts: asObject(caches.gifts),
    prizes: asArray(caches.prizes),
  };
  book.stats = statsOf(keep, node);
  return { book, why: "load" };
}

/** Counts for the report: hosts known, cracked, deepest opened row, agents per role. */
export function bookSummary(book) {
  const roles = {};
  for (const agent of Object.values(book.agents)) {
    let role = agent.role;
    if (!role) {
      role = "agent";
    }
    let count = roles[role];
    if (!count) {
      count = 0;
    }
    roles[role] = count + 1;
  }
  let deepest = -1;
  for (const [host, seen] of Object.entries(book.seen)) {
    if (host in book.passwordByHost && Number.isFinite(Number(seen.depth))) {
      deepest = Math.max(deepest, Number(seen.depth));
    }
  }
  const hosts = new Set([...Object.keys(book.passwordByHost), ...Object.keys(book.seen), ...Object.keys(book.held)]).size;
  return {
    hosts,
    cracked: Object.keys(book.passwordByHost).length,
    held: Object.keys(book.held).length,
    deepest,
    roles,
  };
}

/** FNV-1a over each text, a zero code after each: eight hex digits. */
export function codeStamp(texts) {
  let list = texts;
  if (!list) {
    list = [];
  }
  let hash = 0x811c9dc5;
  for (const text of list) {
    let piece = "";
    if (text !== null && text !== undefined) {
      piece = String(text);
    }
    for (let i = 0; i < piece.length; i++) {
      hash ^= piece.charCodeAt(i);
      // the 32-bit FNV multiply, kept as an unsigned 32-bit number
      hash = Math.imul(hash, 0x01000193) >>> 0;
    }
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}

/** The stamp of these texts, or "" when any is missing or empty (a failed copy). */
export function stampOf(texts) {
  let list = texts;
  if (!list) {
    list = [];
  }
  const allPresent = list.every((text) => typeof text === "string" && text.length > 0);
  if (allPresent) {
    return codeStamp(texts);
  }
  return "";
}

/**
 * Should an agent retire? `own` = the stamp of the files on its host at start, `live` = the
 * view's stamp. No live stamp never retires (lobe away). An empty own stamp retires at once
 * when a live one exists: an incomplete copy must not run stale code forever.
 */
export function shouldRetire(own, live) {
  if (!live) {
    return false;
  }
  return !own || own !== live;
}
