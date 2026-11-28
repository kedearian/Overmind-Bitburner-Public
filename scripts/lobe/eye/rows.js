// lobe/eye/rows.js: WORLD body -> the five HUD chips, lobe rows and RAM helpers. Pure, 0 GB.
// The Eye prints only what the brain published and runs no planner; every figure comes from WORLD `view`.
// Rows: win/beat/install/income/karma, clock, compactGb, ramSplit, the install hold; fed from `view`.
// Gotchas: missing = unknown, printed "—", never 0. Every builder runs inside runGuarded(), so a
// throw becomes one red fault row, never a blank Eye. Never name a local `share`/`hack`.

import { formatMoney, formatNumber } from "/core/fmt.js";
import { isFiniteNumber as isNumber } from "/core/helpers.js";
export { isNumber };

/** The widest text, in characters, the overview's narrow columns carry. */
export const COLUMN_WIDTHS = { label: 9, value: 10, note: 8 };
/** Karma gates (Faction requirements): first one below the current karma is the next want. */
export const KARMA_GATES = [
  { at: -9, name: "Slum Snakes" }, { at: -18, name: "Tetrads" }, { at: -45, name: "The Dark Army" },
  { at: -90, name: "The Syndicate" },
];

/** The next karma gate below karma. The gang's -54,000 is not listed: a gang forms on BN2 only, at any karma. */
export function nextKarmaGate(karma) {
  const gate = KARMA_GATES.find((entry) => karma > entry.at);
  if (gate) {
    return gate;
  }
  return null;
}

const SHORT_ROUTE = {
  factions: "factions",
  gang: "gang",
  labyrinth: "maze",
  hacknet: "hacknet",
  bladeburner: "blade",
};
export const DASH = "—";

/**
 * The Eye's clock zone (cfg timeZone, set by buildFrame each frame): times are shown there, the
 * brain's logs stay UTC. formatLocalTime(ms) -> "10-10 02:56:12 CDT"; localizeLeadingTime turns a log line's
 * leading ISO time into it. A bad zone falls back to the browser's own.
 */
let currentZone = null;
let zoneFormatter = null;
export function setTimeZone(timeZone) {
  if (timeZone === currentZone) {
    return;
  }
  currentZone = timeZone;
  let zoneOption = timeZone;
  if (!zoneOption) {
    zoneOption = undefined;
  }
  try {
    zoneFormatter = new Intl.DateTimeFormat("en-US", {
      timeZone: zoneOption,
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
      timeZoneName: "short",
    });
  } catch {
    zoneFormatter = null;
  }
}

export function formatLocalTime(ms, seconds = true) {
  if (typeof ms !== "number" || !Number.isFinite(ms)) {
    return "?";
  }
  if (!zoneFormatter) {
    let zone = currentZone;
    if (!zone) {
      zone = "America/Chicago";
    }
    setTimeZone(zone);
  }
  if (!zoneFormatter) {
    let length = 5;
    if (seconds) {
      length = 8;
    }
    return new Date(ms).toTimeString().slice(0, length);
  }
  const dateParts = zoneFormatter.formatToParts(new Date(ms));
  const parts = Object.fromEntries(dateParts.map((part) => [part.type, part.value]));
  let secondText = "";
  if (seconds) {
    secondText = `:${parts.second}`;
  }
  return `${parts.month}-${parts.day} ${parts.hour}:${parts.minute}${secondText} ${parts.timeZoneName}`;
}

export function localizeLeadingTime(line) {
  const text = String(line);
  const match = text.match(/^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z)( .*)?$/);
  let time = NaN;
  if (match) {
    time = Date.parse(match[1]);
  }
  if (!Number.isFinite(time)) {
    return text;
  }
  let rest = match[2];
  if (!rest) {
    rest = "";
  }
  return `${formatLocalTime(time)}${rest}`;
}

