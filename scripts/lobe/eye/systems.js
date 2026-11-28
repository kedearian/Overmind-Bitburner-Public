// lobe/eye/systems.js: WORLD view.systems -> the system cards (IPvGO, stocks, dark net, gang,
// sleeves, corp, Bladeburner, hacknet). Pure, 0 GB.
// Each card shows the planner's verdict and the lobe's own headline figures. Fed by lobe/eye/sysview.js: the brain's
// plan side (EYE_VIEW view.systems) merged with each lobe's live report off its REPORT_<lobe> port.
// Gotchas: every system lobe has a tab; one the brain does not run (b.off) is a dim off tab with the
// brain's reason (pages-kit.js offSystemCard). A builder returns false only with no brain view. IPvGO, stocks and
// dark net always draw, with a dim why when idle. Missing = "—". Names that are ns leaves
// are read with brackets.

import { formatMoney, formatNumber, formatPercent, formatDuration } from "/core/fmt.js";
import { shortDuration, whyText, DASH, isNumber, textOrDash } from "/lobe/eye/rows.js";
import { makeLine, labelValueLine, tableRowLine, makeCard, karmaLine, barLine, withTip } from "/lobe/eye/pages.js";
import { offSystemCard, systemStatus, lobeLine, whyInWords, ACTION_WORDS } from "/lobe/eye/pages-kit.js";
import { rivalQuip } from "/lobe/eye/theme.js";
import { corpSupplyLines, industryPage } from "/lobe/eye/corp.js";
import { sleeveBodiesPage } from "/lobe/eye/sleeve.js";
import { hacknetCard } from "/lobe/eye/hacknet.js";
import { dnetMeasuredLines } from "/lobe/eye/dnet.js";
import { pageReadChoiceLine } from "/lobe/eye/buttons.js";
import { valueOrIfFalsy as orElse } from "/core/helpers.js";

export { whyInWords };

const HIDE = new Set(["off", "unknown", "stub", "none"]);

/** One system's block off the view: null when the systems block lacks it, undefined with no systems block. */
function sysOf(view, systemKey) {
  let systems = view;
  if (view) {
    systems = view["systems"];
  }
  if (!systems || typeof systems !== "object") {
    return undefined;
  }
  const block = systems[systemKey];
  if (block === null || block === undefined) {
    return null;
  }
  return block;
}

/** A dim line of text. */
function dim(text) {
  return makeLine([text, "disabled"]);
}

/** The planner's verdict line: what the brain does with the system and why. */
function verdict(block) {
  const say = whyInWords(block.why);
  let action = DASH;
  if (ACTION_WORDS[block.act]) {
    action = ACTION_WORDS[block.act];
  } else if (block.act) {
    action = block.act;
  }
  let sayText = "";
  if (say) {
    sayText = `: ${say}`;
  }
  let color = "primary";
  if (HIDE.has(block.act)) {
    color = "disabled";
  }
  const line = labelValueLine("verdict", `${action}${sayText}`, color);
  return { ...line, tip: `${orElse(block.act, DASH)}: ${orElse(whyText(block.why), "no why")}` };
}

const NO_VIEW = "no system view from the brain yet";

// what each subnet's win pays (Go/Constants.ts bonusDescription), short enough for a kv label
const GO_GIFT = {
  Netburners: "hacknet",
  "Slum Snakes": "crime odds",
  "The Black Hand": "hack money",
  Tetrads: "combat stats",
  Daedalus: "reputation",
  Illuminati: "hgw speed",
  w0r1d_d43m0n: "hack level",
};

/** The game names the daemon's subnet "????????????" (plan/go/board.js); every string the card shows wears its real name. */
function unmask(value) {
  if (typeof value === "string") {
    return value.split("????????????").join("w0r1d_d43m0n");
  }
  if (Array.isArray(value)) {
    return value.map((item) => unmask(item));
  }
  if (value && typeof value === "object") {
    const entries = Object.entries(value).map(([key, item]) => [key, unmask(item)]);
    return Object.fromEntries(entries);
  }
  return value;
}

