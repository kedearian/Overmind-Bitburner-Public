// lobe/eye/pages-evolution.js: the EVOLUTION group's AUGMENTATIONS card (next, bought, install) and
// the BRAIN card's GATE tab (the road to the world daemon). lobe/eye/pages.js owns it and re-exports its names.
// One sidebar group per file; the shared card shape is in pages-kit.js. Pure, 0 GB.
// Gotchas: missing = unknown ("—"), never 0. Never read a local or a .key named like an ns function.

import { formatMoney } from "/core/fmt.js";
import { shortDuration, killInstallNote, whyText, DASH, isNumber, makeLine, withTip, labelValueLine, tableRowLine, barLine } from "/lobe/eye/rows.js";
import { viewBlock, progressBlock, formatFigure, makeCard, installVerdictText } from "/lobe/eye/pages-kit.js";

/** A block of the view, or an empty object when it is missing. */
function blockOf(view, key) {
  const block = viewBlock(view, key);
  if (block) {
    return block;
  }
  return {};
}

/** The value, or a dash when it is empty (0, "", null and the like). */
function orDash(value) {
  if (value) {
    return value;
  }
  return DASH;
}

/** The value, or the fallback when it is null or undefined. */
function ifMissing(value, fallback) {
  if (value === null || value === undefined) {
    return fallback;
  }
  return value;
}

// ---- EVOLUTION -------------------------------------------------------------------------

/** Each NeuroFlux row's name with its level ("NeuroFlux Governor x12"), read from the newest row back: the newest bought
 * row holds the level owned now, each older bought row one less, a refused row the level its buy would have reached. */
function neurofluxNames(newestFirst, nameOf, isBought, owned) {
  const names = new Map();
  let level = owned;
  for (const row of newestFirst) {
    if (!isNumber(owned) || nameOf(row) !== "NeuroFlux Governor") {
      continue;
    }
    if (isBought(row)) {
      names.set(row, `NeuroFlux Governor x${level}`);
      level = level - 1;
    } else {
      names.set(row, `NeuroFlux Governor x${level + 1}`);
    }
  }
  return names;
}

/** One buy attempt from the screen: verb, name, then ok or the refusal. */
function attemptRow(buyTry, nameShown) {
  let verb = buyTry.verb;
  if (!verb) {
    verb = "aug";
  }
  let name = nameShown;
  if (!name) {
    name = buyTry.name;
  }
  if (!name) {
    name = buyTry.faction;
  }
  if (!name) {
    name = "?";
  }
  let resultText;
  let resultColor;
  if (buyTry.ok) {
    resultText = "  ok";
    resultColor = "success";
  } else {
    let reason = buyTry.why;
    if (!reason) {
      reason = "?";
    }
    resultText = `  no: ${reason}`;
    resultColor = "error";
  }
  const row = tableRowLine([`  ${verb} `, "disabled"], [name, "primary"], [resultText, resultColor]);
  return withTip(row, JSON.stringify(buyTry));
}

/** One bought aug: how long ago, its name, the faction and the price. */
function boughtRow(now, entry, nameShown) {
  const [aug, faction, price, boughtAt] = entry;
  let ago = DASH;
  if (isNumber(boughtAt)) {
    ago = shortDuration((now - boughtAt) / 1000);
  }
  let priceText = DASH;
  if (isNumber(price)) {
    priceText = formatMoney(price);
  }
  let seller = faction;
  if (!seller) {
    seller = "?";
  }
  const row = tableRowLine(
    [`${ago} ago`.padEnd(12), "disabled"],
    [ifMissing(nameShown, aug), "primary"],
    [` ${orDash(faction)}`, "primarylight"],
    [`  ${priceText}`, "money"],
  );
  return withTip(row, `${aug} bought from ${seller}`);
}