/** A duration in at most two units: 45s, 12m, 3h 05m, 2d 4h. */
export function shortDuration(seconds) {
  const totalSeconds = Number(seconds);
  if (seconds === null || seconds === undefined || !Number.isFinite(totalSeconds) || totalSeconds < 0) {
    return DASH;
  }
  if (totalSeconds < 60) {
    return `${Math.round(totalSeconds)}s`;
  }
  const minutes = Math.floor(totalSeconds / 60) % 60;
  const hours = Math.floor(totalSeconds / 3600) % 24;
  const days = Math.floor(totalSeconds / 86400);
  if (days > 0) {
    return `${days}d ${hours}h`;
  }
  if (hours > 0) {
    return `${hours}h ${String(minutes).padStart(2, "0")}m`;
  }
  return `${minutes}m`;
}

/** Cap one field (a HUD chip) at `width` characters; a cut ends in "~". Card lines are never cut. */
export function fitWidth(text, width = 10) {
  let value = text;
  if (value === null || value === undefined) {
    value = "";
  }
  const fullText = String(value);
  const chars = [...fullText];
  if (chars.length <= width) {
    return fullText;
  }
  return `${chars.slice(0, Math.max(1, width - 1)).join("")}~`;
}

/** What KILL INSTALL can do for a running sequence (os-brain.js killInstall). */
export function killInstallNote(sequence) {
  if (sequence.kind === "breach") {
    return "KILL INSTALL cannot stop a breach";
  }
  if (sequence.stage === "press") {
    return "KILL INSTALL stops it only while HANDS holds the press";
  }
  return "KILL INSTALL stops it before the press, or at the press while HANDS holds it";
}

/** One value of a why: an object as JSON, anything else as it is. */
function whyValue(value) {
  if (value && typeof value === "object") {
    return JSON.stringify(value);
  }
  return value;
}

/** A why as text: {k: v} -> "k=v k=v", a string as is, nothing -> "". */
export function whyText(why) {
  if (why === null || why === undefined) {
    return "";
  }
  if (typeof why !== "object") {
    return String(why);
  }
  const pairs = Object.entries(why).map(([key, value]) => `${key}=${whyValue(value)}`);
  return pairs.join(" ");
}

/** A value as text, a dash when it is null or undefined; format formats a present value. */
export function textOrDash(value, format) {
  if (value === null || value === undefined) {
    return DASH;
  }
  if (format) {
    return format(value);
  }
  return String(value);
}

/** A camelCase key in lower-case words: "noPayback" -> "no payback". */
export function keyInWords(key) {
  return String(key).replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase();
}

/** One block of the world's view, or null when it is missing or not an object. */
function viewBlock(world, name) {
  if (!world) {
    return null;
  }
  if (!world.view) {
    return null;
  }
  const block = world.view[name];
  if (!block) {
    return null;
  }
  if (typeof block !== "object") {
    return null;
  }
  return block;
}

function makeRow(label, value, note, color, title) {
  return {
    label,
    value,
    note,
    color,
    title,
  };
}

/** Whether the node can be ended now, and on which route it is being played. */
export function winRow(world) {
  const install = viewBlock(world, "install");
  let route = viewBlock(world, "route");
  if (!route) {
    route = {};
  }
  let gate = null;
  if (install && install.gate) {
    gate = install.gate;
  }
  if (!gate) {
    return makeRow(
      "win",
      DASH,
      "",
      "disabled",
      "the brain has published no win gate yet"
    );
  }
  if (gate.open) {
    const auto = world.mode === "full-auto";
    let note = "ask";
    let color = "warning";
    let howText = "Gated: press WIN to breach now.";
    if (auto) {
      note = "go";
      color = "success";
      howText = "Full-auto: the brain starts the breach.";
    }
    return makeRow(
      "win",
      "READY",
      note,
      color,
      `the destroy gate is open. ${howText}`
    );
  }
  let routeName = DASH;
  if (route.route) {
    routeName = SHORT_ROUTE[route.route];
    if (!routeName) {
      routeName = route.route;
    }
  }
  let note = "";
  if (route.forced) {
    note = "forced";
  }
  let color = "disabled";
  if (route.route) {
    color = "hack";
  }
  let routeText = route.route;
  if (!routeText) {
    routeText = "unknown";
  }
  let doorText = route.door;
  if (!doorText) {
    doorText = "unknown";
  }
  let shutText = whyText(gate.why);
  if (!shutText) {
    shutText = "unknown";
  }
  return makeRow(
    "win",
    routeName,
    note,
    color,
    `route ${routeText}, door ${doorText}; gate shut: ${shutText}.`
  );
}