/** The IPVGO card with its status, summary and lines. */
function goShell(status, summary, lines) {
  return makeCard(
    "go",
    "dominion",
    "IPVGO :: THE SUBNET WARS",
    "IPVGO",
    status,
    summary,
    lines
  );
}

/** One loot line: what a subnet's win pays us, with its record on the tooltip. */
function giftLine([opponent, bonus, wins, losses, streak]) {
  let label;
  if (GO_GIFT[opponent]) {
    label = GO_GIFT[opponent];
  } else {
    label = String(opponent).slice(0, 11);
  }
  let quipText = "";
  if (rivalQuip(opponent)) {
    quipText = ` · ${rivalQuip(opponent)}`;
  }
  const line = labelValueLine(label, `+${formatNumber(bonus, 1)}%  from ${opponent}${quipText}`, "success");
  const record = `${textOrDash(wins)} won, ${textOrDash(losses)} lost, streak ${textOrDash(streak)}`;
  return { ...line, tip: `${opponent}: +${formatNumber(bonus, 1)}% ${orElse(GO_GIFT[opponent], "")}, ${record}` };
}

function goCard(world, view) {
  const raw = sysOf(view, "go");
  let block = raw;
  if (raw) {
    block = unmask(raw);
  }
  if (!block) {
    return goShell("off", "no data", [dim(NO_VIEW)]);
  }
  const lines = [verdict(block)];
  let boardColor = "disabled";
  if (block.game) {
    boardColor = "primary";
  }
  lines.push(labelValueLine("board", orElse(block.game, "no game on the board"), boardColor));
  if (isNumber(block.games)) {
    let wins = block.wins;
    if (wins === null || wins === undefined) {
      wins = 0;
    }
    let lastText = "";
    if (block.last) {
      lastText = ` · last ${block.last}`;
    }
    lines.push(labelValueLine("session", `${wins} won of ${block.games}${lastText}`, "primary"));
  }
  // the loot first: what each subnet pays us now, in plain words; the record rides the tooltip
  let bonuses = [];
  if (Array.isArray(block.bonus)) {
    bonuses = block.bonus;
  }
  const gifts = bonuses.filter((row) => isNumber(row[1]) && row[1] > 0);
  let lootText = "no rival network has paid yet";
  if (gifts.length) {
    lootText = "loot torn from rival networks";
  }
  lines.push(dim(lootText));
  for (const gift of gifts) {
    lines.push(giftLine(gift));
  }
  lines.push(lobeLine(block));
  if (!block.lobe) {
    lines.push(dim(`not playing: ${orElse(whyText(block.why), "no plan yet")}`));
  }
  let topText = "";
  if (gifts[0]) {
    topText = ` · +${formatNumber(gifts[0][1], 1)}% ${orElse(GO_GIFT[gifts[0][0]], gifts[0][0])}`;
  }
  return goShell(systemStatus(block), `${orElse(block.act, "no plan")}${topText}`, lines);
}

/** The STOCKS card with its status, summary and lines. */
function stockShell(status, summary, lines) {
  return makeCard(
    "stocks",
    "harvest",
    "STOCKS :: THE MARKET LEECH",
    "STOCKS",
    status,
    summary,
    lines
  );
}

/** A held flag in words: held, no, or a dash when unknown. */
function heldWord(flag) {
  if (flag === true) {
    return "held";
  }
  if (flag === false) {
    return "no";
  }
  return DASH;
}

/** "error" for a loss, else "money". */
function lossColor(value) {
  if (isNumber(value) && value < 0) {
    return "error";
  }
  return "money";
}

