// lobe/eye/pages.js: WORLD view -> the Eye's sidebar groups and their cards. Pure, 0 GB.
// Groups OVERVIEW / HARVEST / DOMINION / EVOLUTION / SWARM, one status dot a card, glyph bars in theme colours,
// all fed only from WORLD `view`. A line is {spans: [[text, colorKey], ...], tip}: the dock paints each span in its
// colour, and the tests and the plain-text page join the text. Nothing is cut: the dock wraps a long line.
// Gotchas: missing = unknown ("—"), never 0. Never read a local or a .key named like an ns function (hack, share,
// run, go...), as the game bills it. Colour keys are theme keys.

import { formatMoney, formatNumber, formatPercent } from "/core/fmt.js";
import {
  shortDuration,
  killInstallNote,
  whyText,
  compactGb,
  ramSplit,
  lobeRow,
  formatLocalTime,
  localizeLeadingTime,
  DASH,
  isNumber,
  makeLine,
  withTip,
  labelValueLine,
  tableRowLine,
  barLine,
  padLabel,
} from "/lobe/eye/rows.js";
import { placeName, placeTooltip, lobeQuip } from "/lobe/eye/theme.js";
import { GROUPS, DOT_COLORS, viewBlock, progressBlock, installVerdictText, makeCard } from "/lobe/eye/pages-kit.js";
import { boneyardCard, timeBars } from "/lobe/eye/pages-overview.js";
import { hackingCard, moneyCard, reputationCard, karmaLine } from "/lobe/eye/pages-harvest.js";
import { augmentationsCard, gateLines } from "/lobe/eye/pages-evolution.js";
import { valueOrIfFalsy as orElse } from "/core/helpers.js";
// the line makers live in rows.js; cards import them from here
export {
  makeLine,
  withTip,
  labelValueLine,
  tableRowLine,
  barLine,
};
// the card shape and the OVERVIEW, HARVEST/DOMINION and EVOLUTION cards live in pages-kit.js, pages-overview.js,
// pages-harvest.js and pages-evolution.js; every reader keeps its import (not `export ... from`: the game leaves
// that path unresolved)
export {
  GROUPS,
  DOT_COLORS,
  installVerdictText,
  makeCard,
  timeBars,
  karmaLine,
  gateLines,
};

// ---- SWARM -----------------------------------------------------------------------------

/** Every lobe process, one row each: {lines, bad, stale}; the LOG card's sick rows. */
export function lobeLines(view, now, staleMs) {
  const lobes = Object.entries(orElse(viewBlock(view, "lobes"), {}));
  const rows = lobes.map(([name, lobe]) => {
    const row = lobeRow(
      name,
      lobe,
      now,
      staleMs
    );
    return { name, row };
  });
  const lines = rows.map(({ name, row }) => {
    const parts = row.parts.map((text) => [text, row.color]);
    let title = row.title;
    const quip = lobeQuip(name);
    if (quip) {
      title = `${row.title} · ${quip}`;
    }
    return withTip(tableRowLine(...parts), title);
  });
  const bad = rows.filter(({ row }) => row.color === "error").length;
  const stale = rows.filter(({ row }) => row.color === "warning").length;
  return { lines, bad, stale };
}

/** "the core + 3 ganglia + 9 thralls": the map in one line. */
function hostCount(hosts) {
  let ganglia = 0;
  let thralls = 0;
  let core = false;
  for (const host of hosts) {
    if (host && host.host === "home") {
      core = true;
    } else if (host && host.cloud) {
      ganglia += 1;
    } else {
      thralls += 1;
    }
  }
  const parts = [];
  if (core) {
    parts.push("the core");
  }
  if (ganglia) {
    let ending = "on";
    if (ganglia > 1) {
      ending = "a";
    }
    parts.push(`${ganglia} gangli${ending}`);
  }
  if (thralls) {
    let plural = "";
    if (thralls > 1) {
      plural = "s";
    }
    parts.push(`${thralls} thrall${plural}`);
  }
  const text = parts.join(" + ");
  if (text) {
    return text;
  }
  return "no hosts";
}

/** The GB of one segment of a RAM split, 0 when it is missing. */
function segmentGb(split, key) {
  const segment = split.segments.find((candidate) => candidate.key === key);
  if (segment && segment.ramGigabytes) {
    return segment.ramGigabytes;
  }
  return 0;
}

/** One RAM part row: a square, the name, the GB and its share of the total. */
function partRow(part, shareText) {
  const row = tableRowLine(
    ["■ ", part.color],
    [padLabel(part.key), part.color],
    [compactGb(part.ramGigabytes).padStart(7), "disabled"],
    [shareText.padStart(8), "disabled"],
  );
  return withTip(row, part.meaning);
}

