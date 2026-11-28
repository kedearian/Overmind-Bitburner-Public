// lobe/eye/pages-harvest.js: the HARVEST group: HACKING (strikes on prey), MONEY (the hoard, the spend list, the casino,
// the contracts), the DOMINION group's REP PLAN card, plus the karma line the GANG card shows. lobe/eye/pages.js owns it and re-exports.
// One sidebar group per file; the shared card shape is in pages-kit.js. Pure, 0 GB.
// Gotchas: missing = unknown ("—"), never 0. Never read a local or a .key named like an ns function.

import { formatMoney, formatNumber, formatPercent, formatDuration } from "/core/fmt.js";
import { shortDuration, compactGb, nextKarmaGate, DASH, isNumber, makeLine, withTip, labelValueLine, tableRowLine, barLine } from "/lobe/eye/rows.js";
import { phaseWord, placeTooltip } from "/lobe/eye/theme.js";
import { viewBlock, makeCard } from "/lobe/eye/pages-kit.js";
import { valueOrIfFalsy as orElse } from "/core/helpers.js";

/** A block of the view, or an empty object when it is missing. */
function blockOf(view, key) {
  const block = viewBlock(view, key);
  if (block) {
    return block;
  }
  return {};
}

// ---- HARVEST ---------------------------------------------------------------------------

/** Prey phase -> bar colour: feeding pays, ready waits, softening costs, bleeding hurts. Words: theme.js. */
const PREY_COLOR = {
  batch: "money",
  ready: "success",
  prep: "warning",
  drain: "error",
};

/** The first line: the HGW lobe's state, host and mode. */
function dronesLine(hgw) {
  let text = "no HGW lobe";
  if (hgw) {
    text = `${orElse(hgw.lobeStatus, "?")} on ${orElse(hgw.host, DASH)}, ${orElse(hgw.mode, DASH)}`;
  }
  let color = "warning";
  if (hgw && hgw.lobeStatus === "up") {
    color = "success";
  }
  return labelValueLine("drones", text, color);
}

/** The player's six hacking multipliers as "x1.23" words (a missing one is a dash). */
function multWords(hackMults) {
  const result = [];
  for (let i = 0; i < 6; i++) {
    const mult = hackMults[i];
    if (isNumber(mult)) {
      result.push(`x${mult.toFixed(2)}`);
    } else {
      result.push(DASH);
    }
  }
  return result;
}