/** The trading lines a running stock lobe adds: positions, net, made, realized, page reads, the liquidation. */
function tradeLines(block) {
  const lines = [];
  lines.push(labelValueLine("positions", `${textOrDash(block.held)} held worth ${textOrDash(block.value, formatMoney)}`, "money"));
  // net, not realized alone: the open book counts (realized alone can read a gain as a loss)
  lines.push(labelValueLine("net since install", textOrDash(block.netReset, formatMoney), lossColor(block.netReset)));
  lines.push(labelValueLine("made node", textOrDash(block.realized, formatMoney), lossColor(block.realized)));
  // the trader's own trades by its source: on prices before the 4S API (kind filter), on the API's reads after
  // (kind natural)
  const fourS = block.fourS === true;
  let realizedValue = block.realizedFilter;
  if (fourS) {
    realizedValue = block.realizedNatural;
  }
  let sign = "";
  if (isNumber(realizedValue) && realizedValue >= 0) {
    sign = "+";
  }
  let sourceText = " (filter)";
  if (fourS) {
    sourceText = "";
  }
  const realized = `realized ${sign}${textOrDash(realizedValue, formatMoney)}${sourceText}`;
  if (block.tix === true) {
    let label = "pre-4S";
    if (fourS) {
      label = "4S";
    }
    lines.push(labelValueLine(label, realized, lossColor(realizedValue)));
  }
  // this install: the stock page peek's effect
  if (block.pageReads) {
    lines.push(labelValueLine("page reads", `used ${textOrDash(block.pageReads.used)} · dropped ${textOrDash(block.pageReads.dropped)}`, "primary"));
  }
  if (block.liquidated) {
    lines.push(labelValueLine("", "liquidated for the install", "warning"));
  }
  return lines;
}

function stockCard(world, view) {
  const block = sysOf(view, "stock");
  if (!block) {
    return stockShell("off", "no data", [dim(NO_VIEW)]);
  }
  let pageText = "off";
  if (block.page) {
    pageText = "on";
  }
  let accessColor = "disabled";
  if (block.fourS) {
    accessColor = "success";
  } else if (block.tix) {
    accessColor = "primary";
  }
  const lines = [
    labelValueLine("access", `TIX ${heldWord(block.tix)} · 4S ${heldWord(block.fourS)} · page read ${pageText}`, accessColor),
    pageReadChoiceLine(orElse(block.pageRead, "auto")),
    verdict(block),
  ];
  if (block.lobe) {
    lines.push(...tradeLines(block));
  }
  lines.push(lobeLine(block));
  if (!block.lobe) {
    let reason = "no lobe";
    if (block.tix === false) {
      reason = "no TIX";
    }
    lines.push(dim(`not trading: ${reason}`));
  }
  let summary;
  if (block.lobe) {
    summary = `${textOrDash(block.held)} held · ${textOrDash(block.netReset, formatMoney)} net since install`;
  } else if (block.tix) {
    summary = "TIX held, lobe idle";
  } else {
    summary = "no TIX";
  }
  let pages;
  if (block.lobe) {
    pages = [
      { key: "main", label: "STOCKS", lines },
      { key: "positions", label: "POSITIONS", lines: positionPage(block.rows) },
    ];
  }
  return makeCard(
    "stocks",
    "harvest",
    "STOCKS :: THE MARKET LEECH",
    "STOCKS",
    systemStatus(block),
    summary,
    lines,
    pages
  );
}

const POS_HEAD = tableRowLine(
  ["stock ", "disabled"],
  ["side  ", "disabled"],
  ["chance to rise ", "disabled"],
  ["bought on ", "disabled"],
  ["gain".padStart(9), "disabled"],
);

/** A gain cell: "+" before a gain, red for a loss. */
function gainCell(gain) {
  let text;
  if (isNumber(gain) && gain > 0) {
    text = `+${formatMoney(gain)}`;
  } else {
    text = textOrDash(gain, formatMoney);
  }
  let color = "success";
  if (isNumber(gain) && gain < 0) {
    color = "error";
  }
  return [text.padStart(9), color];
}

/** A chance to rise as "62% up" or "38% down", a dash when unknown. */
function chanceText(chance) {
  if (!isNumber(chance)) {
    return DASH;
  }
  let direction = "down";
  if (chance >= 0.5) {
    direction = "up";
  }
  return `${formatPercent(chance, 0)} ${direction}`;
}