/** The tooltip that lists every part: "key GB: meaning; ...". */
function partsTip(parts) {
  return parts.map((part) => `${part.key} ${compactGb(part.ramGigabytes)}: ${part.meaning}`).join("; ");
}

/** The RAM parts the lobes hold: with a lend block, the workers split by what the brain lent them. */
function workerParts(lend, workers) {
  if (!lend) {
    return [
      {
        key: "workers",
        ramGigabytes: workers,
        color: "money",
        meaning: "HGW workers, spare workers, drones (no HGW report yet)",
      },
    ];
  }
  const hgw = Math.min(workers, lend.hgw);
  const expGb = lend.exp;
  const shareGb = lend["share"];
  let chargeGb = 0;
  if (lend.charge) {
    chargeGb = lend.charge;
  }
  return [
    {
      key: "hacking",
      ramGigabytes: Math.max(0, hgw - expGb - shareGb - chargeGb),
      color: "money",
      meaning: "HGW batches and prep on prey",
    },
    {
      key: "stanek",
      ramGigabytes: chargeGb,
      color: "cha",
      meaning: "Stanek's Gift charge (the charge lend)",
    },
    {
      key: "exp farm",
      ramGigabytes: expGb,
      color: "hack",
      meaning: "hacking exp waves (the exp lend)",
    },
    {
      key: "share",
      ramGigabytes: shareGb,
      color: "rep",
      meaning: "share threads: faction rep",
    },
    {
      key: "other",
      ramGigabytes: Math.max(0, workers - hgw),
      color: "warning",
      meaning: "drones, dark net agents, lobe children",
    },
  ];
}

/** All the swarm's RAM by what holds it: brain, lobes, hacking, exp farm, share, other workers, free. */
function memCard(world, view) {
  const ram = viewBlock(view, "ram");
  const title = "MEMORY :: WHERE THE MIND GOES";
  if (!ram || !Array.isArray(ram.hosts)) {
    return makeCard(
      "memory",
      "swarm",
      title,
      "MEMORY",
      "off",
      "RAM unknown",
      [makeLine(["RAM unknown", "disabled"])]
    );
  }
  // the hash servers on a bar of their own: their free RAM is hashing, not idle (a script there cuts the hash rate)
  const main = ram.hosts.filter((host) => host && !host.isHashServer);
  const farms = ram.hosts.filter((host) => host && host.isHashServer);
  const split = ramSplit(main);
  const workers = segmentGb(split, "workers");
  const lend = orElse(orElse(viewBlock(view, "money"), {}).lend, null);
  const allParts = [
    {
      key: "brain",
      ramGigabytes: segmentGb(split, "brain"),
      color: "info",
      meaning: "the brain on home",
    },
    {
      key: "lobes",
      ramGigabytes: segmentGb(split, "lobes"),
      color: "primary",
      meaning: "resident lobes (hgw, screen, eye, stock, go, dnet...)",
    },
    ...workerParts(lend, workers),
    {
      key: "free",
      ramGigabytes: segmentGb(split, "free"),
      color: "disabled",
      meaning: "nothing holds it this tick",
    },
  ];
  const parts = allParts.filter((part) => part.ramGigabytes > 0 || part.key === "free");
  const total = split.total;
  function partOf(gb) {
    if (total > 0) {
      return formatPercent(gb / total, 1);
    }
    return DASH;
  }
  const lines = [{ spans: [[`RAM ${compactGb(total)} over ${split.hosts} hosts`, "primary"]], tip: partsTip(parts), ram: parts }];
  for (const part of parts) {
    lines.push(partRow(part, partOf(part.ramGigabytes)));
  }
  if (farms.length) {
    const farmSplit = ramSplit(farms);
    const farmFree = segmentGb(farmSplit, "free");
    const farmParts = [
      {
        key: "scripts",
        ramGigabytes: Math.max(0, farmSplit.total - farmFree),
        color: "warning",
        meaning: "scripts on hash servers (each GB cuts the hash rate)",
      },
      {
        key: "hashing",
        ramGigabytes: farmFree,
        color: "cha",
        meaning: "hash server RAM left to the hashes",
      },
    ];
    lines.push({ spans: [[`HASH ${compactGb(farmSplit.total)} over ${farms.length} servers`, "primary"]], tip: partsTip(farmParts), ram: farmParts });
    for (const part of farmParts) {
      let shareText = DASH;
      if (farmSplit.total > 0) {
        shareText = formatPercent(part.ramGigabytes / farmSplit.total, 1);
      }
      lines.push(partRow(part, shareText));
    }
  }
  const busy = parts.filter((part) => part.key !== "free").sort((first, second) => second.ramGigabytes - first.ramGigabytes)[0];
  const own = main.filter((host) => ownHost(host));
  const pages = [
    { key: "split", label: "SPLIT", lines },
    { key: "cloud", label: "CLOUD", lines: ramLines(own, "no ganglia yet") },
    { key: "thralls", label: "THRALLS", lines: ramLines(main.filter((host) => !ownHost(host)), "no box broken yet") },
  ];
  if (farms.length) {
    pages.push({ key: "hash", label: "HASH", lines: ramLines(farms, "no hash servers") });
  }
  let farmText = "";
  if (farms.length) {
    farmText = ` + ${farms.length} hash farms`;
  }
  const freeText = `${partOf(segmentGb(split, "free"))} free`;
  let busyText = "";
  if (busy) {
    busyText = ` · most to ${busy.key}`;
  }
  const summary = `${compactGb(total)} · ${hostCount(main)}${farmText} · ${freeText}${busyText}`;
  return makeCard(
    "memory",
    "swarm",
    title,
    "MEMORY",
    "ok",
    summary,
    lines,
    pages
  );
}

