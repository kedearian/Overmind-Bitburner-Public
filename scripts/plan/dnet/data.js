// plan/dnet/data.js: the dark net's fixed tables: the one maze table, cache programs, and the
// cache-message reader. 0 GB, pure, no imports.
// The brain (brain/orders.js), the agents and the lobe all import from here. Model ids, response codes, word lists and primes live in plan/dnet/solve.js.
// Sources: src/DarkNet/Enums.ts, effects/labyrinth.ts, effects/cacheFiles.ts (v3.0.1).
// Gotcha: the cache strings are pinned by test-dnet-lobe; a game update that rewords them
// shows up there first.

// ---- the labyrinth: the one maze table (labyrinth.ts labData, getCurrentLabName, getLabAugReward)

/** Lab hosts shallowest first: depth = the net's depth while it is current, cha = moves gate. */
export const LAB_TABLE = {
  th3_l4byr1nth: { depth: 7, charismaNeeded: 300, width: 20, height: 14 },
  cru3l_l4byr1nth: { depth: 12, charismaNeeded: 600, width: 30, height: 20 },
  m3rc1l3ss_l4byr1nth: { depth: 19, charismaNeeded: 1500, width: 40, height: 26 },
  ub3r_l4byr1nth: { depth: 23, charismaNeeded: 2500, width: 60, height: 40 },
  et3rn4l_l4byr1nth: { depth: 29, charismaNeeded: 3000, width: 60, height: 40 },
  end13ss_l4byr1nth: { depth: 31, charismaNeeded: 3500, width: 60, height: 40 },
  f1n4l_l4byr1nth: { depth: 36, charismaNeeded: 4000, width: 60, height: 40 },
  b0nus_l4byr1nth: { depth: 36, charismaNeeded: 4000, width: 60, height: 40 },
};
/** The augs the mazes pay, in getLabAugReward's order. */
export const LAB_AUGS = [
  "The W1ngs of Icarus",
  "The B00ts of Perseus",
  "The H4mmer of Daedalus",
  "The St4ff of Asclepius",
  "The L4w of Bayes",
  "The B1ade of Solomonoff",
];
export const RED_PILL_AUG = "The Red Pill";
export const NEUROFLUX_AUG = "NeuroFlux Governor";
/** The cache a walked maze drops (LAB_CACHE_NAME). */
export const LAB_CACHE = "the_great_work";

/** True for the rows right above an air gap (7, 15, 23...): every eighth row. */
export function isPadRow(depth) {
  if (!Number.isFinite(Number(depth))) {
    return false;
  }
  return (Number(depth) + 1) % 8 === 0;
}

/** Charisma exp of one bleed at exp mult 1: 50 (500 + C) / 500 (Darknet.ts heartbleed). */
export function dnetFarmExpPerCall(charisma) {
  let skill = Number(charisma);
  if (!skill) {
    skill = 0;
  }
  skill = Math.max(0, skill);
  return (50 * (500 + skill)) / 500;
}

/** The installed augs as a set; anything that is not an array counts as none. */
function installedSet(installed) {
  if (Array.isArray(installed)) {
    return new Set(installed);
  }
  return new Set([]);
}

/** The maze on the net now (getCurrentLabName): installed augs only, never the queue. */
export function currentLabName(installed, node, allowTRP) {
  const have = installedSet(installed);
  const [wings, boots, hammer, staff, law, sword] = LAB_AUGS;
  if (!have.has(wings)) {
    return "th3_l4byr1nth";
  }
  if (!have.has(boots)) {
    return "cru3l_l4byr1nth";
  }
  if (!have.has(hammer)) {
    return "m3rc1l3ss_l4byr1nth";
  }
  if (!have.has(staff)) {
    return "ub3r_l4byr1nth";
  }
  if (Number(node) === 15) {
    if (!have.has(RED_PILL_AUG)) {
      return "et3rn4l_l4byr1nth";
    }
    if (!have.has(law)) {
      return "end13ss_l4byr1nth";
    }
    if (!have.has(sword)) {
      return "f1n4l_l4byr1nth";
    }
    return "b0nus_l4byr1nth";
  }
  if (!have.has(law)) {
    return "et3rn4l_l4byr1nth";
  }
  if (!have.has(sword)) {
    return "end13ss_l4byr1nth";
  }
  if (allowTRP && !have.has(RED_PILL_AUG)) {
    return "f1n4l_l4byr1nth";
  }
  return "b0nus_l4byr1nth";
}