/** One POSITIONS row: symbol, side, chance to rise, the source it was bought on and the gain. */
function positionLine([symbol, side, chance, source, gain]) {
  return tableRowLine(
    [String(symbol).padEnd(6), "primary"],
    [side.toUpperCase().padEnd(6), "primary"],
    [chanceText(chance).padEnd(15), "cha"],
    [source.padEnd(10), "disabled"],
    gainCell(gain),
  );
}

/**
 * The POSITIONS tab: a row a held side, the largest gain first, then their total. A short is held on a low chance to
 * rise, so the chance shows as it is, never turned round; "bought on" is the source the side opened on, dnet a dark net gift, ? when unknown.
 */
function positionPage(rows) {
  if (!Array.isArray(rows) || !rows.length) {
    let text = "no positions read yet";
    if (rows) {
      text = "nothing held";
    }
    return [dim(text)];
  }
  let total = 0;
  for (const row of rows) {
    total = total + orElse(row[4], 0);
  }
  const lines = rows.map((row) => positionLine(row));
  const totalLine = tableRowLine(
    ["total", "primary"],
    ["", "disabled"],
    ["", "disabled"],
    ["", "disabled"],
    gainCell(total)
  );
  return [POS_HEAD, ...lines, totalLine];
}

/** The DARK NET card with its status, summary and lines. */
function dnetShell(status, summary, lines) {
  return makeCard(
    "dnet",
    "dominion",
    "DARK NET :: THE UNDERWEB",
    "DARK NET",
    status,
    summary,
    lines
  );
}

function dnetCard(world, view) {
  const block = sysOf(view, "dnet");
  if (!block) {
    return dnetShell("off", "no data", [dim(NO_VIEW)]);
  }
  let goal = null;
  if (block.goal && typeof block.goal === "object") {
    goal = block.goal;
  }
  const lines = [verdict(block)];
  // the lobe's maze step, only on the maze route (no other aim is reported)
  if (goal) {
    let countText = "";
    if (isNumber(goal.have) || isNumber(goal.need)) {
      countText = ` ${textOrDash(goal.have)}/${textOrDash(goal.need)}`;
    }
    lines.push(labelValueLine("next goal", `${orElse(goal.step, "?")}${countText}: ${orElse(goal.why, "-")}`, "cha"));
  }
  if (block.lobe) {
    lines.push(...dnetMeasuredLines(block));
  }
  lines.push(lobeLine(block));
  if (!block.lobe) {
    lines.push(dim(`not diving: ${orElse(whyText(block.why), "no plan yet")}`));
  }
  const status = systemStatus(block);
  let goalText = "";
  if (goal) {
    goalText = ` · ${goal.step}`;
  }
  return dnetShell(status, `${orElse(block.act, "no plan")}${goalText}`, lines);
}

/** A present-only card: false when the brain sent no block (absent system). The builder is named `${systemKey}Card`. */
function optional(systemKey, key, group, title, short, body) {
  const builders = {
    [`${systemKey}Card`](world, view) {
      const block = sysOf(view, systemKey);
      if (!block) {
        return false;
      }
      if (block.off) {
        return offSystemCard(
          key,
          group,
          title,
          short,
          systemKey,
          block,
          view
        );
      }
      // extra: further pages [{key, label, lines}] after the main one
      const [summary, more, extra] = body(block, view, world);
      const lines = [verdict(block), ...more, lobeLine(block)];
      let pages;
      if (extra && extra.length) {
        pages = [{ key: "main", label: short, lines }, ...extra];
      }
      return makeCard(
        key,
        group,
        title,
        short,
        systemStatus(block),
        summary,
        lines,
        pages
      );
    },
  };
  return builders[`${systemKey}Card`];
}