/** RAM over a set of hosts: total, the split, one bar a host. */
function ramLines(hosts, none) {
  if (!hosts.length) {
    return [makeLine([none, "disabled"])];
  }
  const split = ramSplit(hosts);
  const lines = [{ spans: [[`RAM ${compactGb(split.total)}`, "primary"]], tip: partsTip(split.segments), ram: split.segments }];
  const legend = [];
  for (const segment of split.segments) {
    legend.push(["■ ", segment.color]);
    legend.push([`${segment.key} ${compactGb(segment.ramGigabytes)}  `, "disabled"]);
  }
  lines.push(makeLine(...legend));
  for (const host of hosts) {
    let max = Number(host.maxGb);
    if (!max) {
      max = 0;
    }
    // unknown free RAM: no bar, never a full host
    let used = null;
    if (isNumber(host.freeGb)) {
      used = max - host.freeGb;
    }
    let fraction = null;
    if (used !== null && max > 0) {
      fraction = used / max;
    }
    let color = "primary";
    if (fraction !== null && fraction > 0.95) {
      color = "warning";
    }
    const hostTip = `${placeTooltip(host.host, host.cloud)}: brain ${compactGb(host.brainGb)}, lobes ${compactGb(host.lobesGb)}, workers ${compactGb(host.workersGb)}, free ${compactGb(host.freeGb)}`;
    lines.push(barLine(
      placeName(host.host),
      fraction,
      color,
      `${compactGb(used)}/${compactGb(max)}`,
      hostTip
    ));
  }
  return lines;
}

/** Our own hosts: home and the cloud servers we bought. */
function ownHost(host) {
  if (host.host === "home") {
    return true;
  }
  if (host.cloud) {
    return true;
  }
  return false;
}

/** One infiltration run's row: when, the result, the company, the reward and how long it took. */
function infilRow(infilRun) {
  const when = `${formatLocalTime(Number(infilRun.at), false)}  `;
  let result = "?";
  if (infilRun.class) {
    result = infilRun.class;
  }
  let resultColor = "warning";
  if (infilRun.class === "win") {
    resultColor = "success";
  }
  let reward = "";
  if (infilRun.reward) {
    reward = infilRun.reward;
  }
  let repText = "";
  if (infilRun.rep) {
    let factionText = "";
    if (infilRun.faction) {
      factionText = ` to ${infilRun.faction}`;
    }
    repText = `${formatNumber(infilRun.rep)} rep${factionText}`;
  }
  let moneyText = "";
  if (infilRun.money) {
    moneyText = ` ${formatMoney(infilRun.money)}`;
  }
  let rewardColor = "money";
  if (infilRun.reward === "trade") {
    rewardColor = "rep";
  }
  let ms = 0;
  if (infilRun.ms) {
    ms = infilRun.ms;
  }
  const row = tableRowLine(
    [when, "disabled"],
    [`${String(result).padEnd(6)}`, resultColor],
    [`${orElse(infilRun.company, "?")} `, "primary"],
    [`${reward} ${repText}${moneyText}`, rewardColor],
    [`  ${shortDuration(ms / 1000)}`, "disabled"],
  );
  return withTip(row, JSON.stringify(infilRun));
}

