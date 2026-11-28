// lobe/eye/dnet.js: the DARK NET card's measured lines. 0 GB, pure, lobe/eye/systems.js imports it.
// The lines: the net's size, the dig's pace and ETA and the digs this node's installs lost, cache and cash rates over
// the last window, the RAM still blocked under our scouts, the holds by reason, and the farm. Every number is the
// lobe's own count (lobe/dnet.js stateOf) or a window rate; nothing here is estimated.

import { formatMoney, formatNumber } from "/core/fmt.js";
import { isNumber, textOrDash, keyInWords } from "/lobe/eye/rows.js";
import { labelValueLine, withTip } from "/lobe/eye/pages.js";


/** The lines after the goal row, for the merged dnet block (lobe/eye/sysview.js). */
export function dnetMeasuredLines(block) {
  const out = [];
  out.push(labelValueLine("net", `${textOrDash(block.opened)} cracked · ${textOrDash(block.held)} held · depth ${textOrDash(block.deepest)} · ${textOrDash(block.agents)} agents`, "primary"));
  const dig = block.dig;
  const digs = block.digs;
  if (dig && (isNumber(dig.need) || isNumber(dig.rowsPerMin) || (digs && digs.digCount > 1))) {
    const parts = [];
    if (isNumber(dig.need)) {
      parts.push(`row ${textOrDash(dig.row)}/${dig.need}`);
    }
    if (dig.labyrinthHost) {
      parts.push(`${dig.labyrinthHost} off row ${textOrDash(dig.labRow)}`);
    }
    if (isNumber(dig.rowsPerMin)) {
      parts.push(`${formatNumber(dig.rowsPerMin)}/min`);
    } else {
      parts.push("pace unmeasured");
    }
    if (isNumber(dig.etaMin)) {
      let etaText;
      if (dig.etaMin >= 90) {
        etaText = `${formatNumber(dig.etaMin / 60)} h`;
      } else {
        etaText = `${dig.etaMin} min`;
      }
      parts.push(`eta ${etaText}`);
    }
    if (digs && digs.digCount > 1) {
      parts.push(`${digs.digCount - 1} lost (${textOrDash(digs.rowsLost)} rows)`);
    }
    let digColor = "warning";
    if (isNumber(dig.etaMin)) {
      digColor = "cha";
    }
    out.push(withTip(labelValueLine("dig", parts.join(" · "), digColor),
      "rows/min: first cracks per row over the last 10 min; eta: rows left at that pace; lost: digs an install wiped this node (the game rebuilds the net on every install) and the rows they had opened"));
  }
  const caches = block.caches;
  const rates = block.rates;
  if (caches) {
    let rateText = "";
    if (rates && isNumber(rates.cachesPerH)) {
      rateText = ` · ${rates.cachesPerH}/h · ${textOrDash(rates.moneyPerH, formatMoney)}/h`;
    }
    let prizeText = "";
    if (caches.prizes && caches.prizes.length) {
      prizeText = ` · ${caches.prizes.join(", ")}`;
    }
    const cacheText = `${textOrDash(caches.opened)} opened · ${textOrDash(caches.money, formatMoney)} · ${textOrDash(caches.gifts)} gifts${rateText}${prizeText}`;
    out.push(withTip(labelValueLine("caches", cacheText, "money"),
      "this install's caches, then the last 10 min as a rate (none under 60 s of samples)"));
  }
  if (block.blocked && isNumber(block.blocked.ramGigabytes) && block.blocked.ramGigabytes > 0) {
    let freedText = "";
    if (rates && isNumber(rates.freedGbPerMin)) {
      freedText = ` · ${formatNumber(rates.freedGbPerMin)} GB/min freed`;
    }
    const blockedText = `${formatNumber(block.blocked.ramGigabytes)} GB blocked on ${textOrDash(block.blocked.hosts)} hosts${freedText}`;
    let biggestText = "";
    if (block.blocked.top && block.blocked.top.length) {
      biggestText = `; biggest: ${block.blocked.top.join(", ")}`;
    }
    out.push(withTip(labelValueLine("ram", blockedText, "warning"),
      `host-owned RAM still to free on every host the scouts see: memoryReallocation frees 0.04 x 0.92^(difficulty+1) x threads x (1 + charisma/100) GB a call, so threads and charisma set the pace; freed: the last 10 min${biggestText}`));
  }
  if (block.holds && block.holds.length) {
    const holdText = block.holds.map(([reason, count]) => `${keyInWords(reason)} ${count}`).join(" · ");
    out.push(withTip(labelValueLine("holds", holdText, "disabled"),
      "servers the scouts skip and why: blind logs = the logs need more charisma than we have; attempts = the model costs more guesses than the budget; crack min = over the time cap; solver = the attack failed"));
  }
  if (block.farm && isNumber(block.farm.expPerS)) {
    let charismaText = "";
    if (block.charisma) {
      charismaText = ` · charisma ${textOrDash(block.charisma.have)}/${textOrDash(block.charisma.need)}`;
    }
    out.push(labelValueLine("farm", `${formatNumber(block.farm.expPerS)} exp/s · ${textOrDash(block.farm.procs)} procs · ${textOrDash(block.farm.ramGigabytes)} GB${charismaText}`, "cha"));
  }
  return out;
}