export function hackingCard(world, view) {
  const moneyView = blockOf(view, "money");
  const hgw = orElse(blockOf(view, "lobes")["hgw"], null);
  // the brain's one income figure (brain/rules.js incomeOf)
  let rate = null;
  if (isNumber(moneyView.runPerS)) {
    rate = moneyView.runPerS;
  }
  const lines = [dronesLine(hgw)];
  // the drones may ride a ganglion: its tooltip wears that ganglion's quip (cloud tag: view.ram.hosts)
  if (hgw) {
    const hosts = orElse(blockOf(view, "ram").hosts, []);
    const ride = hosts.find((entry) => entry && entry.host === hgw.host);
    if (ride) {
      lines[0] = withTip(lines[0], `our drones ride ${placeTooltip(ride.host, ride.cloud)}`);
    }
  }
  if (hgw && hgw.why) {
    lines.push(labelValueLine("", hgw.why, "disabled"));
  }
  if (Array.isArray(moneyView.hackMults)) {
    const mults = multWords(moneyView.hackMults);
    const text = `skill ${mults[0]} · exp ${mults[1]} · chance ${mults[2]} · speed ${mults[3]} · money ${mults[4]} · grow ${mults[5]}`;
    const multTip = "the player's hacking multipliers (augs, Source-Files, entropy); BitNode multipliers not folded in";
    lines.push(withTip(labelValueLine("our mults", text, "hack"), multTip));
  }
  // Intelligence (BN5 or SF5): its level and the exp an hour since the brain's boot (brain/view.js intelligencePerHour)
  if (isNumber(moneyView.intelligenceLevel) && moneyView.intelligenceLevel > 0) {
    let perHour = "";
    if (isNumber(moneyView.intelligencePerHour)) {
      perHour = ` · +${formatNumber(moneyView.intelligencePerHour, 1)} exp/h`;
    }
    lines.push(labelValueLine("int level", `${moneyView.intelligenceLevel}${perHour}`, "info"));
  }
  let prey = null;
  if (Array.isArray(moneyView.targets)) {
    prey = moneyView.targets.filter((target) => target && target.host);
  }
  // the pool less what is lent out (exp farm, share, Stanek's charge): that RAM is held, not free
  let lent = 0;
  for (const kind of ["exp", "share", "charge"]) {
    if (moneyView.lend && isNumber(moneyView.lend[kind])) {
      lent = lent + moneyView.lend[kind];
    }
  }
  let pool = null;
  if (isNumber(moneyView.poolGb) && moneyView.poolGb - lent > 0) {
    pool = moneyView.poolGb - lent;
  }
  if (!prey || !prey.length) {
    let text = "no prey list: the HGW lobe has not reported targets";
    if (prey) {
      text = "no prey: the HGW lobe has no target yet";
    }
    lines.push(makeLine([text, "disabled"]));
  }
  if (prey && prey.length) {
    lines.push(...preyLines(prey, pool, lent));
  }
  let status = "warn";
  let summary = "no income measured";
  if (rate === null) {
    status = "off";
  } else if (rate > 0) {
    status = "ok";
  }
  if (rate !== null) {
    summary = `${formatMoney(rate)}/s`;
  }
  return makeCard(
    "strikes",
    "harvest",
    "HACKING :: STRIKES ON PREY",
    "HACKING",
    status,
    summary,
    lines,
  );
}

/** The RAM bar and one line a target. */
function preyLines(prey, pool, lent) {
  const lines = [];
  // one bar for the whole pool, a slice per target in its own hue; each host line wears its slice's hue
  const rows = prey.map((target, i) => {
    let gb = 0;
    if (isNumber(target.ramGigabytes) && target.ramGigabytes > 0) {
      gb = target.ramGigabytes;
    }
    let income = null;
    if (isNumber(target.planIncomePerS)) {
      income = target.planIncomePerS;
    }
    return {
      targetRow: target,
      color: `prey${i % 12}`,
      ramGigabytes: gb,
      incomeRate: income,
    };
  });
  let used = 0;
  rows.forEach((row) => {
    used = used + row.ramGigabytes;
  });
  let total = used;
  if (pool !== null) {
    total = Math.max(pool, used);
  }
  function slicePct(gb) {
    if (total > 0) {
      return formatPercent(gb / total, 1);
    }
    return DASH;
  }
  function phaseOf(row) {
    return phaseWord(row.targetRow.phase);
  }
  const segments = rows.map((row) => ({
    key: String(row.targetRow.host),
    ramGigabytes: row.ramGigabytes,
    color: row.color,
    meaning: `${slicePct(row.ramGigabytes)} of the pool, ${phaseOf(row)}`,
  }));
  if (pool !== null && pool > used) {
    segments.push({
      key: "free",
      ramGigabytes: pool - used,
      color: "disabled",
      meaning: "pool RAM no target holds",
    });
  }
  const headText = `RAM ${compactGb(total)}  ${slicePct(used)} on prey`;
  let poolText = DASH;
  if (pool !== null) {
    poolText = compactGb(pool);
  }
  const headTip = `the HGW pool for strikes (${poolText}, less ${compactGb(lent)} lent to exp, share and charge); each slice is a target's planned GB, free is what nothing holds`;
  lines.push({ spans: [[headText, "primary"]], tip: headTip, ram: segments });
  for (const row of rows) {
    const phase = row.targetRow.phase;
    const phaseText = phaseOf(row);
    // only a feeding prey earns its rate now
    let incomeText = DASH;
    let planIncome = DASH;
    if (row.incomeRate !== null) {
      let planWord = "plan ";
      if (phase === "batch") {
        planWord = "";
      }
      incomeText = `${planWord}${formatMoney(row.incomeRate)}/s`;
    }
    const line = tableRowLine(
      ["■ ", row.color],
      [String(row.targetRow.host).padEnd(18), row.color],
      [slicePct(row.ramGigabytes).padStart(6), row.color],
      [`  ${phaseText}`, orElse(PREY_COLOR[phase], "info")],
      [`  ${incomeText}`, "disabled"],
      [`  ${compactGb(row.ramGigabytes)}`, "disabled"],
    );
    if (row.incomeRate !== null) {
      planIncome = `${formatMoney(row.incomeRate)}/s`;
    }
    const hostTip = placeTooltip(row.targetRow.host);
    const lineTip = `${hostTip}: ${phaseOf(row)} (${orElse(phase, "?")}); the plan's ${planIncome} on ${compactGb(row.ramGigabytes)} = ${slicePct(row.ramGigabytes)} of the pool`;
    lines.push(withTip(line, lineTip));
  }
  return lines;
}