export function augmentationsCard(world, view, now) {
  const progress = progressBlock(view);
  const augsView = blockOf(view, "augs");
  const queued = ifMissing(progress.queued, DASH);
  const installed = ifMissing(progress.installed, DASH);
  const lines = [labelValueLine("queued", `${queued} waiting · ${installed} installed`, "primary")];
  // the running graft (brain/view.js graftNow); a done one is installed, its row under BOUGHT
  const graft = augsView.graft;
  if (graft) {
    let left = DASH;
    if (isNumber(graft.leftS)) {
      left = shortDuration(graft.leftS);
    }
    lines.push(labelValueLine("grafting", `${graft.aug} · ${left} left`, "hack"));
  } else if (augsView.graftWhy) {
    // brain/covenant.js graftPick's reason
    lines.push(labelValueLine("grafting", `none: ${augsView.graftWhy}`, "disabled"));
  }
  // the screen's last buy attempts, refusals too
  const tries = blockOf(view, "boxes").augs;
  let recentTries = [];
  if (Array.isArray(tries)) {
    recentTries = tries.slice(-5);
  }
  const tryNames = neurofluxNames(
    [...recentTries].reverse(),
    (buyTry) => buyTry.name,
    (buyTry) => buyTry.ok,
    augsView.neurofluxLevel,
  );
  for (const buyTry of recentTries) {
    lines.push(attemptRow(buyTry, tryNames.get(buyTry)));
  }
  // Bought: [aug, faction, price, at], newest first; the total on top
  let hist = [];
  if (Array.isArray(augsView.boughtHistory)) {
    hist = augsView.boughtHistory;
  }
  let spent = 0;
  hist.forEach((row) => {
    if (isNumber(row[2])) {
      spent = spent + row[2];
    }
  });
  const boughtNames = neurofluxNames(hist, (entry) => entry[0], () => true, augsView.neurofluxLevel);
  const history = hist.map((entry) => boughtRow(now, entry, boughtNames.get(entry)));
  if (hist.length) {
    history.unshift(labelValueLine("bought", `${hist.length} this node · ${formatMoney(spent)} spent`, "money"));
  }
  const install = installLines(view, now);
  let boughtLines = history;
  if (!history.length) {
    boughtLines = [makeLine(["no aug bought this node yet", "disabled"])];
  }
  const pages = [
    { key: "next", label: "NEXT", lines },
    { key: "bought", label: "BOUGHT", lines: boughtLines },
    { key: "install", label: "INSTALL", lines: install.lines },
  ];
  const summary = `${ifMissing(progress.queued, 0)} queued · install ${install.sum}`;
  return makeCard(
    "augs",
    "evolution",
    "AUGMENTATIONS :: NEW FLESH",
    "AUGS",
    install.status,
    summary,
    lines,
    pages,
  );
}

/** The install batch in words: aug count, NeuroFlux levels and the price, or "empty". */
function batchText(install) {
  let batch = {};
  if (install.batch) {
    batch = install.batch;
  }
  let count = 0;
  if (Array.isArray(batch.augs)) {
    count = batch.augs.length;
  }
  if (count === 0 && !(batch.neurofluxLevels > 0)) {
    return "empty";
  }
  let plural = "s";
  if (count === 1) {
    plural = "";
  }
  let text = `${count} aug${plural}`;
  if (batch.neurofluxLevels > 0) {
    text = text + ` + ${batch.neurofluxLevels} NeuroFlux`;
  }
  if (isNumber(batch.cost) && batch.cost > 0) {
    text = text + ` · ${formatMoney(batch.cost)} to buy`;
  }
  return text;
}

function installLines(view, now) {
  const install = blockOf(view, "install");
  let sequence = {};
  if (install.sequence) {
    sequence = install.sequence;
  }
  let running = false;
  if (sequence.kind && sequence.stage && sequence.stage !== "run") {
    running = true;
  }
  let verdictColor = "primary";
  if (install.act === "now") {
    verdictColor = "success";
  }
  const lines = [];
  lines.push(labelValueLine("verdict", orDash(install.act), verdictColor));
  lines.push(withTip(labelValueLine("why", installVerdictText(install), "disabled"), orDash(whyText(install.why))));
  lines.push(labelValueLine("trigger", orDash(install.trigger), "disabled"));
  lines.push(labelValueLine("batch", batchText(install), "primarylight"));
  if (install.batch && Array.isArray(install.batch.augs)) {
    lines.push(...install.batch.augs.map((augName) => makeLine([`    ${augName}`, "primary"])));
  }
  let sequenceText = "idle";
  let sequenceColor = "disabled";
  if (running) {
    let seconds = null;
    if (isNumber(sequence.since) && sequence.since > 0) {
      seconds = (now - sequence.since) / 1000;
    }
    sequenceText = `${sequence.kind} at ${sequence.stage} for ${shortDuration(seconds)}`;
    sequenceColor = "error";
  }
  lines.push(labelValueLine("sequence", sequenceText, sequenceColor));
  if (running) {
    lines.push(makeLine([killInstallNote(sequence), "warning"]));
  }
  let status = "off";
  if (running) {
    status = "warn";
  } else if (install.act === "now") {
    status = "warn";
  } else if (install.act) {
    status = "ok";
  }
  let sum;
  if (running) {
    sum = `${sequence.kind} ${sequence.stage}`;
  } else {
    sum = `${orDash(install.act)}`;
  }
  return { lines, status, sum };
}

