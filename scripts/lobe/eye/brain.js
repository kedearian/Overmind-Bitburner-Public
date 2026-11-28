// lobe/eye/brain.js: the BRAIN card. Pages:
//   PLAN: the checklist step and its done test, the install state in full (wrapped), the work slot and the steps.
//   GOALS: the step's goals, have against need.
//   GATE: the road to the world daemon.
// Reads view.plan (brain/view.js planView), view.route and view.install. Every line fits DETAIL_PANE_WIDTH, so no page needs a
// scroll of its own. Pure, 0 GB.

import { formatMoney, formatNumber } from "/core/fmt.js";
import { DASH, isNumber, textOrDash } from "/lobe/eye/rows.js";
import { makeCard, makeLine, labelValueLine, tableRowLine, barLine, gateLines, installVerdictText, withTip } from "/lobe/eye/pages.js";
import { valueOrIfFalsy as orElse } from "/core/helpers.js";

export const DETAIL_PANE_WIDTH = 64; // the detail pane's columns (paint.js)

/** The text cut to maxWidth columns, with "…" at the end when it was cut. */
function cut(text, maxWidth = DETAIL_PANE_WIDTH) {
  if (String(text).length > maxWidth) {
    return `${String(text).slice(0, maxWidth - 1)}…`;
  }
  return String(text);
}

/** A " · " list as lines of at most maxWidth columns, nothing cut (a lone part past maxWidth is cut). */
function wrap(text, maxWidth) {
  const lines = [];
  for (const part of String(text).split(" · ")) {
    if (lines.length && `${lines[lines.length - 1]} · ${part}`.length <= maxWidth) {
      lines[lines.length - 1] = `${lines[lines.length - 1]} · ${part}`;
    } else {
      lines.push(cut(part, maxWidth));
    }
  }
  return lines;
}

/** A goal's figure: dollars as money, anything else as a whole number. */
function goalFigure(goal, value) {
  if (goal.unit === "$") {
    return formatMoney(value);
  }
  return formatNumber(value, 0);
}

/** A goal {what, have, need, done, unit}: one bar, have against need; a goal with a note prints the note in their place. */
function goalLine(goal) {
  let label = "▶ open";
  if (goal.done) {
    label = "✓ met";
  }
  let fraction = null;
  if (goal.done) {
    fraction = 1;
  } else if (isNumber(goal.have) && isNumber(goal.need) && goal.need > 0) {
    fraction = goal.have / goal.need;
  }
  let color = "warning";
  if (goal.done) {
    color = "success";
  }
  let detail = DASH;
  if (goal.note) {
    detail = goal.note;
  } else if (isNumber(goal.need)) {
    const have = goalFigure(goal, goal.have);
    const need = goalFigure(goal, goal.need);
    detail = `${have} / ${need}`;
  }
  return barLine(
    label,
    fraction,
    color,
    `${goal.what}: ${detail}`,
    goal.what
  );
}

function slotLines(slot) {
  if (!slot) {
    return [];
  }
  const lines = [];
  let nextText = "";
  if (slot.next) {
    nextText = ` · next: ${slot.next}`;
  }
  const workLines = wrap(`${slot.doing}${nextText}`, DETAIL_PANE_WIDTH - 12);
  for (let i = 0; i < workLines.length; i++) {
    let label = "work slot";
    if (i) {
      label = "";
    }
    let color = "primary";
    if (slot.doing === "idle" && !i) {
      color = "disabled";
    }
    lines.push(labelValueLine(label, workLines[i], color));
  }
  let screenColor = "primary";
  if (slot.screen === "idle") {
    screenColor = "disabled";
  }
  lines.push(labelValueLine("screen", cut(textOrDash(slot.screen), DETAIL_PANE_WIDTH - 12), screenColor));
  let infilText = "nothing";
  if (slot.infil) {
    if (slot.infil === "off") {
      infilText = "nothing: INFIL is off";
    } else {
      infilText = slot.infil;
    }
  }
  let infilColor = "disabled";
  if (slot.infil && slot.infil !== "off") {
    infilColor = "primary";
  }
  lines.push(labelValueLine("infil asks", cut(infilText, DETAIL_PANE_WIDTH - 12), infilColor));
  let backoffs = [];
  if (Array.isArray(slot.backoff)) {
    backoffs = slot.backoff;
  }
  for (const backoff of backoffs) {
    lines.push(labelValueLine("backoff", cut(backoff, DETAIL_PANE_WIDTH - 12), "warning"));
  }
  if (slot.casinoOff) {
    lines.push(labelValueLine("casino", "off: its trips failed this install", "warning"));
  }
  return lines;
}