/** One CREW row: name (ASC count), task, combat stats, ascension mult and the gain waiting for it. */
function crewLine([name, task, strength, defense, dexterity, agility, ascensionMult, ascensionGain, ascensions]) {
  let ascText = "";
  if (isNumber(ascensions)) {
    ascText = ` (ASC ${ascensions})`;
  }
  let multText = DASH;
  if (isNumber(ascensionMult)) {
    multText = ascensionMult.toFixed(2);
  }
  let gainText = " ";
  if (isNumber(ascensionGain) && ascensionGain > 1) {
    gainText = ` (+${ascensionGain.toFixed(2)}x)`;
  }
  const row = tableRowLine(
    [`${name}${ascText}`.padEnd(26), "primary"],
    [` ${orElse(task, DASH)}`, "disabled"],
    [`  str ${formatNumber(strength)} def ${formatNumber(defense)} dex ${formatNumber(dexterity)} agi ${formatNumber(agility)}`, "combat"],
    [`  x${multText}`, "cha"],
    [gainText, "disabled"],
  );
  let countText = "";
  if (isNumber(ascensions)) {
    let plural = "s";
    if (ascensions === 1) {
      plural = "";
    }
    countText = `${ascensions} ascension${plural}, `;
  }
  return withTip(row, `${name}: ${countText}ascension mult x${ascensionMult}, an ascension now would multiply it by ${ascensionGain}`);
}

/** A number with two decimals. */
function twoDecimals(value) {
  return formatNumber(value, 2);
}

/** A fraction as a percentage with one decimal. */
function onePercent(value) {
  return formatPercent(value, 1);
}

/** The GANG card's summary, lines and CREW page. */
function gangBody(block, view) {
  let summary;
  if (block.faction) {
    let membersText = " members";
    if (block.mode) {
      membersText = ` · ${textOrDash(block.members)} members`;
    }
    let modeText;
    if (block.mode) {
      modeText = block.mode;
    } else {
      modeText = textOrDash(block.members);
    }
    summary = `${block.faction} · ${modeText}${membersText}`;
  } else {
    summary = orElse(block.act, "planned");
  }
  let lines;
  if (!block.faction) {
    lines = [karmaLine(view)];
  } else {
    lines = [];
    if (block.mode) {
      lines.push(withTip(labelValueLine("mode", block.mode, "success"), orElse(block.modeWhy, block.mode)));
    }
    lines.push(labelValueLine("respect", `${textOrDash(block.respect, formatNumber)} · ${textOrDash(block.respectPerS, twoDecimals)}/s`, "cha"));
    lines.push(labelValueLine("territory", textOrDash(block.territory, onePercent), "combat"));
    lines.push(labelValueLine("income", `${textOrDash(block.moneyPerS, formatMoney)}/s`, "money"));
    lines.push(labelValueLine("ascended", textOrDash(block.ascended), "primary"));
    lines.push(karmaLine(view));
  }
  const extra = [];
  if (block.faction && Array.isArray(block.crew) && block.crew.length) {
    extra.push({ key: "crew", label: "CREW", lines: block.crew.map((member) => crewLine(member)) });
  }
  return [summary, lines, extra];
}

const gangCard = optional(
  "gang",
  "gang",
  "dominion",
  "GANG :: THE STREET CELLS",
  "GANG",
  gangBody
);

/** The SLEEVES card's summary, lines and BODIES page. */
function sleeveBody(block) {
  let bodies = [];
  if (Array.isArray(block.bodies)) {
    bodies = block.bodies;
  }
  let refusedRows = [];
  if (Array.isArray(block.refused)) {
    refusedRows = block.refused;
  }
  const refused = new Map(refusedRows);
  let summary;
  if (isNumber(block.count)) {
    summary = `${block.count} sleeves · ${orElse(block.act, "?")}`;
  } else {
    summary = orElse(block.act, "planned");
  }
  let appliedText = "";
  if (isNumber(block.applied)) {
    appliedText = ` · ${block.applied} on their task`;
  }
  let skippedText = "";
  if (refused.size) {
    skippedText = ` · ${refused.size} skipped`;
  }
  const lines = [labelValueLine("bodies", `${textOrDash(block.count)}${appliedText}${skippedText}`, "primary")];
  const extra = [];
  if (bodies.length) {
    extra.push({ key: "bodies", label: "BODIES", lines: sleeveBodiesPage(bodies, refused) });
  }
  return [summary, lines, extra];
}

