// lobe/eye/frame.js: WORLD body -> the whole Eye frame (bar, header chips, NEXT STEP, groups
// of cards). Pure, 0 GB.
// rows.js (HUD chips) and pages.js (cards) do not import each other; this file joins them, so the imports have no
// cycle for the game's module loader.
// Gotchas: every card builder runs inside runGuarded(). A throw gives one red fault card and a line in `faults`, and the
// rest of the frame still draws.

import { formatMoney } from "/core/fmt.js";
import { shortDuration, compactGb, runGuarded, hudRows, setTimeZone, DASH } from "/lobe/eye/rows.js";
import { PAGE_CARD_BUILDERS, GROUPS, DOT_COLORS, makeLine, nextStep } from "/lobe/eye/pages.js";
import { SYSTEM_CARD_BUILDERS } from "/lobe/eye/systems.js";
import { brainCard } from "/lobe/eye/brain.js";
import { featBanner, swarmTagline } from "/lobe/eye/theme.js";

/** The world's view block, or an empty object. */
function viewOf(world) {
  if (world && world.view) {
    return world.view;
  }
  return {};
}

/** The value, or a dash when it is null or undefined. */
function orDash(value) {
  if (value === null || value === undefined) {
    return DASH;
  }
  return value;
}

/** Header chips row 1 (money · income · hack · home); row 2 is the HUD. */
export function headerChips(world) {
  const view = viewOf(world);
  let moneyBlock = {};
  if (view.money && typeof view.money === "object") {
    moneyBlock = view.money;
  }
  let hosts = [];
  if (view.ram && Array.isArray(view.ram.hosts)) {
    hosts = view.ram.hosts;
  }
  let home = hosts.find((host) => host && host.host === "home");
  if (!home) {
    home = null;
  }
  let cashText;
  if (moneyBlock.cash === null || moneyBlock.cash === undefined) {
    cashText = DASH;
  } else {
    cashText = formatMoney(moneyBlock.cash);
  }
  const moneyChip = {
    label: "money",
    value: cashText,
    color: "money",
    title: `cash ${formatMoney(moneyBlock.cash)} · bank ${formatMoney(moneyBlock.bank)} (cash + the stock book)`,
  };
  let incomeText = "not measured";
  if (typeof moneyBlock.runPerS === "number") {
    incomeText = `${formatMoney(moneyBlock.runPerS)}/s`;
  }
  const incomeChip = {
    label: "income",
    value: incomeText,
    color: "money",
    title: "the brain's income: the money landed over 5 minutes, every earner",
  };
  const hackChip = {
    label: "hack",
    value: orDash(moneyBlock.hackLevel),
    color: "hack",
    title: "hacking level",
  };
  let memoryText = DASH;
  if (home) {
    memoryText = `${compactGb(home.freeGb)}/${compactGb(home.maxGb)}`;
  }
  const memoryChip = {
    label: "core mem",
    value: memoryText,
    color: "primary",
    title: "the core (home): RAM free / total",
  };
  const coresChip = {
    label: "cores",
    value: orDash(moneyBlock.homeCores),
    color: "primary",
    title: "home cores: grow and weaken threads on home are 1 + (cores-1)/16 stronger",
  };
  return [moneyChip, incomeChip, hackChip, memoryChip, coresChip];
}

/** The red card that stands in for a card builder that threw. */
function faultCard(builder, faults) {
  return {
    key: builder.name,
    group: "swarm",
    title: `FAULT :: ${builder.name}`,
    short: builder.name,
    status: "error",
    summary: "threw",
    lines: [makeLine([`[eye] ${builder.name} threw: ${faults[faults.length - 1]}`, "error"])],
  };
}

/**
 * The frame from a WORLD body (null = nothing published). opts: {now, worldAt, configuration}.
 * Returns {stale, bar, hud, chips, title, next, winReady, banner, cards, groups, need, faults}.
 */