/** One casino session: result, money won, spins and time. */
function casinoRow(session) {
  let resultColor = "warning";
  if (session.result === "capped") {
    resultColor = "success";
  }
  let spins = session.spins;
  if (spins === null || spins === undefined) {
    spins = "?";
  }
  const row = tableRowLine(
    [`${String(orElse(session.result, "?")).padEnd(10)}`, resultColor],
    [`won ${formatMoney(session.won)}`, "money"],
    [`  spins ${spins}`, "disabled"],
    [`  ${shortDuration(orElse(session.ms, 0) / 1000)}`, "disabled"],
  );
  return withTip(row, JSON.stringify(session));
}

/** The casino's take: a bar to the $10b cap, then each session. */
function casinoLines(view, now) {
  const sessions = blockOf(view, "boxes").casino;
  let list = [];
  if (Array.isArray(sessions)) {
    list = sessions;
  }
  const casino = blockOf(view, "casino");
  let won = null;
  if (isNumber(casino.won)) {
    won = casino.won;
  }
  let head;
  if (casino.capped) {
    const wonText = `won ${formatMoney(won)}`;
    let agoText = "";
    if (isNumber(casino.at)) {
      agoText = `, ${shortDuration((now - casino.at) / 1000)} ago`;
    }
    head = makeLine(["capped ", "success"], [wonText, "money"], [`${agoText}: the house is robbed dry`, "disabled"]);
  } else {
    let fraction = null;
    let text = "nothing yet";
    if (won !== null) {
      fraction = won / 1e10;
      text = `${formatMoney(won)} of $10b`;
    }
    head = barLine(
      "won",
      fraction,
      "money",
      text,
      "the casino stops paying at $10b won",
    );
  }
  const lines = [head, ...list.map((session) => casinoRow(session))];
  let sum = null;
  if (casino.capped) {
    sum = "casino capped";
  } else if (won) {
    sum = `casino ${formatMoney(won)}`;
  }
  return { lines, sum };
}

/** Coding contracts open now. View: contracts {open: [host, file]}. */
function contractLines(view) {
  const contracts = viewBlock(view, "contracts");
  if (!contracts) {
    return [makeLine(["no contract crawl yet", "disabled"])];
  }
  let open = [];
  if (Array.isArray(contracts.open)) {
    open = contracts.open;
  }
  let hostList = "";
  let color = "disabled";
  if (open.length) {
    hostList = `: ${open.map((entry) => entry[0]).join(", ")}`;
    color = "hack";
  }
  return [labelValueLine("open now", `${open.length} on the net${hostList}`, color)];
}

/** One held purchase: the first is the next buy with its fill time, the rest are held too. */
function holdRow(plan, hold, index) {
  const [what, cost] = hold;
  if (index) {
    return labelValueLine("held too", `${what} ${formatMoney(cost)}`, "primary");
  }
  return labelValueLine("next buy", `${what} ${formatMoney(cost)} · ${orElse(plan.fill, DASH)}`, "money");
}

/** HOARD: cash and bank, what cash is free to spend, the reserve that binds, every hold (rules.js holds) with its price,
 * the first (the next named buy) with its fill time at the brain's income. */
