// lobe/eye/hacknet.js: the HACKNET card: the fleet's output, the hashes against their capacity, what they are
// spent on and the next upgrade; a FLEET page (each node or hash server) and an UPGRADES page (hash upgrade levels).
// From the merged hacknet block (lobe/eye/sysview.js, the lobe's report). Pure data, 0 GB.

import { formatMoney, formatNumber, formatDuration } from "/core/fmt.js";
import { makeLine, labelValueLine, withTip, barLine, makeCard } from "/lobe/eye/pages.js";
import { offSystemCard, systemStatus, lobeLine } from "/lobe/eye/pages-kit.js";
import { isNumber, textOrDash, keyInWords } from "/lobe/eye/rows.js";

/** A want's target (lobe/hacknet.js buildWants) in words: up:3 -> "upgrade #3", new:4 -> "new server #4", cache:2 -> "cache on #2". */
function targetText(target, unit) {
  let text = String(target);
  text = text.replace(/^up:fleet$/, `${unit} upgrades`);
  text = text.replace(/^up:(\d+)$/, "upgrade #$1");
  text = text.replace(/^new:(\d+)$/, `new ${unit} #$1`);
  text = text.replace(/^cache:(\d+)$/, "cache on #$1");
  return text;
}

/** A number with two decimals. */
function twoDecimals(value) {
  return formatNumber(value, 2);
}

/** One FLEET row: "#3  L120  64 GB  8 cores  cache 2   12.3 h/s". */
function unitLine(servers, [index, level, ram, cores, cache, production]) {
  let coreWord = "cores";
  if (cores === 1) {
    coreWord = "core";
  }
  let cacheText = "";
  let productionText;
  let kind = "node";
  let cacheTip = "";
  let productionTip;
  if (servers) {
    cacheText = `cache ${textOrDash(cache)}`.padEnd(10);
    productionText = `${textOrDash(production, twoDecimals)} h/s`;
    kind = "hash server";
    cacheTip = `, cache ${cache}`;
    productionTip = `${production} hashes`;
  } else {
    productionText = `${textOrDash(production, formatMoney)}/s`;
    productionTip = formatMoney(production);
  }
  const line = makeLine(
    [`#${index}`.padEnd(5), "primary"],
    [`L${textOrDash(level)}`.padEnd(6), "cha"],
    [`${textOrDash(ram)} GB`.padEnd(9), "hack"],
    [`${textOrDash(cores)} ${coreWord}`.padEnd(10), "combat"],
    [cacheText, "disabled"],
    [productionText, "money"],
  );
  return withTip(line, `${kind} ${index}: level ${level}, ${ram} GB, ${cores} cores${cacheTip}; produces ${productionTip} a second`);
}

/**
 * The HACKNET card off the lobe's report; the off tab with the brain's reason while the brain has the lobe off, false
 * while a wanted lobe is silent or with no brain view. Same (w, view) signature as systems.js SYS_CARDS.
 */
export function hacknetCard(world, view) {
  let systems = view;
  if (view) {
    systems = view["systems"];
  }
  let block = systems;
  if (systems) {
    block = systems["hacknet"];
  }
  if (!block || (!block.off && !block.lobe)) {
    return false;
  }
  if (block.off) {
    return offSystemCard(
      "hacknet",
      "harvest",
      "HACKNET :: THE HASH FARMS",
      "HACKNET",
      "hacknet",
      block,
      view
    );
  }
  const [summary, mainLines, pages] = hacknetBody(block);
  const lines = [...mainLines, lobeLine(block)];
  let allPages;
  if (pages.length) {
    allPages = [{ key: "main", label: "HACKNET", lines }, ...pages];
  }
  return makeCard(
    "hacknet",
    "harvest",
    "HACKNET :: THE HASH FARMS",
    "HACKNET",
    systemStatus(block),
    summary,
    lines,
    allPages
  );
}

