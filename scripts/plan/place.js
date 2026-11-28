// plan/place.js: which host runs each wanted lobe, the home reserve, pads for one-shot
// children, and what is left as the HGW pool. One owner of host choice.
// Best fit, not roomiest first: workers fit any 1.75 GB hole, a 21.6 GB solver needs one whole block.
// Pure, 0 GB. placePlan is the algorithm; planPlace(c) adapts the brain's world and plans.
// Home first: once home holds the brain, every lobe, the due pads and homeMarginGb, every lobe and pad goes on home
// and HGW gets the thralls whole plus home's rest; before that (an 8-128 GB opening home) the best fit below.
// Gotchas: a running lobe never moves, except onto home under home first; home under 32 GB is all reserve;
// the pool is granted from maxGb (HGW subtracts its own workers), placement reads usedGb.
// The drone host: one thrall holds the drone files (no save bloat on the rest); drones go
// there when home is full, so it keeps a drone pad off the pool while home is small.
// The MANIFEST lives here too: every lobe, worker and drone (file, port, RAM, host rule, import closure; tools/test-manifest.mjs
// checks files[] against the code), and its RAM arithmetic: gb {fixed, sing} rows are Singularity children, priced per SF4 level by
// rowGb. Field reads that match an ns leaf bill RAM: use x["stock"], never a dotted read of it.

import { CHILD_FILES, CHILDREN, SNIPE_RAM_GB } from "/plan/corp/children.js";
import { valueOrIfFalsy, valueOrIfMissing } from "/core/helpers.js";

const PORTS_FILE = "core/ports.js";
const HELPERS_FILE = "core/helpers.js";
const KIT = ["lobe/kit.js", "core/log.js", PORTS_FILE, HELPERS_FILE];
const DRONE_DEPS = [PORTS_FILE, HELPERS_FILE];
const HGW_FILES = [
  "lobe/hgw.js",
  "lobe/hgw-cfg.js",
  "lobe/hgw/dispatch.js",
  "lobe/hgw/spare.js",
  "lobe/hgw/state.js",
  ...KIT,
  "core/formulas.js",
  "plan/hgw/alloc.js",
  "plan/hgw/batch.js",
  "plan/hgw/exp.js",
  "plan/hgw/hackloop.js",
  "plan/hgw/formulas.js",
  "plan/hgw/prep.js",
  "lobe/hgw/hackloop.js",
];
const STOCK_FILES = [
  "lobe/stock.js",
  "lobe/stock-cfg.js",
  "lobe/stock/core.js",
  "lobe/stock/book.js",
  "lobe/stock/trade.js",
  ...KIT,
  "plan/stock/no4s.js",
  "plan/stock/trader.js",
];
const SCREEN_PARTS = ["casino", "dom-core", "dom-keys", "dom-read", "dom-terminal", "exploits", "host", "infil", "player", "shop"];
const SCREEN_FILES = [
  "lobe/screen.js",
  "lobe/screen-cfg.js",
  ...KIT,
  "core/fmt.js",
  "core/names.js",
  "plan/casino/rng.js",
  "plan/infil/solve.js",
  "plan/infil/targets.js",
  ...SCREEN_PARTS.map((part) => `lobe/screen/${part}.js`),
];

const CORP_FILES = [
  "lobe/corp.js",
  "lobe/corp-cfg.js",
  ...KIT,
  ...[
    "allocate",
    "answers",
    "children",
    "data",
    "diner",
    "divisions",
    "finance",
    "husk",
    "jobs",
    "lab",
    "money",
    "office",
    "orders",
    "payout",
    "products",
    "research",
    "setup",
    "showcase",
    "snipe",
    "storage",
    "supply",
    "upgrades",
    "welfare"
  ].map((part) => `plan/corp/${part}.js`),
  "core/names.js"
];
// names: bribable (answers.js)
const EYE_FILES = [
  "lobe/eye.js",
  "lobe/eye-cfg.js",
  ...[
    "buttons",
    "dock",
    "rows",
    "pages",
    "pages-kit",
    "pages-overview",
    "pages-harvest",
    "pages-evolution",
    "systems",
    "sysview",
    "brain",
    "corp",
    "sleeve",
    "dnet",
    "hacknet",
    "theme",
    "grave",
    "frame",
    "paint",
    "widgets"
  ].map((part) => `lobe/eye/${part}.js`),
  ...KIT,
  "core/fmt.js",
  "core/targets.js"
];

// lobe: resident, has a CMD port; pin any|home|notHome; minHomeGb: not wanted below this home RAM.
function lobe(name, gb, files, extra = {}) {
  return {
    name,
    file: `lobe/${name}.js`,
    kind: "lobe",
    port: `CMD_${name.toUpperCase()}`,
    ramGigabytes: gb,
    pin: "any",
    minHomeGb: 0,
    threads: 1,
    files,
    ...extra,
  };
}

function worker(name, gb) {
  return {
    name: `worker/${name}`,
    file: `worker/${name}.js`,
    kind: "worker",
    port: null,
    ramGigabytes: gb,
    pin: "any",
    minHomeGb: 0,
    threads: 0,
    files: [`worker/${name}.js`],
  };
}

function drone(name, gb, deps = [PORTS_FILE], pin = "any") {
  return {
    name: `drone/${name}`,
    file: `drone/${name}.js`,
    kind: "drone",
    port: null,
    ramGigabytes: gb,
    pin,
    minHomeGb: 0,
    threads: 1,
    files: [`drone/${name}.js`, ...deps],
  };
}

// A Singularity child's RAM: a fixed part plus the Singularity calls, priced by rowGb.
function fixedPlusSing(fixed, sing) {
  return { fixed, sing };
}

