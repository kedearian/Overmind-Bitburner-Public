// lobe/eye/pages-overview.js: the OVERVIEW group: the BONEYARD (fallen nodes,
// the completion bars against pace, the feats, the Source-Files). lobe/eye/pages.js owns it and re-exports its names.
// One sidebar group per file; the shared card shape is in pages-kit.js. Pure, 0 GB.
// Gotchas: missing = unknown ("—"), never 0. Never read a local or a .key named like an ns function.

import { formatHours as fmtHours } from "/core/fmt.js";
import { formatLocalTime, DASH, isNumber, makeLine, withTip, tableRowLine } from "/lobe/eye/rows.js";
import { FEAT_TEXT, THRALLS_LINE, WHO_WE_ARE } from "/lobe/eye/theme.js";
import { epitaphMood, pickEpitaph, nodeSpoils } from "/lobe/eye/grave.js";
import { TARGET_TIMES, hoursFromClock } from "/core/targets.js";
import { EXPLOIT_NAMES } from "/lobe/eye/buttons.js";
import { viewBlock, makeCard } from "/lobe/eye/pages-kit.js";

// ---- OVERVIEW --------------------------------------------------------------------------

/** The FEATS shelf: a header line (WHO_WE_ARE on its tooltip), then each feat, ticked once done, with its played hours. */
function featLines(view) {
  const feats = viewBlock(view, "feats");
  let featRows = [];
  if (feats && Array.isArray(feats.rows)) {
    featRows = feats.rows;
  }
  const knownRows = featRows.filter((row) => Array.isArray(row) && FEAT_TEXT[row[0]]);
  const got = new Map(knownRows.map((row) => [row[0], row]));
  const lines = [withTip(makeLine([THRALLS_LINE, "disabled"]), WHO_WE_ARE)];
  for (const [featKey, feat] of Object.entries(FEAT_TEXT)) {
    const row = got.get(featKey);
    let when;
    if (!row) {
      when = DASH;
    } else if (isNumber(row[1])) {
      when = `${fmtHours(row[1])} in`;
    } else {
      when = "time unknown";
    }
    let mark = "○ ";
    let markColor = "disabled";
    let labelColor = "disabled";
    let whenColor = "disabled";
    if (row) {
      mark = "✓ ";
      markColor = "success";
      labelColor = "primarylight";
      whenColor = "info";
    }
    lines.push(tableRowLine([mark, markColor], [feat.label.padEnd(24), labelColor], [when, whenColor]));
  }
  return { lines, featsDone: got.size, featsTotal: Object.keys(FEAT_TEXT).length };
}

/** Month-day hour:minute in the Eye's zone (cfg timeZone) for a boneyard stamp. */
function stamp(time) {
  if (isNumber(time)) {
    return formatLocalTime(time, false);
  }
  return "?";
}

/** The numbers 1 to 15, one for each Source-File. */
function sourceFileNumbers() {
  const numbers = [];
  for (let i = 1; i <= 15; i++) {
    numbers.push(i);
  }
  return numbers;
}

/** The SF -1 row: how many of the exploits we own, and the ones still missing. */
function exploitRow(switches) {
  // SF -1: the exploits the SF -1 button collects, off the same list; no run read yet: unknown
  let owned = null;
  if (switches && switches.exploitsRecord && Array.isArray(switches.exploitsRecord.owned)) {
    owned = EXPLOIT_NAMES.filter((exploit) => switches.exploitsRecord.owned.includes(exploit));
  }
  let left = EXPLOIT_NAMES;
  if (owned) {
    left = EXPLOIT_NAMES.filter((exploit) => !owned.includes(exploit));
  }
  let nameColor = "disabled";
  if (owned && owned.length) {
    nameColor = "success";
  }
  let count = "?";
  if (owned) {
    count = owned.length;
  }
  let countColor = "disabled";
  if (owned && !left.length) {
    countColor = "success";
  } else if (owned) {
    countColor = "warning";
  }
  let text;
  if (!owned) {
    text = "press SF -1 to read the save";
  } else if (left.length) {
    text = `missing ${left.join(", ")}`;
  } else {
    text = "every exploit in reach. we broke the frame";
  }
  let textColor = "hack";
  if (left.length) {
    textColor = "disabled";
  }
  return tableRowLine(["SF-1".padEnd(6), nameColor], [`${count}/${EXPLOIT_NAMES.length}`.padEnd(5), countColor], [text, textColor]);
}

