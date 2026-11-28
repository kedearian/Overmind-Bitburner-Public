// lobe/eye/pages-kit.js: the card shape every Eye page builds on: the sidebar groups and dot colours, the view
// block readers, the figure format, the clock basis and install verdict in words, and makeCard(). lobe/eye/pages.js
// owns it and re-exports its names.
// The group card files and pages.js import these; this file imports none of them. Pure, 0 GB.

import { formatNumber } from "/core/fmt.js";
import { shortDuration, whyText, isNumber, labelValueLine, keyInWords, textOrDash } from "/lobe/eye/rows.js";

/** Sidebar order and colour. */
export const GROUPS = [
  { key: "overview", label: "OVERVIEW", color: "primarylight" },
  { key: "harvest", label: "HARVEST", color: "money" },
  { key: "dominion", label: "DOMINION", color: "dominion" },
  { key: "evolution", label: "EVOLUTION", color: "evolution" },
  { key: "swarm", label: "SWARM", color: "info" },
];
/** Status -> dot colour (ok | warn | off | error). */
export const DOT_COLORS = {
  ok: "success",
  warn: "warning",
  off: "disabled",
  error: "error",
};

/** One block of the view, when it is an object; else null. */
export function viewBlock(view, key) {
  if (view && view[key] && typeof view[key] === "object") {
    return view[key];
  }
  return null;
}

/** The view's progress block, or an empty object. */
export function progressBlock(view) {
  const progress = viewBlock(view, "progress");
  if (progress) {
    return progress;
  }
  return {};
}

/** A figure: whole under 1000, two decimals over (641.67 rep reads as 642). */
export function formatFigure(value) {
  let decimals = 2;
  if (isNumber(value) && Math.abs(value) < 1000) {
    decimals = 0;
  }
  return formatNumber(value, decimals);
}

/** The install rule's count in words (brain/view.js install.why). */
export function installVerdictText(install) {
  const text = whyText(install.why);
  if (text) {
    return text;
  }
  return "no verdict yet";
}

/** A card: {key, group, title, short, status, summary, lines, pages?}; pages = tabs [{key, label, lines}]. */
export function makeCard(key, group, title, short, status, summary, lines, pages) {
  const result = {
    key,
    group,
    title,
    short,
    status,
    summary,
    lines,
  };
  if (pages) {
    result.pages = pages;
  }
  return result;
}

// the brain's lobe row (brain/lobes.js view st) in words, for a lobe that is off
const STATE = {
  absent: "never started",
  starting: "starting",
  up: "running",
  stale: "stale",
  stopped: "stopped",
  dead: "crashed",
};

/** The tab of a system lobe the brain does not run (b.off: brain/view.js systemsView): its reason, then its state and last word. */
export function offSystemCard(key, group, title, short, name, system, view) {
  let lobes = {};
  if (view && view["lobes"]) {
    lobes = view["lobes"];
  }
  const lobeRow = lobes[name];
  let lobeState = "never started";
  if (lobeRow) {
    let stateWord = STATE[lobeRow.lobeStatus];
    if (!stateWord) {
      stateWord = lobeRow.lobeStatus;
    }
    if (!stateWord) {
      stateWord = "?";
    }
    let lastWord = "";
    if (lobeRow.why) {
      lastWord = ` · last word: ${whyText(lobeRow.why)}`;
    }
    lobeState = `${stateWord}${lastWord}`;
  }
  let reason = whyText(system.why);
  if (!reason) {
    reason = "no reason given";
  }
  const lines = [labelValueLine("verdict", `off: ${reason}`, "disabled"), labelValueLine("lobe", lobeState, "disabled")];
  return makeCard(
    key,
    group,
    title,
    short,
    "off",
    "off",
    lines,
  );
}

// A system lobe's dot: ok while it speaks, warn once quiet 18 s (a live lobe reports within 2 x reportMs, 6 s the
// slowest; a stopped lobe's last report stays on its port), error on an error, else off.
function isStale(system) {
  if (!system || !system.lobe) {
    return false;
  }
  if (!isNumber(system.lobe.age)) {
    return false;
  }
  return system.lobe.age > 18000;
}

export function systemStatus(system) {
  if (!system || system.off) {
    return "off";
  }
  if (system.act === "error") {
    return "error";
  }
  if (system.lobe && system.lobe.mode === "error") {
    return "error";
  }
  if (!system.lobe) {
    return "off";
  }
  if (isStale(system)) {
    return "warn";
  }
  return "ok";
}

// ---- plain words: a verdict's why as a sentence; the raw key=value rides the tooltip ----
/** "noPayback" -> "no payback"; "a:b" -> "a (b)". */
function keyWords(text) {
  return keyInWords(text).replace(/^(.+?):(.+)$/, "$1 ($2)");
}

/** One why entry: true reads "k", false reads "no k", else "k v". */
function pairWords(entry) {
  const [key, value] = entry;
  if (value === true) {
    return keyWords(key);
  }
  if (value === false) {
    return `no ${keyWords(key)}`;
  }
  const name = keyWords(key);
  let shown = value;
  if (typeof value === "object") {
    shown = JSON.stringify(value);
  }
  return `${name} ${shown}`;
}

/** Any why in words: "k=v" pairs read "k v", false reads "no k", true reads "k". */
export function whyInWords(why) {
  if (why === null || why === undefined) {
    return "";
  }
  if (typeof why !== "object") {
    const text = String(why);
    const withWords = text.replace(/(\w+)=(\S+)/g, (match, key, value) => `${keyWords(key)} ${value}`);
    return withWords.replace(/\|(\d+)\b/g, " $1x$1");
  }
  const entries = Object.entries(why);
  const kept = entries.filter(([, value]) => value !== null && value !== "none");
  return kept.map(pairWords).join(", ");
}

export const ACTION_WORDS = {
  play: "playing",
  watch: "watching",
  run: "running",
  trade: "trading",
  wait: "waiting",
  buy: "buying",
  hold: "holding",
  idle: "idle",
  off: "off",
};

/** A system card's lobe row: what the lobe says it does and how long ago; stale once quiet 18 s. */
export function lobeLine(system) {
  const lobeReport = system.lobe;
  if (!lobeReport) {
    return { ...labelValueLine("lobe", "not running", "disabled"), tip: "not running" };
  }
  let age = "";
  if (isNumber(lobeReport.age)) {
    let staleWord = "";
    if (isStale(system)) {
      staleWord = "stale, last heard ";
    }
    age = ` · ${staleWord}${shortDuration(lobeReport.age / 1000)} ago`;
  }
  let modeWord = ACTION_WORDS[lobeReport.mode];
  if (!modeWord) {
    modeWord = lobeReport.mode;
  }
  if (!modeWord) {
    modeWord = "?";
  }
  let whyWords = whyInWords(lobeReport.why);
  if (!whyWords) {
    whyWords = "-";
  }
  const text = `${modeWord}: ${whyWords}${age}`;
  let color = "primary";
  if (isStale(system)) {
    color = "warning";
  }
  const row = labelValueLine("lobe", text, color);
  return { ...row, tip: `${textOrDash(lobeReport.mode)}: ${whyText(lobeReport.why)}` };
}