// group workers: a lobe execs them itself (corp children on the pad, dnet agents on dark net
// hosts and home); not pool workers, so WORKER_FILES leaves them out
function groupWorker(group, file, gb, deps, pin = "any") {
  return {
    name: file.replace(/\.js$/, ""),
    file,
    kind: "worker",
    group,
    port: null,
    ramGigabytes: gb,
    pin,
    minHomeGb: 0,
    threads: 0,
    files: [file, ...deps],
  };
}

// rest 41.6
const CORP_GB = {
  finance: 61.6,
  supply: 61.6,
  "read-books": 51.6,
  "read-shop": 31.6,
  shed: 21.6,
  cash: 21.6,
  "read-stock": 21.6,
  snipe: SNIPE_RAM_GB,
};
const OPS = "core/ops.js"; // the action children's shared op loop (0 GB); the readers keep their own shape
// the corp children that import core/helpers.js
const CORP_HELPER_CHILDREN = ["cash", "finance", "grow", "office", "product", "read-books", "read-shop", "read-stock", "snipe", "supply", "warehouse", "welfare"];
const CORP_CHILDREN = CHILD_FILES.map((file) => {
  const childName = file.slice(12, -3);
  const gb = valueOrIfFalsy(CORP_GB[childName], 41.6);
  let deps = [PORTS_FILE];
  if (Object.values(CHILDREN).includes(file)) {
    deps = [PORTS_FILE, OPS];
  }
  if (CORP_HELPER_CHILDREN.includes(childName)) {
    deps.push(HELPERS_FILE);
  }
  return groupWorker(
    "corp",
    file,
    gb,
    deps,
  );
});
// the standing pad: the biggest child but the snipe drone, which gets its pad only while it is pending (corpPadGb)
const STANDING_CHILDREN = CORP_CHILDREN.filter((row) => row.file !== "worker/corp/snipe.js");
export const CORP_PAD_GB = Math.max(...STANDING_CHILDREN.map((row) => row.ramGigabytes));
const DNET_LIB = [PORTS_FILE, "plan/dnet/book.js", "plan/dnet/data.js"];
const SOLVE_SUFFIXES = ["", "-data", "-read", "-hint", "-probe", "-place", "-number", "-hill"];
const DNET_SOLVE = [...DNET_LIB, "core/log.js", ...SOLVE_SUFFIXES.map((suffix) => `plan/dnet/solve${suffix}.js`)];
const DNET_READ = [...DNET_LIB, "core/log.js", "plan/dnet/solve-data.js"];
const DNET_SCOUT = [...DNET_SOLVE, "plan/dnet/policy.js", "plan/dnet/crack.js"]; // the lobe's hands ride with the scout
// RAM as the game bills it
const DNET_AGENT_TABLE = [
  ["scout", 5.2, DNET_SCOUT],
  ["loot", 5.9, [...DNET_READ, "plan/dnet/solve-read.js"]],
  ["walk", 2.1, [...DNET_READ, "plan/dnet/maze.js"]],
  ["link", 13.6, DNET_LIB],
  ["promote", 3.6, DNET_LIB],
  ["farm", 2.2, DNET_LIB, "home"],
  ["free", 2.7, DNET_LIB],
  ["push", 5.6, DNET_LIB],
];
const DNET_AGENTS = DNET_AGENT_TABLE.map(([name, gb, deps, pin]) => groupWorker(
  "dnet",
  `worker/dnet/${name}.js`,
  gb,
  deps,
  pin,
));
const GO_PARTS = [
  "subnet",
  "board",
  "assess",
  "assess-regions",
  "search",
  "ai",
  "ai-moves",
  "mcts",
  "mcts-tree",
  "endgame",
  "known",
  "life",
  "life-base",
  "life-fate",
  "life-search",
  "rules",
];
// Singularity children: name, fixed GB, Singularity GB
const SING_TABLE = [
  ["travel", 1.6, 2],
  ["join", 1.6, 3],
  ["work", 1.6, 3.5],
  ["class", 1.6, 4.5],
  ["crime", 1.6, 5.5],
  ["buy", 1.6, 15],
  ["shop", 1.7, 4],
  ["home", 1.65, 6],
  ["backdoor", 3.65, 4],
  ["read", 1.6, 10.6],
  ["graft", 9.1, 2.5],
  ["rebuy", 2.3, 2],
];
const SLEEVE_FILES = [
  "lobe/sleeve.js",
  "lobe/sleeve-cfg.js",
  ...KIT,
  "core/names.js",
  "core/formulas.js",
  "lobe/sleeve/assign.js",
  "lobe/sleeve/rates.js",
  "lobe/sleeve/shop.js",
];