const sleeveCard = optional(
  "sleeve",
  "sleeves",
  "swarm",
  "SLEEVES :: THE SPARE BODIES",
  "SLEEVES",
  sleeveBody
);

/** One funding round's line: what it paid, when (and since the round before), and whether it was a snipe. */
function roundLine([roundNumber, paid, at, snipe, why], i, all) {
  let timeText = "";
  if (isNumber(at)) {
    let sinceText = "";
    if (i && isNumber(all[i - 1][2])) {
      sinceText = ` (+${formatDuration(at - all[i - 1][2])})`;
    }
    timeText = ` at ${formatDuration(at)}${sinceText}`;
  }
  let snipeText = "";
  if (snipe === undefined) {
    snipeText = "";
  } else if (snipe) {
    snipeText = " · snipe";
  } else {
    let reasonText = "";
    if (why) {
      reasonText = ` (${why})`;
    }
    snipeText = ` · no snipe${reasonText}`;
  }
  return labelValueLine(`round ${roundNumber}`, `took ${textOrDash(paid, formatMoney)}${timeText}${snipeText}`, "money");
}

/** The corp's lines once it is founded: funds, profit, valuation, stage, the offer, the rounds, dividends, supply. */
function corpLines(block) {
  const isPublic = block["public"];
  const lines = [
    labelValueLine("funds", textOrDash(block.funds, formatMoney), "money"),
    labelValueLine("profit", `${textOrDash(block.profitPerS, formatMoney)}/s`, "money"),
    labelValueLine("valuation", textOrDash(block.valuation, formatMoney), "money"),
  ];
  let stage = `round ${textOrDash(block.round)}`;
  if (isPublic) {
    stage = "public";
  }
  lines.push(labelValueLine("stage", stage, "primary"));
  if (!isPublic) {
    lines.push(withTip(labelValueLine("offer", textOrDash(block.offer, formatMoney), "money"), "what accepting the round right now would pay"));
  }
  // each round's time from founding, and since the round before
  lines.push(...orElse(block.taken, []).map(roundLine));
  if (isPublic) {
    const dividends = labelValueLine("dividends", `${textOrDash(block.dividendPerS, formatMoney)}/s · ${textOrDash(block.dividendRate, onePercent)}`, "money");
    lines.push(withTip(dividends, "our dividend income after tribute, and the rate paid out of profit"));
  }
  lines.push(...corpSupplyLines(block.supply, block.answers, block));
  return lines;
}

/** The CORP card's summary, lines and INDUSTRY page. */
function corpBody(block) {
  let summary = orElse(block.act, "planned");
  if (block.name) {
    summary = `${block.name} · ${textOrDash(block.funds, formatMoney)}`;
  }
  let lines = [];
  if (block.name) {
    lines = corpLines(block);
  }
  // the tab row stays while the lobe has not reported the corp
  const extra = [];
  if (block.name || block.lobe) {
    let divisions = null;
    if (block.name) {
      divisions = block.divisions;
    }
    extra.push(industryPage(divisions));
  }
  return [summary, lines, extra];
}

const corpCard = optional(
  "corp",
  "corp",
  "harvest",
  "CORP :: THE SHELL COMPANY",
  "CORP",
  corpBody
);