function hoardLines(moneyView, plan) {
  let holds = [];
  if (Array.isArray(plan.holds)) {
    holds = plan.holds;
  }
  const lines = [];
  const cashText = `${formatMoney(moneyView.cash)} · bank ${formatMoney(moneyView.bank)}`;
  lines.push(withTip(labelValueLine("cash", cashText, "money"), "bank: cash + the stock book (the install sells the book first)"));
  let spendable = DASH;
  if (isNumber(moneyView.cash)) {
    spendable = formatMoney(Math.max(0, moneyView.cash - orElse(plan.reserve, 0)));
  }
  lines.push(withTip(labelValueLine("spendable", spendable, "money"), "cash over the reserve: what cloud, home RAM and the lobes may spend"));
  let reserveText = "none";
  if (plan.reserve > 0) {
    let inBook = "";
    if (plan.inBook > 0) {
      inBook = `: ${formatMoney(plan.inBook)} in the book`;
    }
    reserveText = `${formatMoney(plan.reserve)} for ${orElse(plan.reserveFor, "?")}${inBook}`;
  }
  lines.push(labelValueLine("reserve", reserveText, "money"));
  if (holds.length) {
    lines.push(...holds.map((hold, index) => holdRow(plan, hold, index)));
  } else {
    lines.push(labelValueLine("held", "nothing: no purchase holds the cash", "disabled"));
  }
  return lines;
}

/** One SPENT row: how long ago, the kind, the amount and the buy count. */
function spentRow(now, entry) {
  const [at, kind, amount, count] = entry;
  let buys = "";
  if (count > 1) {
    buys = `  ${count} buys`;
  }
  return tableRowLine(
    [`${shortDuration((now - at) / 1000)} ago`.padEnd(12), "disabled"],
    [String(kind).padEnd(11), "primary"],
    [formatMoney(amount).padStart(8), "money"],
    [buys, "disabled"],
  );
}

/** SPENT: where the money went since the brain's start (brain/view.js foldSpend), a row a kind per 10 minutes, newest first. */
function spentLines(moneyView, now) {
  let rows = [];
  if (Array.isArray(moneyView.spent)) {
    rows = moneyView.spent;
  }
  if (!rows.length) {
    return [makeLine(["nothing bought since the brain started", "disabled"])];
  }
  let total = 0;
  rows.forEach((row) => {
    if (isNumber(row[2])) {
      total = total + row[2];
    }
  });
  const head = labelValueLine("spent", `${formatMoney(total)} since the brain started`, "money");
  return [head, ...rows.map((entry) => spentRow(now, entry))];
}

export function moneyCard(world, view, now) {
  const moneyView = blockOf(view, "money");
  const lines = hoardLines(moneyView, blockOf(view, "plan"));
  const casino = casinoLines(view, now);
  const pages = [
    { key: "hoard", label: "HOARD", lines },
    { key: "spent", label: "SPENT", lines: spentLines(moneyView, now) },
    { key: "casino", label: "CASINO", lines: casino.lines },
    { key: "contracts", label: "CONTRACTS", lines: contractLines(view) },
  ];
  let status = "off";
  if (isNumber(moneyView.cash)) {
    status = "ok";
  }
  let summary = `${formatMoney(moneyView.cash)} cash`;
  if (casino.sum) {
    summary = `${summary} · ${casino.sum}`;
  }
  return makeCard(
    "hoard",
    "harvest",
    "MONEY :: THE HOARD",
    "MONEY",
    status,
    summary,
    lines,
    pages,
  );
}

// ---- DOMINION --------------------------------------------------------------------------

/** The time to a target's rep at its rate since the brain started (or since the install). */
function etaSay(target) {
  if (target.have >= target.need) {
    return "in hand";
  }
  if (!isNumber(target.perH)) {
    return "rate not measured yet";
  }
  if (target.perH > 0) {
    return `~${formatDuration(((target.need - target.have) / target.perH) * 3.6e6)} at ${formatNumber(target.perH)}/h`;
  }
  return "no rep coming in";
}