export const MANIFEST = [
  lobe("hgw", 5.5, HGW_FILES),
  lobe("screen", 3.2, SCREEN_FILES),
  lobe("eye", 1.6, EYE_FILES),
  // onDemand: a flag the brain's lobe view shows; base 1.6, its tactics pure (lobe/faction/tactics.js)
  lobe(
    "faction",
    1.6,
    ["lobe/faction.js", "lobe/faction-cfg.js", "lobe/faction/tactics.js", ...KIT],
    { onDemand: true },
  ),
  // RAM as the game bills it: getPrice unbound, getMaxShares bound; the 4S entry binds the two 4S reads and the two short names;
  // the two short entries bind run for the stop book's drone, which rides along (lobe/stock/core.js syncStops)
  lobe("stock", 12.6, STOCK_FILES, {
    extra: ["drone/stock-orders.js"],
    variants: { "stock-4s": 23.6, "stock-short": 18.6 },
  }),
  lobe("gang", 29.7, ["lobe/gang.js", "lobe/gang-cfg.js", ...KIT, "plan/gang/formulas.js", "plan/gang/tactics.js", "core/fmt.js"]),
  // its hand (sleeve-shop) rides along as an extra file: the lobe execs it on its own host
  lobe(
    "sleeve",
    35.4,
    SLEEVE_FILES,
    { extra: ["drone/sleeve-shop.js", ...DRONE_DEPS] },
  ),
  // rule: corp on home: children + frozen table ride along
  lobe("corp", 3.0, CORP_FILES, {
    extra: [...CHILD_FILES, OPS, "data/os-corp.txt"],
    pin: "home",
  }),
  lobe(
    "blade",
    69.1,
    [
      "lobe/blade.js",
      "lobe/blade-cfg.js",
      ...KIT,
      "core/formulas.js",
      ...["data", "actions", "tactics"].map((part) => `plan/blade/${part}.js`),
      "lobe/blade/city.js",
      "lobe/blade/skills.js"
    ]
  ),
  // RAM walk, no stopBladeburnerAction, no joinBladeburnerFaction (drone/blade-join.js); RAM as the game bills it
  lobe("go", 10.3, ["lobe/go.js", "lobe/go-cfg.js", ...KIT, ...GO_PARTS.map((part) => `plan/go/${part}.js`)]),
  lobe(
    "dnet",
    4.4,
    [
      "lobe/dnet.js",
      "lobe/dnet-cfg.js",
      "lobe/dnet/goal.js",
      "lobe/dnet/farm.js",
      ...KIT,
      "plan/dnet/book.js",
      "plan/dnet/data.js",
      "plan/dnet/promote.js",
      "core/formulas.js"
    ],
    { pin: "home" }
  ),
  // RAM walk, 4.40 GB (getPlayer 0.5, serverExists 0.1)
  // walk: 11 hacknet calls + getServerMoneyAvailable; home: hash servers run no script; minHomeGb: a resident 7.2 GB lobe
  // on an 8 GB opener home is tooBig and stalls the whole launch list
  lobe("hacknet", 7.2, ["lobe/hacknet.js", "lobe/hacknet-cfg.js", ...KIT, "plan/hacknet.js", "plan/hacknet/hashes.js"], {
    pin: "home",
    minHomeGb: 32,
  }),
  worker("hack", 1.75),
  worker("grow", 1.8),
  worker("weaken", 1.8),
  worker("xp", 1.75),
  worker("xpg", 1.75),
  worker("xph", 1.7),
  worker("share", 4),
  worker("charge", 2),
  ...CORP_CHILDREN,
  ...DNET_AGENTS,
  drone(
    "copy",
    2.2,
    [PORTS_FILE],
    "home",
  ),
  drone("kill", 2.3),
  drone(
    "reboot",
    3.4,
    ["core/log.js", PORTS_FILE],
    "home",
  ),
  drone(
    "rebirth",
    3.6,
    [],
    "home",
  ),
  drone(
    "install",
    fixedPlusSing(1.6, 5),
    DRONE_DEPS,
    "home",
  ),
  drone(
    "reset",
    fixedPlusSing(1.6, 5.5),
    DRONE_DEPS,
    "home",
  ),
  drone(
    "breach",
    fixedPlusSing(1.6, 32),
    DRONE_DEPS,
    "home",
  ),
  drone("cloud", 4.1, DRONE_DEPS),
  drone("buy-tix", 4.1),
  drone("buy-page", 6.7),
  drone("buy-4s-api", 4.1),
  drone("sell-all", 10.6, DRONE_DEPS), // sell-all: brain/sequence.js liquidate, a book no lobe reported; home, else the drone host
  drone("solve", 16.6, [...DRONE_DEPS, "plan/solve/code.js", "plan/solve/math.js", "plan/dnet/solve-data.js"]),
  drone("sleeve-shop", 9.6, DRONE_DEPS),
  drone("blade-join", 9.6), // blade-join: both join calls billed, one pressed per run
  drone("stanek-accept", 3.6, DRONE_DEPS),
  drone("stanek-place", 12.4, [...DRONE_DEPS, "plan/stanek/board.js"]),
  ...SING_TABLE.map(([name, fixed, sing]) => drone(`sing/${name}`, fixedPlusSing(fixed, sing), DRONE_DEPS)),
];

export const ROW_BY_NAME = Object.fromEntries(MANIFEST.map((row) => [row.name, row]));
export const ROW_BY_FILE = Object.fromEntries(MANIFEST.map((row) => [row.file, row]));
/** The workers the HGW lobe spreads over its pool: every pool host needs these files. */
export const WORKER_FILES = MANIFEST.filter((row) => row.kind === "worker" && !row.group).map((row) => row.file);
/** Every drone's closure, the Singularity children too: the drone host's extra files (place.js). The sing pad runs them there
 *  while home is small. */
const DRONE_ROWS = MANIFEST.filter((row) => row.kind === "drone");
export const DRONE_FILES = [...new Set(DRONE_ROWS.flatMap((row) => row.files))];
/** Lobes the small-home opening keeps while it holds the rest (holdLobes). */
export const LOBES_KEPT_ON_HOLD = ["hgw", "screen", "eye"]; // HGW: its wave earns the stake on the pool

// The manifest row with this name, or an empty object.
function rowOf(name) {
  return valueOrIfFalsy(ROW_BY_NAME[name], {});
}

/** Singularity price multiplier (RamCostGenerator.ts:82-95): 16 at SF4 0/1, 4 at 4.2, 1 at 4.3+ or in BN4. */
export function singularityRamMultiplier(sf4, node) {
  if (node === 4 || sf4 >= 3) {
    return 1;
  }
  if (sf4 === 2) {
    return 4;
  }
  return 16;
}

/** GB of a row (or a variant file) on this node and SF4 level. */
export function rowGb(row, sf4 = 0, node = 1, variant = null) {
  if (!row) {
    return null;
  }
  let gb = row.ramGigabytes;
  if (variant && row.variants && row.variants[variant]) {
    gb = row.variants[variant];
  }
  if (typeof gb === "number") {
    return gb;
  }
  return Math.round((gb.fixed + gb.sing * singularityRamMultiplier(sf4, node)) * 100) / 100;
}