/** The Bladeburner lines once joined: rank, action, the black op ladder and the next op's odds and rank. */
function bladeLines(block, blackOps) {
  let rateText = "";
  if (isNumber(block.rankPerS)) {
    rateText = ` · ${formatNumber(block.rankPerS * 3600, 0)}/h`;
  }
  let opsDone = null;
  if (blackOps && isNumber(blackOps.done)) {
    opsDone = blackOps.done / 21;
  }
  let opsText = DASH;
  if (blackOps) {
    opsText = `${textOrDash(blackOps.done)} of 21 done`;
  }
  const lines = [
    labelValueLine("rank", `${textOrDash(block.rank, formatNumber)}${rateText} · ${orElse(block.city, "?")}`, "combat"),
    labelValueLine("action", orElse(block.action, DASH), "primary"),
    barLine(
      "black ops",
      opsDone,
      "success",
      opsText,
      "black operations done; the 21st is the win"
    ),
  ];
  if (blackOps && blackOps.next) {
    let oddsColor = "warning";
    if (blackOps.chance >= 0.95) {
      oddsColor = "success";
    }
    let chanceText = DASH;
    if (isNumber(blackOps.chance)) {
      chanceText = formatPercent(blackOps.chance, 0);
    }
    lines.push(barLine(
      "next odds",
      blackOps.chance,
      oddsColor,
      `${blackOps.next}: ${chanceText}`,
      "the next black op's success chance"
    ));
    if (isNumber(blackOps.nextRank) && isNumber(block.rank)) {
      const rankText = `${formatNumber(block.rank)} / ${formatNumber(blackOps.nextRank)}`;
      lines.push(barLine(
        "next rank",
        Math.min(1, block.rank / blackOps.nextRank),
        "combat",
        rankText,
        "rank in hand over the rank the next black op asks"
      ));
    }
  }
  return lines;
}

// the black-op ladder: 21 ops, each gated by rank; the next op's odds are the wall the route waits on
function bladeBody(block) {
  const blackOps = orElse(block.blackOps, null);
  let lines = [];
  if (block.joined) {
    lines = bladeLines(block, blackOps);
  }
  let skills = [];
  if (Array.isArray(block.skills) && block.skills.length) {
    const skillLines = [labelValueLine("points", `${textOrDash(block.skillPoints)} unspent`, "cha"), ...block.skills.map((skill) => skillLine(skill))];
    skills = [{ key: "skills", label: "SKILLS", lines: skillLines }];
  }
  let summary;
  if (block.joined) {
    let opsText = orElse(block.city, "?");
    if (blackOps) {
      opsText = `${textOrDash(blackOps.done)}/21 ops`;
    }
    summary = `rank ${textOrDash(block.rank, formatNumber)} · ${opsText}`;
  } else {
    summary = orElse(block.act, "planned");
  }
  let extra = [];
  if (block.joined) {
    extra = skills;
  }
  return [summary, lines, extra];
}

const bladeCard = optional(
  "blade",
  "blade",
  "dominion",
  "BLADEBURNER :: SYNTHOID HUNT",
  "BLADE",
  bladeBody
);

/** One SKILLS row: "Cloak  L3  Stealth Success Chance +16.5%  next 5 sp"; a level 0 skill reads dim with its first cost. */
function skillLine(skill) {
  const bought = skill.level > 0;
  let nameColor = "disabled";
  let levelColor = "disabled";
  let effect = "not bought";
  let effectColor = "disabled";
  if (bought) {
    nameColor = "primary";
    levelColor = "cha";
    effect = skill.effect;
    effectColor = "success";
  }
  let nextText = "  maxed";
  let costText = "nothing: the cap is reached";
  if (isNumber(skill.next)) {
    nextText = `  next ${skill.next} sp`;
    costText = `${skill.next} skill points`;
  }
  const line = makeLine(
    [String(skill.name).padEnd(22), nameColor],
    [`L${skill.level}`.padEnd(5), levelColor],
    [effect, effectColor],
    [nextText, "disabled"],
  );
  return withTip(line, `${skill.name}: level ${skill.level}; ${orElse(skill.effect, "nothing yet")}; the next level costs ${costText}`);
}