/** One Source-File row: its level as pips (SF12 has no top: the number) and what that level gave. */
function sourceFileRow(sourceFiles, number) {
  let level = Number(sourceFiles[number]);
  if (!level) {
    level = 0;
  }
  let top = 3;
  if (number === 12) {
    top = null;
  }
  let pips;
  if (top) {
    pips = `${"#".repeat(level)}${"-".repeat(Math.max(0, top - level))}`;
  } else {
    pips = `${level}`;
  }
  let nameColor = "disabled";
  if (level) {
    nameColor = "success";
  }
  let pipColor = "disabled";
  if (level === top) {
    pipColor = "success";
  } else if (level) {
    pipColor = "warning";
  }
  let gift = "not yet taken";
  let giftColor = "disabled";
  if (level) {
    gift = nodeSpoils(`${number}.${level}`);
    giftColor = "hack";
  }
  return tableRowLine([`SF${number}`.padEnd(6), nameColor], [`${pips}`.padEnd(5), pipColor], [gift, giftColor]);
}

/** The SOURCE tab: each Source-File, the level held and what that level gave; SF12 has no top. null: the levels not read yet. */
function sfLines(sourceFiles, switches) {
  if (!sourceFiles) {
    return [makeLine(["source-files not read yet", "disabled"])];
  }
  const minus = exploitRow(switches);
  const rows = sourceFileNumbers().map((number) => sourceFileRow(sourceFiles, number));
  return [minus, ...rows];
}

/** The two boneyard lines of one fallen node: its times, then its epitaph and spoils. */
function nodeLines([node, start, end, hours, , won], used) {
  const open = end === null && !won;
  const mood = epitaphMood(hours, won, open);
  let nodeColor = "disabled";
  if (won) {
    nodeColor = "success";
  } else if (open) {
    nodeColor = "warning";
  }
  let endText = "now";
  if (!open) {
    endText = stamp(end);
  }
  const span = `${stamp(start)} → ${endText}`;
  let hoursText = DASH;
  if (isNumber(hours)) {
    hoursText = fmtHours(hours);
  }
  let hoursColor = "disabled";
  if (won) {
    hoursColor = "info";
  }
  const timeLine = makeLine([`BN${node}`.padEnd(7), nodeColor], [span.padEnd(26), "disabled"], [hoursText, hoursColor]);
  let spoils = null;
  if (won) {
    spoils = nodeSpoils(node);
  }
  const sayParts = [[`  ${pickEpitaph(node, start, mood, used)}`, "disabled"]];
  if (spoils) {
    sayParts.push([` · ${spoils}`, "hack"]);
  }
  return [timeLine, makeLine(...sayParts)];
}

/** The DONE line: every node but BN12 at SF x.3 (the game "done"), stamped when its last .3 fell; before that, how many are there. */
function doneLine(fallen, rows) {
  const tops = sourceFileNumbers().filter((node) => node !== 12);
  let atThree = 0;
  for (const number of tops) {
    if (fallen && fallen.ownedSourceFiles && Number(fallen.ownedSourceFiles[number]) >= 3) {
      atThree += 1;
    }
  }
  const ends = tops.map((number) => {
    const row = rows.find((candidate) => candidate[0] === `${number}.3` && candidate[5]);
    if (row && isNumber(row[2])) {
      return row[2];
    }
    return null;
  });
  let doneAt;
  if (atThree === tops.length) {
    if (ends.every(isNumber)) {
      doneAt = Math.max(...ends);
    } else {
      doneAt = null;
    }
  }
  if (doneAt !== undefined) {
    return makeLine(["DONE".padEnd(7), "success"], [`every node at .3 (but 12)`.padEnd(26), "disabled"], [stamp(doneAt), "info"]);
  }
  return makeLine(["DONE".padEnd(7), "disabled"], [`${atThree}/${tops.length} nodes at .3 (but 12)`.padEnd(26), "disabled"], ["not yet", "disabled"]);
}