/** Files a host needs to run these rows: their closures plus every worker, once each. */
export function filesFor(names) {
  const out = new Set(WORKER_FILES);
  for (const name of names) {
    for (const file of valueOrIfFalsy(rowOf(name).files, [])) {
      out.add(file);
    }
  }
  // the variant entries
  for (const name of names) {
    for (const variant of Object.keys(valueOrIfFalsy(rowOf(name).variants, {}))) {
      out.add(`lobe/${variant}.js`);
    }
  }
  // corp children and its table
  for (const name of names) {
    for (const file of valueOrIfFalsy(rowOf(name).extra, [])) {
      out.add(file);
    }
  }
  return [...out];
}

/** The largest Singularity child at this SF4 level: its pad. */
function largestSingGb(sf4) {
  const singRows = MANIFEST.filter((row) => row.name.startsWith("drone/sing/"));
  return Math.max(...singRows.map((row) => rowGb(row, sf4)));
}

// the verbs with no page path (brain/jobs.js: graft, rebuy): at SF4.1 their largest child is the pad (graft 49.1 GB)
function apiOnlySingGb(sf4) {
  return Math.max(...["graft", "rebuy"].map((name) => rowGb(ROW_BY_NAME[`drone/sing/${name}`], sf4)));
}

/** Owner "place". */
export const DEFAULTS = {
  brainGb: 5.75, // os-brain.js budget
  padMaxFraction: 0.25, // pads for one-shots take at most this share of the pool
  pairWindowS: 10, // a second pad only when two children are due this close together
  minPoolGb: 1.75, // a host with less room than one worker leaves the pool
  smallHomeGb: 32, // home under this is all reserve
  bigHomeGb: 1024, // home above this holds the big pad
  homePadGb: 8, // pad on home 32 GB .. 1 TB
  bigHomePadGb: 32, // pad on home above 1 TB
  // the biggest routine drone the drone host runs (the cloud, TIX and 4S buys at 4.1 GB), read from the drone table so a
  // RAM change there moves the pad; held when home can't take it
  droneHostPadGb: Math.max(...["kill", "cloud", "buy-tix", "buy-4s-api"].map((name) => rowGb(ROW_BY_NAME[`drone/${name}`]))),
  // home-first margin: what home keeps free past the brain, its lobes and the due pads. 64 GB holds one unpadded
  // Singularity drone at SF4 <= 1 (x16: a 2-4 GB call is 32-64 GB) and the workers that land between the brain's
  // read of used RAM and a drone's exec, so a due child never meets a home HGW filled to the last GB
  homeMarginGb: 64,
};

function round2(value) {
  return Math.round(value * 100) / 100;
}

function finiteOrZero(value) {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  return 0;
}

// The GB a per-host total holds for this host, 0 when it has none.
function gbOn(totals, hostName) {
  return valueOrIfFalsy(totals[hostName], 0);
}

function anyServer() {
  return true;
}

function byHostName(first, second) {
  if (first.host < second.host) {
    return -1;
  }
  if (first.host > second.host) {
    return 1;
  }
  return 0;
}

/** Home GB nobody but the brain and its drones may use. Under 32 GB: all of it. */
export function homeReserveGb(maxGb, brainGb = DEFAULTS.brainGb, cfg = DEFAULTS) {
  if (maxGb < cfg.smallHomeGb) {
    return maxGb;
  }
  if (maxGb > cfg.bigHomeGb) {
    return brainGb + cfg.bigHomePadGb;
  }
  return brainGb + cfg.homePadGb;
}

/**
 * placePlan({hosts, running, wants, oneShots, brainGb, configuration}) ->
 *   {place, keep, stop, tooBig, noRoom, pads, pool, poolGb, homeReserveGb, homeGrants, why}
 * hosts [{host, maxGb, usedGb, rooted, kind: home|thrall|hash}]; running [{key, host, ramGigabytes, pid}];
 * wants [{key, file, ramGigabytes, pin: any|home|notHome, priority}]; oneShots [{key, ramGigabytes, dueS, uncapped?}] (uncapped: past
 * padMaxFraction, the corp pad;
 * never a smaller pad than ramGigabytes: a pad under the child's GB is a host it can never run on);
 * homePads [{key, ramGigabytes, runningGb}] (GB a lobe runs itself on home: the dnet farm); homeGrants {key: GB} the grant home holds.
 * droneHost: the thrall with the drone files; a oneShot with drone: true pads only there or home.
 */