/** One checklist row: a mark (▸ now, ✓ done) and the step's name. */
function stepRow(step, plan) {
  let mark = "  ";
  if (step.name === plan.step) {
    mark = "▸ ";
  } else if (step.done) {
    mark = "✓ ";
  }
  let markColor = "disabled";
  if (step.done) {
    markColor = "success";
  }
  let nameColor = "primary";
  if (step.name === plan.step) {
    nameColor = "primarylight";
  }
  return tableRowLine([mark, markColor], [String(step.name), nameColor]);
}

export function brainCard(world, view) {
  const route = orElse(view.route, {});
  const install = orElse(view.install, {});
  const plan = orElse(view.plan, null);
  let steps = [];
  if (plan && plan.steps) {
    steps = plan.steps;
  }
  const done = steps.filter((step) => step.done).length;
  // ---- PLAN
  let stepName = "no step";
  if (plan) {
    stepName = plan.step;
  }
  let forcedText = "";
  if (route.forced) {
    forcedText = " (forced)";
  }
  const heroParts = [
    [`${stepName}`, "primarylight"],
    [` on the ${orElse(route.route, "?")} route${forcedText}`, "hack"],
    [` · ${done}/${steps.length} steps`, "info"],
  ];
  const planLines = [{ spans: heroParts, tip: "the checklist step, the route and the steps done", hero: true }];
  let doneTest = DASH;
  if (plan && plan.test) {
    doneTest = plan.test;
  }
  planLines.push(labelValueLine("done when", cut(doneTest, DETAIL_PANE_WIDTH - 12), "disabled"));
  // why no install, whole (the next buy, the reserve and the holds are the MONEY card's)
  const installLines = wrap(`${orElse(install.act, DASH)}: ${installVerdictText(install)}`, DETAIL_PANE_WIDTH - 12);
  for (let i = 0; i < installLines.length; i++) {
    let label = "install";
    if (i) {
      label = "";
    }
    let color = "primary";
    if (install.act === "now") {
      color = "success";
    }
    planLines.push(withTip(labelValueLine(label, installLines[i], color), installVerdictText(install)));
  }
  // the work slot, the screen and infiltration (brain/view.js slotView); a job in backoff and the casino off only when so
  planLines.push(...slotLines(view.slot));
  for (const step of steps) {
    planLines.push(stepRow(step, plan));
  }
  if (!plan) {
    planLines.push(makeLine(["the brain has published no checklist yet", "disabled"]));
  }
  // ---- GOALS
  let goals = [];
  if (plan && plan.goals) {
    goals = plan.goals;
  }
  let goalLines;
  if (goals.length) {
    goalLines = goals.map((goal) => goalLine(goal));
  } else {
    let emptyText = "no plan, no goals";
    if (plan) {
      emptyText = "no goal open: the step waits on its done test";
    }
    goalLines = [makeLine([emptyText, "disabled"])];
  }
  // ---- GATE
  const gate = gateLines(world, view);
  let gateLabel = "GATE";
  if (gate.open) {
    gateLabel = "GATE (OPEN)";
  }
  const pages = [
    { key: "plan", label: "PLAN", lines: planLines },
    { key: "goals", label: "GOALS", lines: goalLines },
    { key: "gate", label: gateLabel, lines: gate.lines },
  ];
  let status = "ok";
  if (!plan || !route.route) {
    status = "warn";
  }
  let summary;
  if (gate.open) {
    summary = "READY to win";
  } else {
    let stepText = "";
    if (plan) {
      stepText = `${plan.step} · ${done}/${steps.length} · `;
    }
    let goalsText = "";
    if (goals.length) {
      goalsText = ` · ${goals.length} goals`;
    }
    summary = `${stepText}${orElse(route.route, "no route")}${goalsText}`;
  }
  return makeCard(
    "brain",
    "overview",
    "OVERMIND :: THE BRAIN",
    "BRAIN",
    status,
    summary,
    planLines,
    pages
  );
}