function infilCard(world, view) {
  const switches = orElse(viewBlock(view, "switches"), {});
  const on = switches.infilAuto !== false;
  const runs = orElse(viewBlock(view, "boxes"), {}).infil;
  let list = [];
  if (Array.isArray(runs)) {
    list = runs;
  }
  let onText = "○ OFF";
  if (on) {
    onText = "● ON";
  }
  const lines = [makeLine(["auto infiltration ", "disabled"], [onText, "infil"])];
  for (const infilRun of list) {
    lines.push(infilRow(infilRun));
  }
  let status = "off";
  let word = "off";
  if (on) {
    status = "ok";
    word = "on";
  }
  return makeCard(
    "infil",
    "swarm",
    "INFIL :: SHADOWS IN THE CORPS",
    "INFIL",
    status,
    `${word} · ${list.length} runs`,
    lines
  );
}

/** A lobe row the player must act on: dead (error) or stale (warning). */
function isSick(line) {
  if (!line.spans) {
    return false;
  }
  return line.spans[0][1] === "error" || line.spans[0][1] === "warning";
}

/** The log: what the player must act on and nothing else: dead or stale lobes first, then the error lines (the
 *  decisions are the BRAIN page's). */
function logCard(world, view, now, staleMs) {
  let errors = [];
  if (Array.isArray(view.errors)) {
    errors = view.errors;
  }
  const lobes = lobeLines(view, now, orElse(staleMs, 15000));
  const sick = lobes.lines.filter((line) => isSick(line));
  const lines = [...sick, ...errors.map((error) => makeLine([localizeLeadingTime(error), "error"]))];
  const count = sick.length + errors.length;
  let status = "ok";
  if (lobes.bad || errors.length) {
    status = "error";
  } else if (lobes.stale) {
    status = "warn";
  }
  let summary = "no errors";
  if (count) {
    summary = `${count} to act on`;
  }
  let shown = lines;
  if (!lines.length) {
    shown = [makeLine(["no glitches", "success"])];
  }
  return makeCard(
    "log",
    "swarm",
    "LOG :: ERRORS",
    "LOG",
    status,
    summary,
    shown
  );
}

/** Card builders in sidebar order. Each takes (world, view, now, staleMs). */
export const PAGE_CARD_BUILDERS = [boneyardCard, hackingCard, moneyCard, reputationCard, augmentationsCard, memCard, infilCard, logCard];

/** The NEXT STEP callout: {main, sub, color}, the most urgent thing first, two lines. With no rep target the install status
 * stays: the reason is on the REP PLAN card. */
export function nextStep(world, view) {
  const install = orElse(viewBlock(view, "install"), {});
  const sequence = orElse(install.sequence, {});
  const progress = progressBlock(view);
  if (install.gate && install.gate.open) {
    let main = "the daemon is open: press WIN THE NODE";
    if (world && world.mode === "full-auto") {
      main = "the daemon is open: the swarm breaches now";
    }
    return { main, sub: "the gate · BREACH", color: "error" };
  }
  if (sequence.kind && sequence.stage && sequence.stage !== "run") {
    return { main: `${sequence.kind} sequence at ${sequence.stage}`, sub: `the brain · ${killInstallNote(sequence)}`, color: "warning" };
  }
  if (install.act === "now") {
    return { main: `install now: ${whyText(install.why)}`, sub: `the brain · ${orElse(install.trigger, "the install rule")}`, color: "success" };
  }
  // a money hold (brain/view.js install.hold) is what the run waits on before the rep plan: the held buy and its cash
  const buy = orElse(viewBlock(view, "plan"), {}).nextBuy;
  const bank = orElse(viewBlock(view, "money"), {}).bank;
  if (install.hold) {
    let main = `held: ${install.hold}`;
    if (buy && buy.what === install.holdFor && isNumber(bank)) {
      main = `hold cash for the ${buy.what}: ${formatMoney(bank)} of ${formatMoney(buy.cost)}`;
    }
    return { main, sub: "the brain · gain installs wait", color: "money" };
  }
  if (progress.rep && progress.rep.faction && isNumber(progress.rep.owed)) {
    return { main: `earn ${formatNumber(progress.rep.owed)} more reputation with ${progress.rep.faction}`, sub: `the rep plan · for ${orElse(progress.rep.why, "work")}`, color: "rep" };
  }
  let main = "waiting for the overmind's plan";
  if (install.act) {
    main = `keep playing: ${installVerdictText(install)}`;
  }
  return { main, sub: "the brain · install", color: "disabled" };
}