export function placePlan({
  hosts = [],
  running = [],
  wants = [],
  oneShots = [],
  homePads = [],
  brainGb = DEFAULTS.brainGb,
  droneHost = null,
  configuration: cfg = {},
} = {}) {
  const config = { ...DEFAULTS, ...cfg };
  const usable = hosts.filter((server) => server.rooted === true && server.kind !== "hash" && finiteOrZero(server.maxGb) > 0);
  usable.sort(byHostName);
  const byHost = Object.fromEntries(usable.map((server) => [server.host, server]));
  const home = usable.find((server) => server.kind === "home");
  // home first: every lobe and due pad fits on home with the margin to spare. The home pads
  // (the dnet farm) are not in the test: they take what is left (7b)
  const wantsGb = wants.reduce((sum, want) => sum + finiteOrZero(want.ramGigabytes), 0);
  const biggestOneShot = oneShots.reduce((most, oneShot) => Math.max(most, finiteOrZero(oneShot.ramGigabytes)), 0);
  const homeNeed = brainGb + wantsGb + biggestOneShot + config.homeMarginGb;
  let homeFirst = false;
  if (home) {
    homeFirst = home.maxGb >= homeNeed;
  }
  let reserve = 0;
  if (home) {
    if (homeFirst) {
      reserve = brainGb + config.homeMarginGb;
    }
    else {
      reserve = homeReserveGb(home.maxGb, brainGb, config);
    }
  }
  function pinOf(want) {
    if (homeFirst && want.pin !== "notHome") {
      return "home";
    }
    return want.pin;
  }
  const lobeGb = {}; // lobes on each host (kept + placed), for the pool
  const newGb = {}; // GB placed this pass, not yet in usedGb
  const padGb = {};
  function addTo(totals, key, gb) {
    totals[key] = valueOrIfFalsy(totals[key], 0) + gb;
  }
  const out = {
    place: [],
    keep: [],
    stop: [],
    tooBig: [],
    noRoom: [],
    pads: [],
    pool: [],
    poolGb: 0,
    homeReserveGb: round2(reserve),
    homeGrants: {},
  };
  const wantBy = Object.fromEntries(wants.map((want) => [want.key, want]));

  // 3. keep running lobes where they are; a lobe no longer wanted stops
  const kept = new Set();
  for (const runningLobe of running) {
    if (!wantBy[runningLobe.key]) {
      out.stop.push({ key: runningLobe.key, host: runningLobe.host, why: `[brain] chose stop ${runningLobe.key} because wanted=no` });
      continue;
    }
    // a variant swap (stock -> stock-4s when 4S lands): the running file is not the wanted one
    if (wantBy[runningLobe.key].file && runningLobe.file && runningLobe.file !== wantBy[runningLobe.key].file) {
      out.stop.push({ key: runningLobe.key, host: runningLobe.host, why: `[brain] chose stop ${runningLobe.key} because variant=${wantBy[runningLobe.key].file}` });
      continue;
    }
    if (!byHost[runningLobe.host]) {
      continue; // host gone or unrooted: placed again below
    }
    kept.add(runningLobe.key);
    addTo(lobeGb, runningLobe.host, finiteOrZero(runningLobe.ramGigabytes));
    out.keep.push({ key: runningLobe.key, host: runningLobe.host, ramGigabytes: finiteOrZero(runningLobe.ramGigabytes) });
  }

  function free(server) {
    return server.maxGb - finiteOrZero(server.usedGb) - gbOn(newGb, server.host) - gbOn(padGb, server.host);
  }
  // room for a want: on home a want not pinned there must stay out of the reserve
  function room(server, pin) {
    if (server.kind === "home" && pin !== "home") {
      return Math.min(free(server), server.maxGb - reserve - gbOn(lobeGb, server.host) - gbOn(padGb, server.host));
    }
    return free(server);
  }
  function capOf(server) {
    if (server.kind === "home") {
      return server.maxGb - brainGb;
    }
    return server.maxGb;
  }
  // the most a lobe with this pin can ever hold on a host: a lobe not pinned to home never takes home's reserve
  function lobeCap(server, pin) {
    if (server.kind === "home" && pin !== "home") {
      return server.maxGb - reserve;
    }
    return capOf(server);
  }
  function pinOk(server, pin) {
    if (pin === "home") {
      return server.kind === "home";
    }
    if (pin === "notHome") {
      return server.kind !== "home";
    }
    return true;
  }
  // workers that may end there
  function reclaim(server) {
    return Math.max(0, finiteOrZero(server.usedGb) - gbOn(lobeGb, server.host));
  }
  function padOk(server) {
    return !(server.kind === "home" && server.maxGb < config.smallHomeGb);
  }
  function bestFit(gb, pin) {
    const fits = usable.filter((server) => pinOk(server, pin) && capOf(server) >= gb && room(server, pin) >= gb);
    fits.sort((first, second) => {
      const homeLast = Number(first.kind === "home") - Number(second.kind === "home");
      if (homeLast) {
        return homeLast;
      }
      return (room(first, pin) - gb) - (room(second, pin) - gb);
    });
    return valueOrIfFalsy(fits[0], null);
  }
  function roomiest(gb, pin, allowed = anyServer) {
    const fits = usable.filter((server) => allowed(server) && pinOk(server, pin) && capOf(server) >= gb && padOk(server));
    fits.sort((first, second) => (room(second, pin) + reclaim(second)) - (room(first, pin) + reclaim(first)));
    return valueOrIfFalsy(fits[0], null);
  }

  // 3a. home first: a lobe kept on a thrall moves to home. Home holds its room off the pool; once that room is free the
  // lobe gets a stop (a graceful bye, restart-safe) and the next pass places it on home
  if (homeFirst) {
    const moving = out.keep.filter((keptLobe) => keptLobe.host !== home.host && pinOf(wantBy[keptLobe.key]) === "home");
    for (const keptLobe of moving) {
      const fits = room(home, "home") >= keptLobe.ramGigabytes;
      addTo(padGb, home.host, keptLobe.ramGigabytes);
      let why = "moveDrain";
      if (fits) {
        why = "move";
      }
      out.pads.push({
        key: keptLobe.key,
        host: home.host,
        ramGigabytes: keptLobe.ramGigabytes,
        why,
      });
      if (fits) {
        out.stop.push({
          key: keptLobe.key,
          host: keptLobe.host,
          why: `[brain] chose stop ${keptLobe.key} because move=home`,
          cause: "move",
        });
      }
    }
  }

  // 3b. home too small for a drone: the drone host keeps one drone's room off lobes and pool
  if (byHost[droneHost] && (!home || home.maxGb - brainGb < config.droneHostPadGb)) {
    addTo(padGb, droneHost, config.droneHostPadGb);
    out.pads.push({
      key: "drones",
      host: droneHost,
      ramGigabytes: config.droneHostPadGb,
      why: "droneHost",
    });
  }

  // 3c. the Singularity pad (SF4.2+, planPlace): home, else the drone host, keeps the largest child's room when it has
  // 4x to spare
  let singAt = null;
  if (config.singPadGb > 0) {
    singAt = [home, byHost[droneHost]].find((server) => server && server.maxGb >= 4 * config.singPadGb);
  }
  if (singAt) {
    addTo(padGb, singAt.host, config.singPadGb);
    out.pads.push({
      key: "sing",
      host: singAt.host,
      ramGigabytes: round2(config.singPadGb),
      why: "sing",
    });
  }

  // 4-6. new wants: priority, then largest first, then name, so a run repeats
  const fresh = wants.filter((want) => !kept.has(want.key));
  fresh.sort((first, second) => {
    const byPriority = valueOrIfFalsy(first.priority, 0) - valueOrIfFalsy(second.priority, 0);
    if (byPriority) {
      return byPriority;
    }
    const bySize = second.ramGigabytes - first.ramGigabytes;
    if (bySize) {
      return bySize;
    }
    if (first.key < second.key) {
      return -1;
    }
    return 1;
  });
  for (const asked of fresh) {
    const want = { ...asked, pin: pinOf(asked) };
    const server = bestFit(want.ramGigabytes, want.pin);
    if (server) {
      const left = round2(room(server, want.pin) - want.ramGigabytes);
      addTo(newGb, server.host, want.ramGigabytes);
      addTo(lobeGb, server.host, want.ramGigabytes);
      out.place.push({
        key: want.key,
        file: want.file,
        host: server.host,
        ramGigabytes: want.ramGigabytes,
        why: `[brain] chose place ${want.key} on ${server.host} because bestFit left=${left}GB`,
      });
      continue;
    }
    const allowedHosts = usable.filter((candidate) => pinOk(candidate, want.pin));
    const largest = allowedHosts.reduce((most, candidate) => Math.max(most, lobeCap(candidate, want.pin)), 0);
    if (largest < want.ramGigabytes) {
      out.tooBig.push({
        key: want.key,
        ramGigabytes: want.ramGigabytes,
        largestGb: round2(largest),
        why: `[brain] chose tooBig ${want.key} because gb=${want.ramGigabytes} largest=${round2(largest)}GB`,
      });
      continue;
    }
    const padHost = roomiest(want.ramGigabytes, want.pin, (candidate) => lobeCap(candidate, want.pin) >= want.ramGigabytes);
    let padName = "none";
    if (padHost) {
      padName = padHost.host;
    }
    out.noRoom.push({ key: want.key, ramGigabytes: want.ramGigabytes, why: `[brain] chose noRoom ${want.key} because gb=${want.ramGigabytes} pad=${padName}` });
    if (padHost) {
      addTo(padGb, padHost.host, want.ramGigabytes);
      out.pads.push({
        key: want.key,
        host: padHost.host,
        ramGigabytes: want.ramGigabytes,
        why: "noRoom",
      });
    }
  }

  // 7. pads for children due soon: the largest, a second only for a pair due together
  const poolBefore = usable.reduce((sum, server) => sum + Math.max(0, grant(server)), 0);
  function grant(server) {
    let homeReserve = 0;
    if (server.kind === "home") {
      homeReserve = reserve;
    }
    return server.maxGb - gbOn(lobeGb, server.host) - gbOn(padGb, server.host) - homeReserve;
  }
  const padCap = config.padMaxFraction * poolBefore;
  const due = [...oneShots];
  due.sort((first, second) => {
    const bySize = second.ramGigabytes - first.ramGigabytes;
    if (bySize) {
      return bySize;
    }
    return first.dueS - second.dueS;
  });
  function overCap(oneShot) {
    return oneShot.ramGigabytes > padCap && oneShot.uncapped !== true;
  }
  for (const oneShot of due.filter(overCap)) {
    out.noRoom.push({ key: oneShot.key, ramGigabytes: oneShot.ramGigabytes, why: `[brain] chose noPad ${oneShot.key} because gb=${oneShot.ramGigabytes} cap=${round2(padCap)}GB` });
  }
  const fit = due.filter((oneShot) => !overCap(oneShot));
  const picks = [];
  if (fit.length) {
    picks.push(fit[0]);
  }
  const pair = fit.slice(1).find((oneShot) => Math.abs(oneShot.dueS - fit[0].dueS) <= config.pairWindowS && fit[0].ramGigabytes + oneShot.ramGigabytes <= padCap);
  if (pair) {
    picks.push(pair);
  }
  // ...and an own child (the contract solver) always keeps its pad
  for (const oneShot of fit) {
    if (oneShot.own && !picks.includes(oneShot)) {
      picks.push(oneShot);
    }
  }
  for (const oneShot of picks) {
    // home first, and the corp child always (home only: it waits there for room); drone files live only there
    const allowed = (server) => {
      if (homeFirst || oneShot.home) {
        return server.kind === "home";
      }
      return !oneShot.drone || server.kind === "home" || server.host === droneHost;
    };
    const tight = usable.filter((server) => allowed(server) && padOk(server) && capOf(server) >= oneShot.ramGigabytes && room(server, "any") >= oneShot.ramGigabytes);
    tight.sort((first, second) => room(first, "any") - room(second, "any"));
    let server = tight[0];
    if (!server) {
      server = roomiest(oneShot.ramGigabytes, "any", allowed);
    }
    if (!server) {
      continue;
    }
    addTo(padGb, server.host, oneShot.ramGigabytes);
    out.pads.push({
      key: oneShot.key,
      host: server.host,
      ramGigabytes: oneShot.ramGigabytes,
      why: "due",
    });
  }

  // 7b. home pads (the dnet farm): GB a lobe runs itself on home, held off the pool. Its grant (homeGrants, the GB the lobe
  // is told) is at most what home holds past the reserve, its lobes and the other pads. The running part sits in usedGb;
  // the rest waits for HGW's home workers to drain (noRoom).
  for (const homePad of homePads) {
    let outside = 0;
    if (home) {
      outside = Math.max(0, home.maxGb - reserve - gbOn(lobeGb, home.host) - gbOn(padGb, home.host));
    }
    const total = Math.min(Math.max(finiteOrZero(homePad.ramGigabytes), finiteOrZero(homePad.runningGb)), outside);
    out.homeGrants[homePad.key] = round2(Math.min(finiteOrZero(homePad.ramGigabytes), outside));
    if (!(total > 0)) {
      continue;
    }
    const runningPart = Math.min(finiteOrZero(homePad.runningGb), total);
    const need = total - runningPart;
    const freeNow = room(home, "home");
    addTo(lobeGb, home.host, runningPart);
    addTo(padGb, home.host, need);
    // room: what the lobe may hold now, its running part and home's free past the other pads and the drones' margin. The
    // farm execs on free RAM, so while HGW's in-flight workers drain off its grant it would take the corp pad's room
    const launch = Math.max(0, Math.min(need, freeNow - (reserve - brainGb)));
    let why = "drain";
    if (freeNow >= need) {
      why = "home";
    }
    // held: not yet in usedGb
    out.pads.push({
      key: homePad.key,
      host: home.host,
      ramGigabytes: round2(total),
      held: round2(need),
      room: round2(runningPart + launch),
      why,
    });
    if (freeNow < need) {
      out.noRoom.push({
        key: homePad.key,
        ramGigabytes: round2(need),
        why: `[brain] chose noRoom ${homePad.key} because gb=${round2(need)} homeFree=${round2(freeNow)}GB wait=drain`,
      });
    }
  }

  // 8. the pool: what is left after lobes, pads and the home reserve
  for (const server of usable) {
    const gb = round2(grant(server));
    if (gb >= config.minPoolGb) {
      out.pool.push({ host: server.host, ramGigabytes: gb });
    }
  }
  out.poolGb = round2(out.pool.reduce((sum, entry) => sum + entry.ramGigabytes, 0));
  const placedList = out.place.map((placed) => `${placed.key}@${placed.host}`).join(",");
  out.why = {
    placed: valueOrIfFalsy(placedList, "none"),
    kept: out.keep.length,
    pool: out.poolGb,
    reserve: out.homeReserveGb,
    homeFirst,
  };
  if (out.tooBig.length) {
    out.why.tooBig = out.tooBig.map((item) => item.key).join(",");
  }
  if (out.noRoom.length) {
    out.why.noRoom = out.noRoom.map((item) => item.key).join(",");
  }
  return out;
}