const GIFT_SAYS = {
  accept: "waiting to be accepted",
  place: "accepted, board not placed",
  charge: "board placed",
  shut: "the gift window is shut for this node",
};
// a fragment's type (GAME CotMG/FragmentType.ts) -> what its effect multiplies; hacknet costs divide by it (StaneksGift.calculateMults)
const FRAG = {
  3: "hack, grow, weaken speed",
  4: "hack money",
  5: "grow power",
  6: "hacking skill and exp",
  7: "strength skill and exp",
  8: "defense skill and exp",
  9: "dexterity skill and exp",
  10: "agility skill and exp",
  11: "charisma skill and exp",
  12: "hacknet money",
  13: "hacknet costs",
  14: "faction and company rep",
  15: "work money",
  16: "crime money and success",
  17: "bladeburner stats",
};
/** One fragment's row off the brain's last board read: what it multiplies, by how much now, and the charge behind it. */
/** A fragment's multiplier as "x1.234" (hacknet costs read as their divisor), a dash when it is not a finite number. */
function fragMult(fragment) {
  let multiplier = fragment.effect;
  if (fragment.type === 13) {
    multiplier = 1 / fragment.effect;
  }
  if (isNumber(multiplier)) {
    return `x${multiplier.toFixed(3)}`;
  }
  return DASH;
}

function fragRow(fragment) {
  let meaning;
  if (FRAG[fragment.type]) {
    meaning = FRAG[fragment.type];
  } else {
    meaning = `fragment type ${fragment.type}`;
  }
  const row = tableRowLine(
    [meaning.padEnd(25), "primary"],
    [`${fragMult(fragment)}  `, "success"],
    [`best charge ${formatNumber(fragment.best, 1)} · ${formatNumber(fragment.count, 1)} charges`, "disabled"],
  );
  return withTip(row, "the game's effect for this fragment (its charge, its boosters and the node's Stanek power); the best charge is one call's threads");
}

/** Stanek's Gift off the brain's block alone (brain/view.js systemsView); false where the node lacks it. The multipliers are
 * the place drone's board read (brain/jobs.js stanekJobs, every 5 min while it charges), so the card names their age. */
function stanekCard(world, view, now = Date.now()) {
  const block = sysOf(view, "stanek");
  if (!block) {
    return false;
  }
  if (block.act === "shut") {
    return makeCard(
      "stanek",
      "evolution",
      "STANEK :: THE CHURCH'S GIFT",
      "STANEK",
      "off",
      "shut",
      [labelValueLine("state", GIFT_SAYS.shut, "disabled")]
    );
  }
  const charging = block.act === "charge" && block.heldGb > 0;
  let say;
  if (charging) {
    say = "charging";
  } else if (GIFT_SAYS[block.act]) {
    say = GIFT_SAYS[block.act];
  } else {
    say = textOrDash(block.act);
  }
  let fragments = [];
  if (Array.isArray(block.cells)) {
    fragments = block.cells;
  }
  const size = orElse(block.size, {});
  const fragmentsRead = fragments.filter((fragment) => isNumber(fragment.effect));
  let stateColor = "warning";
  if (charging) {
    stateColor = "success";
  }
  let placedText = ", nothing placed";
  if (fragments.length) {
    placedText = `, ${fragments.length} fragments to charge`;
  }
  const ramLine = labelValueLine("charge RAM", `${textOrDash(block.heldGb, formatNumber)} GB held of ${textOrDash(block.lentGb, formatNumber)} GB lent`, "hack");
  const lines = [
    labelValueLine("state", say, stateColor),
    withTip(ramLine, "the RAM HGW holds for charging, of the RAM the brain lends it"),
    dim(`gift ${textOrDash(size.width)}x${textOrDash(size.height)}${placedText}`),
    ...fragmentsRead.map((fragment) => fragRow(fragment)),
  ];
  if (fragmentsRead.length) {
    lines.push(dim(`multipliers read ${shortDuration((now - fragmentsRead[0].at) / 1000)} ago (the board is read every 5 min)`));
  } else if (fragments.length) {
    lines.push(dim("multipliers: not read yet (the board is read every 5 min)"));
  }
  let status = "warn";
  if (charging) {
    status = "ok";
  }
  return makeCard(
    "stanek",
    "evolution",
    "STANEK :: THE CHURCH'S GIFT",
    "STANEK",
    status,
    say,
    lines
  );
}

/** System card builders, same (world, view) signature as CARDS; false = no card. */
export const SYSTEM_CARD_BUILDERS = [stockCard, corpCard, goCard, dnetCard, gangCard, bladeCard, sleeveCard, hacknetCard, stanekCard];