/** The aug the current maze pays (getLabAugReward). allowTRP = DarknetLabyrinthRewardsTheRedPill > 0. */
export function labAugReward(installed, node, allowTRP) {
  const have = installedSet(installed);
  // The first maze aug we do not have yet; undefined once we have them all.
  const next = LAB_AUGS.find((name) => !have.has(name));
  if (next === undefined) {
    if (have.has(RED_PILL_AUG) || !allowTRP) {
      return NEUROFLUX_AUG;
    }
    return RED_PILL_AUG;
  }
  if (Number(node) === 15 && next === LAB_AUGS[4] && !have.has(RED_PILL_AUG)) {
    return RED_PILL_AUG;
  }
  return next;
}

// ---- caches (cacheFiles.ts)

const SUFFIX = { "": 1, k: 1e3, m: 1e6, b: 1e9, t: 1e12, q: 1e15, Q: 1e18 };

/** "$12.500m" (formatMoney) -> 12500000, or null. */
export function parseMoney(text) {
  let input = text;
  if (!input) {
    input = "";
  }
  const match = String(input).match(/^-?\$?([\d,]+(?:\.\d+)?)([kmbtqQ]?)$/);
  if (!match) {
    return null;
  }
  const digits = match[1].replace(/,/g, "");
  return Number(digits) * SUFFIX[match[2]];
}

/**
 * What a cache paid, from its message (getRewardFromCache). Returns {kind, ...}: money
 * {amount}, gift {shares, stockSymbol}, program {name}, market {item: wse|tix|4s}, aug {name},
 * data, contracts, or other {text}.
 */
export function cacheReward(message) {
  let input = message;
  if (!input) {
    input = "";
  }
  const text = String(input);

  const augMatch = text.match(/cache with the augmentation (.+?)!/);
  if (augMatch) {
    return { kind: "aug", name: augMatch[1] };
  }

  const moneyMatch = text.match(/discovered a cache with (\S+)\.$/);
  if (moneyMatch) {
    return { kind: "money", amount: parseMoney(moneyMatch[1]) };
  }

  const giftMatch = text.match(/stock option cache containing (\d+) shares of (\S+?)!/);
  if (giftMatch) {
    return { kind: "gift", shares: Number(giftMatch[1]), stockSymbol: giftMatch[2] };
  }

  const programMatch = text.match(/discovered the program (\S+)\./);
  if (programMatch) {
    return { kind: "program", name: programMatch[1] };
  }

  if (/stolen WSE Account/.test(text)) {
    return { kind: "market", item: "wse" };
  }
  if (/stolen TIX API access point/.test(text)) {
    return { kind: "market", item: "tix" };
  }
  if (/stolen 4S Data/.test(text)) {
    return { kind: "market", item: "4s" };
  }
  if (/data file cache/.test(text)) {
    return { kind: "data" };
  }
  if (/New coding contracts/.test(text)) {
    return { kind: "contracts" };
  }
  return { kind: "other", text: text.slice(0, 80) };
}

/**
 * Why a looter leaves this cache shut, or "" to open it. A maze cache queues its aug at once
 * (each queued aug raises every later aug price 1.9x), so off the maze route it waits for
 * the install: `open` is the lobe's view.openMazeCaches (a maze request, or the brain's last call).
 */
export function cacheHoldReason(file, open) {
  let name = file;
  if (!name) {
    name = "";
  }
  if (!String(name).includes(LAB_CACHE)) {
    return "";
  }
  if (open === true) {
    return "";
  }
  return "mazeCacheHeld";
}