/** The checklist: steps done of total and the current step (view.plan). */
export function beatRow(world) {
  const plan = viewBlock(world, "plan");
  const install = viewBlock(world, "install");
  let gate = null;
  if (install) {
    gate = install.gate;
  }
  if (gate && gate.open) {
    return makeRow(
      "beat",
      "now",
      "",
      "success",
      "the node can be ended now"
    );
  }
  if (!plan || !Array.isArray(plan.steps)) {
    return makeRow(
      "beat",
      DASH,
      "",
      "disabled",
      "no checklist published yet"
    );
  }
  const done = plan.steps.filter((step) => step.done).length;
  let testText = plan.test;
  if (!testText) {
    testText = "?";
  }
  const title = `${done} of ${plan.steps.length} steps done; now ${plan.step}: ${testText}`;
  const baseRow = makeRow(
    "beat",
    `${done}/${plan.steps.length}`,
    fitWidth(plan.step, COLUMN_WIDTHS.note),
    "info",
    title
  );
  return { ...baseRow, sub: plan.step };
}

/** The install verdict, or the time since the last install. */
export function installRow(world, now = Date.now()) {
  const install = viewBlock(world, "install");
  let clockBlock = viewBlock(world, "clock");
  if (!clockBlock) {
    clockBlock = {};
  }
  if (!install) {
    return makeRow(
      "installed",
      DASH,
      "",
      "disabled",
      "no install verdict published yet"
    );
  }
  let sequence = install.sequence;
  if (!sequence) {
    sequence = {};
  }
  if (sequence.kind && sequence.stage && sequence.stage !== "run") {
    let label = "install";
    if (sequence.kind === "breach") {
      label = "breach";
    }
    let sinceSeconds = null;
    if (isNumber(sequence.since) && sequence.since > 0) {
      sinceSeconds = (now - sequence.since) / 1000;
    }
    let trigger = install.trigger;
    if (!trigger) {
      trigger = "?";
    }
    const title = `${sequence.kind} sequence at ${sequence.stage} since ${shortDuration(sinceSeconds)}; trigger ${trigger}. ${killInstallNote(sequence)}.`;
    return makeRow(
      label,
      fitWidth(sequence.stage, COLUMN_WIDTHS.value),
      "",
      "error",
      title
    );
  }
  if (install.act === "now") {
    return makeRow(
      "install",
      "due",
      "",
      "success",
      `install now: ${whyText(install.why)}`
    );
  }
  if (!isNumber(clockBlock.sinceInstall)) {
    return makeRow(
      "installed",
      DASH,
      "",
      "disabled",
      "time since the last install is unknown"
    );
  }
  let keepText = whyText(install.why);
  if (!keepText) {
    keepText = "no verdict yet";
  }
  return makeRow(
    "installed",
    shortDuration(clockBlock.sinceInstall * 3600),
    "ago",
    "primary",
    `keep: ${keepText}`
  );
}

/** The brain's income (brain/rules.js incomeOf: the money landed over 5 minutes, every earner); null is not measured. */
export function incomeRow(world) {
  const moneyBlock = viewBlock(world, "money");
  let rate = null;
  if (moneyBlock && isNumber(moneyBlock.runPerS)) {
    rate = moneyBlock.runPerS;
  }
  if (rate === null) {
    return makeRow(
      "income",
      DASH,
      "/s",
      "disabled",
      "not measured: no 5 minutes of landed money yet"
    );
  }
  let color = "disabled";
  if (rate > 0) {
    color = "money";
  }
  return makeRow(
    "income",
    formatMoney(rate),
    "/s",
    color,
    `${formatMoney(rate)} a second, ${formatMoney(rate * 3600)} an hour, every earner`
  );
}

