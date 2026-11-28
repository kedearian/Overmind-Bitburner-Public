// lobe/eye/corp.js: the CORP card's supply and answers, and its INDUSTRY tab: one sub-tab per division,
// all from the corp lobe's report. Pure data, 0 GB.

import { formatMoney, formatNumber, formatPercent } from "/core/fmt.js";
import { shortDuration, isNumber, DASH } from "/lobe/eye/rows.js";
import { makeLine, labelValueLine, withTip } from "/lobe/eye/pages.js";

/** A number formatted, or a dash when it is not a finite number. */
function numberOrDash(value, format) {
  if (isNumber(value)) {
    return format(value);
  }
  return DASH;
}

function wholeNumber(value) {
  return formatNumber(value, 0);
}

function oneDecimal(value) {
  return formatNumber(value, 1);
}

/**
 * What the company can hand out (the lobe's supply) and its answer to each of the brain's requests: granted, or
 * refused with its reason and the hours until it expects to grant; the bribe budget only over the bribe bar.
 */
export function corpSupplyLines(supply, answers, corpInfo = {}) {
  let supplyBlock = supply;
  if (!supplyBlock) {
    supplyBlock = {};
  }
  let dividend = supplyBlock.dividend;
  if (!dividend) {
    dividend = null;
  }
  const lines = [];
  if (dividend) {
    let payText;
    let payColor;
    if (dividend.rate > 0) {
      payText = `${formatPercent(dividend.rate, 1)} · ${formatMoney(dividend.perH)}/h to us`;
      payColor = "money";
    } else {
      let why = dividend.why;
      if (!why) {
        why = DASH;
      }
      payText = `nothing · ${why}`;
      payColor = "disabled";
    }
    lines.push(withTip(labelValueLine("can pay", payText, payColor), "the dividend the company can pay without stalling its committed path"));
  }
  if (supplyBlock.sway && corpInfo.bribeOpen) {
    const budgetLine = labelValueLine("bribe budget (next pass)", formatMoney(supplyBlock.sway.amount), "rep");
    lines.push(withTip(budgetLine, "corp funds over the reserve: the next pass's budget, which a bribe is paid from at $1b a reputation point"));
  } else if (supplyBlock.sway) {
    lines.push(labelValueLine("bribes", `open at ${formatMoney(100e12)} valuation · now ${numberOrDash(corpInfo.valuation, formatMoney)}`, "disabled"));
  }
  let answerList = [];
  if (Array.isArray(answers)) {
    answerList = answers;
  }
  for (const answer of answerList) {
    if (!answer || !answer.id) {
      continue;
    }
    let why = answer.why;
    if (why === null || why === undefined) {
      why = DASH;
    }
    let text;
    let color;
    if (answer.granted) {
      text = `granted · ${why}`;
      color = "success";
    } else {
      let grantText = "";
      if (isNumber(answer.hours)) {
        grantText = ` · grant in ${shortDuration(answer.hours * 3600)}`;
      }
      text = `refused · ${why}${grantText}`;
      color = "warning";
    }
    lines.push(labelValueLine(answer.id, text, color));
  }
  return lines;
}

/** The first three letters of a city: "Sector-12" -> "Sec": six cities stay one column. */
function shortCity(city) {
  let name = city;
  if (!name) {
    name = "";
  }
  return String(name).slice(0, 3);
}