// ---- THE GATE (a BRAIN tab) -------------------------------------------------------------

/** One step of the road: its mark, a bar of how far, and the figures. */
function stepLine(step, isNext) {
  let color = "disabled";
  if (step.done) {
    color = "success";
  } else if (isNext) {
    color = "warning";
  }
  let figures = "";
  if (isNumber(step.need)) {
    let haveText;
    if (step.name === "money") {
      haveText = formatMoney(step.have);
    } else {
      haveText = formatFigure(step.have);
    }
    let needText;
    if (step.name === "money") {
      needText = formatMoney(step.need);
    } else {
      needText = formatFigure(step.need);
    }
    figures = `${haveText} / ${needText}  `;
  }
  // a yes/no step: empty or full
  let fraction;
  if (step.done) {
    fraction = 1;
  } else if (!isNumber(step.need)) {
    fraction = 0;
  } else if (isNumber(step.have)) {
    fraction = step.have / step.need;
  } else {
    fraction = null;
  }
  let mark = "·";
  if (step.done) {
    mark = "✓";
  } else if (isNext) {
    mark = "▶";
  }
  let stepText = "";
  if (step.text) {
    stepText = step.text;
  }
  return barLine(
    `${mark} ${step.name}`,
    fraction,
    color,
    `${figures}${stepText}`,
  );
}

/** The road to the world daemon: {lines, open, shut}; the BRAIN card's GATE tab. */
export function gateLines(world, view) {
  const install = blockOf(view, "install");
  let gate = null;
  if (install.gate) {
    gate = install.gate;
  }
  const route = blockOf(view, "route");
  const switches = blockOf(view, "switches");
  let open = false;
  if (gate && gate.open) {
    open = true;
  }
  let path = [];
  if (Array.isArray(install.path)) {
    path = install.path;
  }
  const todo = path.find((step) => !step.done);
  // destroy's act "none" says nothing: name the step the road waits on instead
  let shut;
  if (todo && (!gate || !gate.why || gate.why === "none")) {
    shut = `waiting on ${todo.name}`;
  } else {
    let gateWhy = null;
    if (gate) {
      gateWhy = gate.why;
    }
    shut = whyText(gateWhy);
    if (!shut) {
      shut = "?";
    }
  }
  let gateText = DASH;
  if (gate) {
    if (open) {
      gateText = "OPEN: the daemon is exposed";
    } else {
      gateText = `shut: ${shut}`;
    }
  }
  let gateColor = "warning";
  if (open) {
    gateColor = "error";
  }
  let modeText = "gated: press WIN THE NODE";
  if (world && world.mode === "full-auto") {
    modeText = "full-auto: the brain breaches itself";
  }
  let nextText = DASH;
  let nextColor = "disabled";
  if (route.next) {
    nextText = `BN${route.next.step} after this win`;
    nextColor = "hack";
  }
  let forceText = "auto: the brain picks";
  let forceColor = "disabled";
  if (switches.routeForce) {
    forceText = `${switches.routeForce} (ROUTE button)`;
    forceColor = "warning";
  }
  const lines = [
    labelValueLine("gate", gateText, gateColor),
    labelValueLine("mode", modeText, "disabled"),
    labelValueLine("route", `${orDash(route.route)} → win by ${orDash(route.door)}`, "hack"),
    labelValueLine("next node", nextText, nextColor),
    labelValueLine("force", forceText, forceColor),
  ];
  // the road to the daemon, one bar a step; the first open step glows
  let isNext = true;
  for (const step of path) {
    lines.push(stepLine(step, isNext));
    if (!step.done) {
      isNext = false;
    }
  }
  return { lines, open, shut };
}