export function buildFrame(world, opts = {}) {
  // every time shown in the configuration's zone (US Central by default)
  let zone = "America/Chicago";
  if (opts.configuration && opts.configuration.timeZone) {
    zone = opts.configuration.timeZone;
  }
  setTimeZone(zone);
  let cfg = {};
  if (opts.configuration) {
    cfg = opts.configuration;
  }
  let now = opts.now;
  if (now === null || now === undefined) {
    now = Date.now();
  }
  const faults = [];
  let staleLimitMs = 30000;
  if (cfg.worldStaleMs) {
    staleLimitMs = cfg.worldStaleMs;
  }
  let stale = false;
  if (!world || !opts.worldAt || now - opts.worldAt > staleLimitMs) {
    stale = true;
  }
  const hud = hudRows(world, faults, now);
  let age = DASH;
  if (opts.worldAt) {
    age = shortDuration((now - opts.worldAt) / 1000);
  }
  let absentText = "";
  if (stale) {
    absentText = `BRAIN ABSENT ${age} · `;
  }
  const hudTexts = hud.map((row) => `${row.label} ${row.value}`);
  const bar = `${absentText}${hudTexts.join(" · ")}`;
  const view = viewOf(world);
  const staleMs = 15000;
  // a system builder returns false for an absent system (no card); a throw (null) is a fault card
  const builders = [brainCard, ...PAGE_CARD_BUILDERS, ...SYSTEM_CARD_BUILDERS];
  const cards = [];
  for (const builder of builders) {
    let result = runGuarded(builder.name, () => {
      return builder(
        world,
        view,
        now,
        staleMs
      );
    }, faults);
    if (result === null || result === undefined) {
      result = faultCard(builder, faults);
    }
    if (result) {
      cards.push(result);
    }
  }
  const groups = GROUPS.map((group) => ({ ...group, cards: cards.filter((card) => card.group === group.key) }));
  const need = cards.filter((card) => card.group !== "overview" && (card.status === "warn" || card.status === "error")).length;
  let chips = runGuarded("headerChips", () => headerChips(world), faults);
  if (!chips) {
    chips = [];
  }
  let next = runGuarded("nextStep", () => nextStep(world, view), faults);
  if (!next) {
    next = { main: "the next step threw", sub: "eye", color: "error" };
  }
  if (stale) {
    let worldText = "no WORLD yet";
    if (world) {
      worldText = `WORLD ${age} old`;
    }
    next.main = `${worldText}: waiting for the brain (run os-brain.js)`;
  }
  const winReady = Boolean(view.install && view.install.gate && view.install.gate.open);
  // a big moment flashes for a minute
  let banner = runGuarded("featBanner", () => featBanner(view, now), faults);
  if (!banner) {
    banner = null;
  }
  let nodeName = "waiting";
  if (world && world.node) {
    nodeName = world.node;
  }
  const title = `OVERMIND :: EYE :: BITNODE ${nodeName}`;
  let clockBlock = {};
  if (view.clock && typeof view.clock === "object") {
    clockBlock = view.clock;
  }
  const tagline = swarmTagline(now, clockBlock.sinceInstall);
  // an open gate: the callout and WIN say it
  let progress = null;
  if (!winReady) {
    let plan = {};
    if (view.plan) {
      plan = view.plan;
    }
    progress = runGuarded("progress", () => nodeProgress(plan), faults);
    if (!progress) {
      progress = null;
    }
  }
  return {
    stale,
    bar,
    hud,
    chips,
    title,
    tagline,
    progress,
    next,
    winReady,
    banner,
    cards,
    groups,
    need,
    faults,
  };
}

/** The node strip under the title: {fillFraction, text, title} off the checklist (view.plan: steps done of total, the step); null with no checklist. */
export function nodeProgress(plan) {
  if (!Array.isArray(plan.steps) || !plan.steps.length) {
    return null;
  }
  const done = plan.steps.filter((step) => step.done).length;
  let test = "?";
  if (plan.test) {
    test = plan.test;
  }
  return {
    fillFraction: done / plan.steps.length,
    text: `${done}/${plan.steps.length} steps · ${plan.step}`,
    title: `the checklist: ${done} of ${plan.steps.length} steps done, now ${plan.step} (${test})`,
  };
}

/** Status -> theme colour key of the dot. */
export function dotColor(status) {
  if (DOT_COLORS[status]) {
    return DOT_COLORS[status];
  }
  return "disabled";
}