/** One division's lines: money, research, market, products, then each city's office and warehouse. */
export function divisionLines(division) {
  let revenue = division.revenuePerS;
  if (!revenue) {
    revenue = 0;
  }
  let expenses = division.expensesPerS;
  if (!expenses) {
    expenses = 0;
  }
  const profit = revenue - expenses;
  let industry = division.industry;
  if (!industry) {
    industry = DASH;
  }
  let profitColor = "money";
  if (profit < 0) {
    profitColor = "error";
  }
  const profitText = `${formatMoney(profit)}/s (in ${formatMoney(division.revenuePerS)}/s, out ${formatMoney(division.expensesPerS)}/s)`;
  let taText = "";
  if (division.hasMarketTaTwo) {
    taText = " · Market-TA.II";
  }
  const awareness = numberOrDash(division.awareness, wholeNumber);
  const popularity = numberOrDash(division.popularity, wholeNumber);
  const adverts = numberOrDash(division.adverts, String);
  let boostText = "not filled this round";
  let boostColor = "warning";
  if (division.boosted) {
    boostText = "filled this round";
    boostColor = "success";
  }
  const lines = [
    labelValueLine("industry", `${industry} · ${numberOrDash(division.cities, String)} of 6 cities`, "primary"),
    withTip(labelValueLine("profit", profitText, profitColor), "last cycle's revenue less its expenses: salaries and every material bought"),
    labelValueLine("research", `${numberOrDash(division.researchHeld, wholeNumber)} RP${taText}`, "info"),
    labelValueLine("market", `awareness ${awareness} · popularity ${popularity} · ${adverts} adverts`, "cha"),
    withTip(labelValueLine("boosts", boostText, boostColor), "boost materials (the round's setup) bought in every city"),
  ];
  let products = [];
  if (Array.isArray(division.productRows)) {
    products = division.productRows;
  }
  if (division.maxProducts > 0) {
    let finished = division.finished;
    if (!finished) {
      finished = 0;
    }
    lines.push(labelValueLine("products", `${finished} done of ${products.length} · room for ${division.maxProducts}`, "primary"));
  }
  for (const [name, progress, rating, stored] of products) {
    const nameSpan = ["  " + String(name).padEnd(16), "primary"];
    if (progress >= 100) {
      lines.push(makeLine(nameSpan, [`rating ${formatNumber(rating, 0)}`, "success"], [`  ${formatNumber(stored, 0)} stored`, "disabled"]));
    } else {
      lines.push(makeLine(nameSpan, [`in design ${formatPercent(progress / 100, 0)}`, "warning"]));
    }
  }
  let sites = [];
  if (Array.isArray(division.sites)) {
    sites = division.sites;
  }
  for (const [city, employees, size, morale, energy, used, room] of sites) {
    let full = null;
    if (isNumber(used) && room > 0) {
      full = used / room;
    }
    const staffText = `staff ${numberOrDash(employees, String)}/${numberOrDash(size, String)}`;
    const moodText = `mor ${numberOrDash(morale, wholeNumber)} en ${numberOrDash(energy, wholeNumber)}`;
    let moodColor = "success";
    if (isNumber(morale) && morale < 90) {
      moodColor = "warning";
    }
    let storeText = DASH;
    if (full !== null) {
      storeText = formatPercent(full, 0);
    }
    let storeColor = "primary";
    if (full !== null && full > 0.9) {
      storeColor = "error";
    }
    const siteLine = makeLine(
      [`  ${shortCity(city)} `, "disabled"],
      [staffText.padEnd(13), "primary"],
      [moodText.padEnd(15), moodColor],
      [`store ${storeText}`, storeColor],
    );
    const employeeText = `${numberOrDash(employees, String)} of ${numberOrDash(size, String)} employees`;
    const moraleText = `morale ${numberOrDash(morale, oneDecimal)}, energy ${numberOrDash(energy, oneDecimal)}`;
    const warehouseText = `warehouse ${numberOrDash(used, wholeNumber)} of ${numberOrDash(room, wholeNumber)}`;
    lines.push(withTip(siteLine, `${city}: ${employeeText}, ${moraleText}, ${warehouseText}`));
  }
  return lines;
}

/** The INDUSTRY page: a sub-tab per division, named by division (industry in the tooltip line); `null` before the lobe's
 * first report with the corp in it (a lobe restart, a pad wait). */
export function industryPage(divisions) {
  let namedDivisions = [];
  if (Array.isArray(divisions)) {
    namedDivisions = divisions.filter((division) => division && division.name);
  }
  if (!namedDivisions.length) {
    let waitText = "waiting for the corporation's first report";
    if (divisions) {
      waitText = "no division yet";
    }
    return { key: "industry", label: "INDUSTRY", lines: [makeLine([waitText, "disabled"])] };
  }
  return {
    key: "industry",
    label: "INDUSTRY",
    lines: [],
    subs: namedDivisions.map((division) => ({ key: division.name, label: division.name, lines: divisionLines(division) })),
  };
}