/** Karma against the next gate below it. */
export function karmaRow(world) {
  const moneyBlock = viewBlock(world, "money");
  if (!moneyBlock || !isNumber(moneyBlock.karma)) {
    return makeRow(
      "karma",
      DASH,
      "",
      "disabled",
      "karma unknown"
    );
  }
  const karma = moneyBlock.karma;
  const gate = nextKarmaGate(karma);
  let digits = 1;
  if (Math.abs(karma) < 1000) {
    digits = 0;
  }
  const value = formatNumber(karma, digits);
  let note = "";
  let color = "success";
  let title;
  if (gate) {
    note = formatNumber(gate.at, 0);
    color = "combat";
    title = `${formatNumber(karma)} of the ${formatNumber(gate.at, 0)} that ${gate.name} wants`;
  } else {
    title = `${formatNumber(karma)}, every karma gate passed`;
  }
  const karmaLine = makeRow(
    "karma",
    value,
    note,
    color,
    title
  );
  // the open Eye's tile: a meter toward the gate and who wants it (the folded bar keeps value + note)
  if (gate) {
    return {
      ...karmaLine,
      meter: Math.max(0, Math.min(1, karma / gate.at)),
      sub: `of ${formatNumber(gate.at, 0)} · ${gate.name}`,
    };
  }
  return { ...karmaLine, meter: 1, sub: "every gate passed" };
}

/** The five HUD rows, in order. */
export function hudRows(world, faults = [], now = Date.now()) {
  const builders = [winRow, beatRow, installRow, incomeRow, karmaRow];
  return builders.map((builder) => runGuarded(
    builder.name,
    () => builder(world, now),
    faults,
    true
  ));
}

/** One generic lobe row: name, state, host, mode, why. Stale when st says so or `at` is old. */
export function lobeRow(name, lobe, now, staleMs) {
  if (!lobe) {
    return {
      text: `${name} ?`,
      parts: [`${name} ?`],
      color: "disabled",
      title: "no row",
    };
  }
  const old = isNumber(lobe.at) && lobe.at > 0 && now - lobe.at > staleMs;
  let state;
  if (old && lobe.lobeStatus === "up") {
    state = "stale";
  } else if (lobe.lobeStatus) {
    state = lobe.lobeStatus;
  } else {
    state = "?";
  }
  // stopped = the brain stood it down on purpose (no fault); absent/dead = it fell over
  // an on-demand lobe (the screen family) absent or stopped is idle by design: the screen lobe takes its jobs
  const idle = lobe.onDemand === true && (state === "absent" || state === "stopped" || state === "dead");
  let color;
  if (state === "up") {
    color = "success";
  } else if (state === "starting") {
    color = "info";
  } else if (state === "stale") {
    color = "warning";
  } else if (state === "stopped" || idle) {
    color = "disabled";
  } else {
    color = "error";
  }
  let age = DASH;
  if (isNumber(lobe.at) && lobe.at > 0) {
    age = shortDuration((now - lobe.at) / 1000);
  }
  // orderChangesPerMinute: new orders this minute (brain/lobes.js view); a calm lobe shows none, a churning one shows the count
  let churn = "";
  if (isNumber(lobe.orderChangesPerMinute) && lobe.orderChangesPerMinute > 0) {
    churn = `ov ${lobe.orderChangesPerMinute}/min `;
  }
  let host = lobe.host;
  if (!host) {
    host = DASH;
  }
  let mode = lobe.mode;
  if (!mode) {
    mode = DASH;
  }
  let doing = lobe.doing;
  if (!doing) {
    doing = lobe.why;
  }
  if (!doing) {
    doing = "";
  }
  // parts: the table cells (name, state, host, mode, what it does); text is their join
  const parts = [name.padEnd(7), state.padEnd(9), String(host).padEnd(11), String(mode).padEnd(8), `${churn}${doing}`];
  let pid = lobe.pid;
  if (!pid) {
    pid = DASH;
  }
  let orders = DASH;
  if (isNumber(lobe.orderChangesPerMinute)) {
    orders = lobe.orderChangesPerMinute;
  }
  let whyPart = "";
  if (lobe.doing) {
    let why = lobe.why;
    if (!why) {
      why = "";
    }
    whyPart = ` · ${why}`;
  }
  return {
    text: parts.join(""),
    parts,
    color,
    title: `${name}: ${state}, pid ${pid}, last word ${age} ago, ${orders} orders/min${whyPart}`,
  };
}

/** Gigabytes in about four characters: 812G, 1.2T, 96T, 18.0P; a dash when unknown. */
export function compactGb(gbIn) {
  if (!isNumber(gbIn)) {
    return DASH;
  }
  const gb = Math.max(0, gbIn);
  if (gb >= 1024 * 1024) {
    return `${(gb / (1024 * 1024)).toFixed(1)}P`;
  }
  if (gb >= 1024) {
    let digits = 1;
    if (gb >= 10240) {
      digits = 0;
    }
    return `${(gb / 1024).toFixed(digits)}T`;
  }
  return `${Math.round(gb)}G`;
}