/** One joined faction: name, rep, and favor green where donations are open. */
function factionRow(labelWidth, entry) {
  const [faction, rep, favor, open] = entry;
  let favorText = DASH;
  if (isNumber(favor)) {
    favorText = formatNumber(favor, 0);
  }
  let favorColor = "disabled";
  let rowTip = `${faction}: under the donation favor`;
  if (open) {
    favorColor = "success";
    rowTip = `${faction}: donations open`;
  }
  const row = tableRowLine([String(faction).padEnd(labelWidth + 1), "primary"], [`${formatNumber(rep)} rep`.padEnd(14), "rep"], [`favor ${favorText}`, favorColor]);
  return withTip(row, rowTip);
}

/** REP PLAN (brain/view.js progressView). PLAN: each faction the brain works toward, the slot's first, its rep held / needed,
 * the time at the current rate and what the rep is for; with none, why. FACTIONS: every joined faction by rep, with its favor
 * green where donations are open. */
export function reputationCard(world, view) {
  const progress = blockOf(view, "progress");
  let targets = [];
  if (Array.isArray(progress.targets)) {
    targets = progress.targets;
  }
  let joined = [];
  if (Array.isArray(progress.joined)) {
    joined = [...progress.joined].sort((first, second) => second[1] - first[1]);
  }
  // one label width for every row (the widest faction), so the bars line up
  const targetWidths = targets.map((target) => String(target.faction).length);
  const joinedWidths = joined.map(([faction]) => String(faction).length);
  const labelWidth = Math.max(11, ...targetWidths, ...joinedWidths);
  const plan = [];
  targets.forEach((target, i) => {
    let fraction = null;
    if (target.need > 0) {
      fraction = target.have / target.need;
    }
    let color = "rep";
    let barTip = "the work slot works it";
    if (i) {
      color = "warning";
      barTip = "a sleeve works it";
    }
    const text = `${formatNumber(target.have)} / ${formatNumber(target.need)} · ${etaSay(target)}`;
    plan.push(barLine(
      String(target.faction).padEnd(labelWidth),
      fraction,
      color,
      text,
      barTip,
    ));
    plan.push(labelValueLine("  for", orElse(target.why, DASH), "disabled"));
  });
  if (!targets.length) {
    let reason = DASH;
    if (progress.rep && progress.rep.why) {
      reason = progress.rep.why;
    }
    plan.push(labelValueLine("no target", reason, "disabled"));
  }
  const factions = joined.map((entry) => factionRow(labelWidth, entry));
  let factionLines = factions;
  if (!factions.length) {
    factionLines = [makeLine(["no faction joined yet", "disabled"])];
  }
  const pages = [
    { key: "plan", label: "PLAN", lines: plan },
    { key: "factions", label: "FACTIONS", lines: factionLines },
  ];
  let summary = "no target";
  let status = "off";
  if (targets.length) {
    const first = targets[0];
    let plural = "";
    if (targets.length > 1) {
      plural = "s";
    }
    summary = `${first.faction}: ${formatNumber(Math.max(0, first.need - first.have))} owed · ${targets.length} target${plural}`;
    status = "ok";
  }
  return makeCard(
    "rep",
    "dominion",
    "REPUTATION :: COURTING THE FACTIONS",
    "REP PLAN",
    status,
    summary,
    plan,
    pages,
  );
}

/** The karma bar toward the next karma gate (a GANG card line). */
export function karmaLine(view) {
  const karma = blockOf(view, "money").karma;
  if (!isNumber(karma)) {
    return labelValueLine("karma", "unknown", "disabled");
  }
  const gate = nextKarmaGate(karma);
  if (gate) {
    return barLine(
      "karma",
      karma / gate.at,
      "combat",
      `${formatNumber(karma)} of ${formatNumber(gate.at, 0)} for ${gate.name}`,
    );
  }
  return barLine(
    "karma",
    1,
    "success",
    `${formatNumber(karma)}: every karma gate passed`,
  );
}