// the pads the brain's drones run in: the Singularity child's, the drone host's, the contract solver's, Stanek's place drone's
const DRONE_PADS = ["sing", "drones", "solve", "stanek"];
/** GB a plan holds on home for others than the brain's drones (the corp child, the dnet farm's unlaunched part, a lobe's
 * move), not yet in home's usedGb: a drone execs on home's free RAM less this (brain/jobs.js homeFree), so the drones
 * do not take the corp pad's room right after an install. */
export function homeHeldGb(place) {
  let pads = [];
  if (place && place.pads) {
    pads = place.pads;
  }
  const held = pads.filter((pad) => pad.host === "home" && !DRONE_PADS.includes(pad.key));
  return round2(held.reduce((sum, pad) => sum + finiteOrZero(valueOrIfMissing(pad.held, pad.ramGigabytes)), 0));
}

function kindOf(server) {
  if (server.isHashServer) {
    return "hash";
  }
  if (server.name === "home") {
    return "home";
  }
  return "thrall";
}

/** A short stable tag for a copy list (djb2), echoed back by drone/copy.js. */
export function hashKey(text) {
  let hash = 5381;
  // djb2 kept to 32 unsigned bits at each step
  for (let i = 0; i < text.length; i++) {
    hash = ((hash * 33) ^ text.charCodeAt(i)) >>> 0;
  }
  return hash.toString(36);
}