/** The card's summary, main lines and extra pages. */
function hacknetBody(block) {
  let fleet = [];
  if (Array.isArray(block.fleet)) {
    fleet = block.fleet;
  }
  let unit = "node";
  if (block.servers) {
    unit = "server";
  }
  function countText(count) {
    let plural = "s";
    if (count === 1) {
      plural = "";
    }
    return `${count} ${unit}${plural}`;
  }
  let output;
  if (block.servers) {
    output = `${textOrDash(block.hashesPerSecond, twoDecimals)} h/s`;
  } else {
    output = `${textOrDash(block.valuePerS, formatMoney)}/s`;
  }
  let soldText = "";
  let fleetTip = "money a second the nodes print";
  if (block.servers) {
    soldText = ` · worth ${textOrDash(block.valuePerS, formatMoney)}/s sold`;
    fleetTip = "hashes a second, and their worth at the sell floor ($1m per 4 hashes)";
  }
  const lines = [withTip(labelValueLine("fleet", `${countText(fleet.length)} · ${output}${soldText}`, "money"), fleetTip)];
  if (block.servers) {
    let fraction = null;
    if (isNumber(block.hashes) && block.capacity > 0) {
      fraction = block.hashes / block.capacity;
    }
    let hashColor = "hack";
    if (fraction !== null && fraction > 0.9) {
      hashColor = "warning";
    }
    lines.push(barLine(
      "hashes",
      fraction,
      hashColor,
      `${textOrDash(block.hashes, formatNumber)} / ${textOrDash(block.capacity, formatNumber)}`,
      "hashes on hand over the fleet's capacity; the lobe sells down before the cap"
    ));
    let spending = "selling for money";
    let spendingColor = "disabled";
    if (block.top) {
      spending = keyInWords(block.top).replace(/[:_]/g, " ");
      spendingColor = "cha";
    }
    lines.push(withTip(labelValueLine("spending", spending, spendingColor), "the brain's request the hashes go to (bought this pass or saved for); none waiting: they sell"));
    if (block.blocked) {
      lines.push(withTip(labelValueLine("blocked", `${block.blocked}: one lot is over capacity, a cache comes first`, "warning"), "a wanted lot costs more hashes than the fleet can hold"));
    }
  }
  let firstWant = false;
  if (Array.isArray(block.wants)) {
    firstWant = block.wants[0];
  }
  if (firstWant) {
    const [, target, cost, gain] = firstWant;
    let payback = "";
    if (isNumber(cost) && gain > 0) {
      payback = ` · pays back in ${formatDuration((cost / gain) * 1000)}`;
    }
    let gainText = "";
    if (gain > 0) {
      gainText = ` · +${formatMoney(gain)}/s${payback}`;
    }
    let plural = "s";
    if (block.wants.length === 1) {
      plural = "";
    }
    const buyLine = labelValueLine("next buy", `${targetText(textOrDash(target), unit)} for ${textOrDash(cost, formatMoney)}${gainText}`, "primary");
    lines.push(withTip(buyLine, `${block.wants.length} upgrade${plural} the lobe would buy, best payback first; the brain prices them and grants the budget`));
  }
  let lastBuy = "";
  if (block.last) {
    const named = block.last.replace(/(up|new|cache):(\d+|fleet)/, (match) => targetText(match, unit));
    const priced = named.replace(/for (\d+)$/, (match, amount) => `for ${formatMoney(Number(amount))}`);
    lastBuy = ` · ${priced}`;
  }
  lines.push(withTip(labelValueLine("budget", `${textOrDash(block.budget, formatMoney)}${lastBuy}`, "money"), "the dollars the brain granted for upgrades, and the last buy"));
  let levels = [];
  if (Array.isArray(block.levels)) {
    levels = block.levels;
  }
  const pages = [];
  if (fleet.length) {
    pages.push({ key: "fleet", label: "FLEET", lines: fleet.map((fleetUnit) => unitLine(block.servers, fleetUnit)) });
  }
  if (levels.length) {
    const levelLines = levels.map(([upgrade, level]) => makeLine([String(upgrade).padEnd(34), "disabled"], [`L${level}`.padEnd(7), "cha"]));
    pages.push({ key: "upgrades", label: "UPGRADES", lines: levelLines });
  }
  return [`${countText(fleet.length)} · ${output}`, lines, pages];
}