/** The sum of one field over every host; a missing or bad value counts as 0, a negative one as 0. */
function sumField(hostList, field) {
  let total = 0;
  for (let i = 0; i < hostList.length; i++) {
    if (!(i in hostList)) {
      continue;
    }
    const host = hostList[i];
    let raw = host;
    if (host) {
      raw = host[field];
    }
    let gb = Number(raw);
    if (!gb) {
      gb = 0;
    }
    total = total + Math.max(0, gb);
  }
  return total;
}

/** Where RAM goes over every host in view.ram, in the bar's fixed order. */
export function ramSplit(hosts) {
  let hostList = [];
  if (Array.isArray(hosts)) {
    hostList = hosts;
  }
  const segments = [
    {
      key: "brain",
      ramGigabytes: sumField(hostList, "brainGb"),
      color: "info",
      meaning: "the brain on home",
    },
    {
      key: "lobes",
      ramGigabytes: sumField(hostList, "lobesGb"),
      color: "primary",
      meaning: "resident lobes",
    },
    {
      key: "workers",
      ramGigabytes: sumField(hostList, "workersGb"),
      color: "money",
      meaning: "HGW workers, spare workers, drones",
    },
    {
      key: "free",
      ramGigabytes: sumField(hostList, "freeGb"),
      color: "disabled",
      meaning: "nothing holds it this tick",
    },
  ];
  return { segments, total: sumField(hostList, "maxGb"), hosts: hostList.length };
}

/**
 * Run one builder; a throw lands in `faults` and returns a HUD fault row (`hud`) or null
 * (frame.js swaps in a fault card), never a dead frame.
 */
export function runGuarded(name, builder, faults, hud = false) {
  try {
    return builder();
  } catch (err) {
    let reason = err;
    if (err && err.message) {
      reason = err.message;
    }
    const message = String(reason);
    faults.push(`${name}: ${message}`);
    if (!hud) {
      return null;
    }
    return makeRow(
      String(name).replace(/Row$/, ""),
      "fault",
      "",
      "error",
      message
    );
  }
}

// ---- line makers (pages.js re-exports them) ----

/** One line from spans; a bare string is a primary span. */
export function makeLine(...parts) {
  const spans = [];
  for (const part of parts) {
    if (part === null || part === undefined || part === "") {
      continue;
    }
    if (Array.isArray(part)) {
      const text = String(part[0]);
      let color = part[1];
      if (!color) {
        color = "primary";
      }
      spans.push([text, color]);
    } else {
      spans.push([String(part), "primary"]);
    }
  }
  const tipText = spans.map((span) => span[0]).join("");
  return { spans: spans, tip: tipText };
}

export function withTip(line, text) {
  return { ...line, tip: String(text) };
}

/** A label padded to 12, never touching what follows. */
export function padLabel(label) {
  if (String(label).length >= 12) {
    return `${label} `;
  }
  return String(label).padEnd(12);
}

/** A dim label padded to 12, then the value. The dock lays a kv out as label cell | value cell (paint.js). */
export function labelValueLine(label, value, color = "primary") {
  return { ...makeLine([padLabel(label), "disabled"], [value, color]), isLabelValue: true };
}

/** A table row: each span one cell (a span padded on the left is right-aligned); a run of them is one table in the dock. */
export function tableRowLine(...parts) {
  return { ...makeLine(...parts), cells: true };
}

/**
 * A meter line: label, a rounded track filled in `color`, then the figures.
 * frac null = unknown (empty track). `s` is the text form for tests and tooltips.
 */
export function barLine(label, frac, color, text, why) {
  let fill = null;
  if (isNumber(frac)) {
    fill = Math.max(0, Math.min(1, frac));
  }
  let tipText = why;
  if (!tipText) {
    tipText = text;
  }
  return {
    spans: [[padLabel(label), "disabled"], [String(text), color]],
    tip: String(tipText),
    meter: { fillFraction: fill, color },
  };
}