/**
 * planPlace(c) -> placePlan's block plus the glue fields (os-brain.js reads them):
 * launch [{name, file, host, threads, gb}], stop [{name, cause: "move" | "plan"}] (the lobe's stop why), copy {hosts, files} | null,
 * copied ["host@tag"] (carried in prev), hgwPool [{host, gb}] for the HGW order.
 * A host that gets its copy this pass waits one pass before a lobe launches on it.
 */
export function planPlace(context) {
  const { world, plans } = context;
  const lobePlan = plans.lobes;
  if (!lobePlan || !Array.isArray(lobePlan.wants)) {
    return { formatVersion: 1, act: "none", why: { lobes: "none" } };
  }
  const config = DEFAULTS;
  const net = valueOrIfFalsy(world.net, {});
  const hosts = valueOrIfFalsy(net.hosts, []).map((server) => ({
    host: server.name,
    maxGb: finiteOrZero(server.maxGb),
    usedGb: finiteOrZero(server.usedGb),
    rooted: server.rooted === true,
    kind: kindOf(server),
  }));
  const wantGb = Object.fromEntries(lobePlan.wants.map((want) => [want.name, want.ramGigabytes]));
  const liveLobes = Object.entries(valueOrIfFalsy(world.lobes, {})).filter(([, info]) => info && info.pid);
  const running = liveLobes.map(([key, info]) => {
    let gb = wantGb[key];
    if (gb === null || gb === undefined) {
      gb = rowGb(ROW_BY_NAME[key]);
    }
    if (gb === null || gb === undefined) {
      gb = 0;
    }
    return {
      key,
      host: info.host,
      pid: info.pid,
      file: info.file,
      ramGigabytes: gb,
    };
  });
  let last = context.prev;
  if (context.prev) {
    last = context.prev.place;
  }
  const targets = hosts.filter((server) => server.rooted && server.kind !== "home" && server.kind !== "hash" && server.maxGb > 0);
  // with SF4 outside BN4 the drone host is one big enough for the padded API child (4x its room), else one sized for the routine drones.
  // At SF4.1 only the verbs with no page path are padded (jobs.js pathOf); at SF4.2 the largest child is priced x4
  // (RamCostGenerator.ts:82-95)
  let sf4 = 0;
  if (world.node && world.node.ownedSourceFiles) {
    sf4 = finiteOrZero(world.node.ownedSourceFiles[4]);
  }
  let inBn4 = false;
  if (world.node) {
    inBn4 = world.node.bitNodeNumber === 4;
  }
  let singGb;
  if (sf4 < 1 || inBn4) {
    singGb = 0;
  }
  else if (sf4 >= 2) {
    singGb = largestSingGb(sf4);
  }
  else {
    singGb = apiOnlySingGb(sf4);
  }
  let lastDroneHost = last;
  if (last) {
    lastDroneHost = last.droneHost;
  }
  let droneHost = null;
  if (singGb > 0) {
    droneHost = pickDroneHost(targets, lastDroneHost, 4 * singGb);
  }
  if (!droneHost) {
    droneHost = pickDroneHost(targets, lastDroneHost, config.droneHostPadGb);
  }
  const placeWants = lobePlan.wants.map((want) => ({
    key: want.name,
    file: want.file,
    ramGigabytes: want.ramGigabytes,
    pin: want.pin,
    priority: want.priority,
  }));
  const result = placePlan({
    hosts,
    running,
    wants: placeWants,
    oneShots: valueOrIfFalsy(lobePlan.oneShots, []),
    homePads: valueOrIfFalsy(lobePlan.homePads, []),
    brainGb: config.brainGb,
    droneHost,
    configuration: { ...config, singPadGb: singGb },
  });

  // copy: every thrall gets the workers; a thrall the plan gives a lobe (kept, placed or padded) also that lobe's closure;
  // the drone host also the drones.
  const files = WORKER_FILES;
  const droneFiles = DRONE_FILES.filter((file) => !files.includes(file));
  const lobesOn = {};
  for (const entry of [...result.keep, ...result.place, ...result.pads]) {
    if (rowOf(entry.key).kind === "lobe") {
      if (!lobesOn[entry.host]) {
        lobesOn[entry.host] = new Set();
      }
      lobesOn[entry.host].add(entry.key);
    }
  }
  function extraFilesFor(hostName) {
    const lobeNames = [...valueOrIfFalsy(lobesOn[hostName], [])];
    let hostDroneFiles = [];
    if (hostName === droneHost) {
      hostDroneFiles = droneFiles;
    }
    const unique = new Set([...filesFor(lobeNames), ...hostDroneFiles]);
    return [...unique].filter((file) => !files.includes(file));
  }
  const extra = Object.fromEntries(targets.map((server) => [server.host, extraFilesFor(server.host)]));
  // per host: a tag of its list; the copy drone echoes the job's key, here {host: tag}, so a host counts as copied only
  // once a copy of ITS current list said so
  const tags = Object.fromEntries(targets.map((server) => {
    const list = [...files, ...extra[server.host]].sort();
    return [server.host, hashKey(list.join("|"))];
  }));
  let copiedBefore = [];
  if (last && last.copied) {
    copiedBefore = last.copied;
  }
  const copied = new Set(copiedBefore);
  for (const done of valueOrIfFalsy(context.dones, [])) {
    if (done.commandName !== "copy" || !done.body || !done.body.data) {
      continue;
    }
    const key = done.body.data.key;
    if (key && typeof key === "object" && Array.isArray(done.body.data.hosts)) {
      for (const hostName of done.body.data.hosts) {
        copied.add(`${hostName}@${key[hostName]}`);
      }
    }
  }
  const need = targets.map((server) => server.host).filter((hostName) => !copied.has(`${hostName}@${tags[hostName]}`));
  const ready = result.place.filter((placed) => !need.includes(placed.host));
  const launch = ready.map((placed) => ({
    name: placed.key,
    file: placed.file,
    host: placed.host,
    threads: 1,
    ramGigabytes: placed.ramGigabytes,
  }));
  // a pad is ready once its host holds the files (corp children and their table ride the copy)
  const pads = result.pads.map((pad) => ({ ...pad, ready: pad.host === "home" || !need.includes(pad.host) }));
  let act = "steady";
  if (result.tooBig.length || result.noRoom.length) {
    act = "short";
  }
  else if (launch.length || need.length) {
    act = "launch";
  }
  function onlyNeeded(byHost) {
    const hostNames = need.filter((hostName) => byHost[hostName] && byHost[hostName].length !== 0);
    return Object.fromEntries(hostNames.map((hostName) => [hostName, byHost[hostName]]));
  }
  let copy = null;
  if (need.length) {
    copy = {
      hosts: need,
      files,
      key: onlyNeeded(tags),
      extra: onlyNeeded(extra),
    };
  }
  const why = {
    ...result.why,
    copy: need.length,
    droneHost: valueOrIfFalsy(droneHost, "none"),
  };
  const stop = result.stop.map((stopped) => ({ name: stopped.key, cause: valueOrIfFalsy(stopped.cause, "plan") }));
  return {
    formatVersion: 1,
    act,
    ...result,
    pads,
    why,
    launch,
    stop,
    copy,
    files,
    droneHost,
    droneFiles,
    // every list a copy ever confirmed: files are never deleted, so a host that held a list still holds it (an install and a
    // deploy reset the set); a lobe whose best host moves back before it launches needs no second copy pass
    copied: [...copied],
    hgwPool: result.pool,
    drones: [],
  };
}

/** The drone host: the last pick while rooted and big enough, else the largest maxGb, then name. */
export function pickDroneHost(targets, lastName, minGb = DEFAULTS.droneHostPadGb) {
  const bigEnough = targets.filter((server) => server.maxGb >= minGb);
  if (lastName && bigEnough.some((server) => server.host === lastName)) {
    return lastName;
  }
  bigEnough.sort((first, second) => {
    const bySize = second.maxGb - first.maxGb;
    if (bySize) {
      return bySize;
    }
    if (first.host < second.host) {
      return -1;
    }
    return 1;
  });
  const best = bigEnough[0];
  if (best) {
    return best.host;
  }
  return null;
}