/** The boneyard: every node in order, when it fell and how long it took, an epitaph and its spoils. */
export function boneyardCard(world, view) {
  const fallenBlock = viewBlock(view, "fallen");
  let rows = [];
  if (fallenBlock && Array.isArray(fallenBlock.rows)) {
    rows = fallenBlock.rows.filter((row) => Array.isArray(row) && row[0]);
  }
  const used = new Set();
  const lines = [];
  for (const row of rows) {
    lines.push(...nodeLines(row, used));
  }
  const broken = rows.filter((row) => row[5]).length;
  // every node's hours, the open one so far
  let total = 0;
  for (const row of rows) {
    if (isNumber(row[3])) {
      total = total + row[3];
    }
  }
  const done = doneLine(fallenBlock, rows);
  let fallen;
  if (lines.length) {
    const totalLine = makeLine(["TOTAL".padEnd(7), "info"], [`${rows.length} nodes played`.padEnd(26), "disabled"], [fmtHours(total), "info"]);
    fallen = [totalLine, done, ...lines];
  } else {
    fallen = [makeLine(["no node has fallen yet", "disabled"])];
  }
  const feats = featLines(view);
  let sourceFiles = fallenBlock;
  if (fallenBlock) {
    sourceFiles = fallenBlock.ownedSourceFiles;
  }
  const pages = [
    { key: "fallen", label: "FALLEN", lines: fallen },
    { key: "times", label: "TIMES", lines: timeBars(rows) },
    { key: "feats", label: "FEATS", lines: feats.lines },
    { key: "source", label: "SOURCE", lines: sfLines(sourceFiles, viewBlock(view, "switches")) },
  ];
  let status = "off";
  if (rows.length) {
    status = "ok";
  }
  let brokenText = "no node has fallen yet";
  if (rows.length) {
    brokenText = `${broken} broken`;
  }
  const summary = `${brokenText} · ${feats.featsDone}/${feats.featsTotal} feats`;
  return makeCard(
    "fallen",
    "overview",
    "BONEYARD :: THE NODES WE BROKE",
    "BONEYARD",
    status,
    summary,
    fallen,
    pages
  );
}

/** Hours as h:mm. */
function hoursMinutes(hours) {
  const minutes = Math.round(hours * 60);
  return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, "0")}`;
}

/**
 * The TIMES tab, text only: each node's target, a won node's real time (green when it beat the target, red when not),
 * the open node's time so far. Rows: [node, start, end, hours, , won].
 */
export function timeBars(rows, target = TARGET_TIMES) {
  const out = [];
  const seen = new Set();
  for (const [node, , , hours, , won] of rows) {
    if (!node) {
      continue;
    }
    const key = String(node);
    let targetText = "";
    if (target[key]) {
      targetText = target[key];
    }
    const targetHours = hoursFromClock(targetText);
    seen.add(key);
    let took = "";
    if (isNumber(hours)) {
      let state = "so far";
      if (won) {
        state = "taken";
      }
      took = `· ${hoursMinutes(hours)} ${state}`;
    }
    let nodeColor = "warning";
    if (won) {
      nodeColor = "success";
    }
    let shownTarget = `${DASH} (no reference)`;
    if (target[key]) {
      shownTarget = target[key];
    }
    let tookColor = "primary";
    if (won && isNumber(targetHours)) {
      if (hours <= targetHours) {
        tookColor = "success";
      } else {
        tookColor = "error";
      }
    }
    out.push(tableRowLine([`BN${key}`.padEnd(7), nodeColor], [`target ${shownTarget}  `, "disabled"], [took, tookColor]));
  }
  for (const [key, targetTime] of Object.entries(target)) {
    if (!seen.has(key)) {
      out.push(tableRowLine([`BN${key}`.padEnd(7), "disabled"], [`target ${targetTime}  `, "disabled"], ["", "disabled"]));
    }
  }
  if (out.length) {
    return out;
  }
  return [makeLine(["no node played yet", "disabled"])];
}
