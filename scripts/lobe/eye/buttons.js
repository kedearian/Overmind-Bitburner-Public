// lobe/eye/buttons.js: the Eye's buttons as plain data and one `request` body per press. 0 GB.
// No button writes a port directly: each sends one well-formed `request` to the brain's INBOX and shows the brain's
// answer (WORLD `answers`). The Eye never acts on the game itself.
// Buttons: WIN, INSTALL NOW, KILL INSTALL, the infiltration switch, HANDS (the screen is played by hand), WAIT SLEEVES
// (any 10.x with a Covenant buy left: the win waits for The Covenant's sleeves), ROUTE force, SF -1 (the in-game exploits; hidden once owned).
// The STOCKS card's "stock page peek" choices press "pageRead:<auto|on|off>" through the same pressButton().
// Gotchas: WIN, INSTALL NOW and SF -1 arm on the first press and send on a second press 0.5-5 s later, so a stray or
// double click does nothing. When the brain refuses INSTALL NOW with "nothing to install", the button turns FORCE
// INSTALL, and one more press within 30 s sends {force: true} (an install with no gain). ROUTE opens a chooser, and
// each choice is one request. pressButton() never throws.

const ARM_MS = 5000;
/** An armed button ignores presses this soon after the arm: a double click's second half. */
const ARM_GAP_MS = 500;

/** The buttons, in dock order. `commandName` is the request sent to the brain; `arm` = needs a second press. */
export const BUTTONS = [
  {
    key: "win",
    label: "WIN",
    commandName: "win",
    arm: true,
    title: "breach the node now, if the destroy gate is open",
  },
  {
    key: "installNow",
    label: "INSTALL NOW",
    commandName: "installNow",
    arm: true,
    title: "start the install sequence now, prices skipped",
  },
  {
    key: "killInstall",
    label: "KILL INSTALL",
    commandName: "killInstall",
    arm: false,
    title: "stop a running install sequence (before the press, or at it while HANDS is on); install planner held 10 min",
  },
  {
    key: "infilAuto",
    label: "INFIL",
    commandName: "infilAuto",
    arm: false,
    title: "auto infiltration on or off for this node",
  },
  {
    key: "hands",
    label: "HANDS",
    commandName: "hands",
    arm: false,
    title: "give the player the screen: the swarm sends no screen, focus or infiltration job until you take it back",
  },
  {
    key: "waitSleeves",
    label: "WAIT SLEEVES",
    commandName: "waitSleeves",
    arm: false,
    title: "any 10.x node with a Covenant buy left: the win waits to join The Covenant and buy all 5 bodies and memory 100 on every sleeve",
  },
  {
    key: "routeForce",
    label: "ROUTE",
    commandName: null,
    arm: false,
    title: "force a win route (the brain refuses a route whose gate is shut)",
  },
  {
    key: "sf1",
    label: "SF -1",
    commandName: "exploits",
    arm: true,
    title: "collect the in-game SF -1 exploits (takes the screen up to 20 min); hides when all are owned",
  },
];
/** The exploits the SF -1 button collects: core/names.js SF1_EXPLOITS, copied (the Eye's host stays light). test-eye-sf1 checks they match. */
export const EXPLOIT_NAMES = ["UndocumentedFunctionCall", "Bypass", "INeedARainbow", "Unclickable", "TimeCompression", "N00dles", "YoureNotMeantToAccessThis", "PrototypeTampering"];

/** The SF -1 button's face from WORLD's switches.exploitsRecord {owned, file}: null when every one is owned (the button hides). */
export function exploitButtonFace(switches) {
  let exploits = null;
  if (switches && switches.exploitsRecord) {
    exploits = switches.exploitsRecord;
  }
  let owned = null;
  if (exploits && Array.isArray(exploits.owned)) {
    owned = EXPLOIT_NAMES.filter((exploit) => exploits.owned.includes(exploit));
  }
  if (owned && owned.length >= EXPLOIT_NAMES.length) {
    return null;
  }
  let missing = EXPLOIT_NAMES;
  if (owned) {
    missing = EXPLOIT_NAMES.filter((exploit) => !owned.includes(exploit));
  }
  let label;
  if (switches && switches.exploitRun) {
    label = `SF -1 ${switches.exploitRun}`;
  } else {
    let count = "?";
    if (owned) {
      count = owned.length;
    }
    label = `SF -1 ${count}/${EXPLOIT_NAMES.length}`;
  }
  return {
    label,
    title: `missing: ${missing.join(", ")}`,
  };
}

/** ROUTE chooser: the routes brain/steps.js accepts (view.route.routes) plus "auto" (clears the force). */
export function routeChoices(world) {
  let routes = [];
  if (world && world.view && world.view.route && world.view.route.routes) {
    routes = world.view.route.routes;
  }
  return [...routes, "auto"];
}

/** Fresh press state. `tag` keeps ids unique across Eye restarts. */
export function makePresser(tag = Date.now().toString(36), gapMs = 1500) {
  return {
    tag,
    gapMs,
    pressCount: 0,
    queue: [],
    armed: {},
    last: {},
    sent: {},
    sentAt: {},
    routeOpen: false,
    faults: [],
  };
}

/** The switches block of the world's view, or an empty object. */
function switchesOf(world) {
  if (world && world.view && world.view.switches) {
    return world.view.switches;
  }
  return {};
}

const PEEK_TIP = "auto: on every node, data bought by payback · on: read the 4S forecast on the Stock Market page between screen jobs (buys the page data) · off: never";
/** The STOCKS card's row for the brain's page read switch: three isLabelValue choices (widgets.js lineEls), a click presses "pageRead:<value>". */
export function pageReadChoiceLine(current) {
  const choices = [];
  const values = ["auto", "on", "off"];
  for (let i = 0; i < values.length; i++) {
    if (i) {
      choices.push([" · ", "disabled"]);
    }
    choices.push([values[i], "primary", `pageRead:${values[i]}`, values[i] === current]);
  }
  return { spans: [["page peek ", "disabled"], ...choices], isLabelValue: true, tip: PEEK_TIP };
}

/** How long a button shows the brain's answer to its last press; then the status clears, answered or not. */
const STATUS_MS = 60000;
/** How long after the brain's "nothing to install" a single INSTALL NOW press forces the install. */
const FORCE_MS = 30000;
/** The brain refused the last INSTALL NOW press as empty, under FORCE_MS ago: the next press sends {force: true}. */
export function isForceInstallReady(presser, world, now = Date.now()) {
  let lastPress = presser.last.installNow;
  if (!lastPress) {
    lastPress = 0;
  }
  const recent = now - lastPress < FORCE_MS;
  if (!recent) {
    return false;
  }
  return answerText(world, presser.sent.installNow).startsWith("no nothing to install");
}

/** The request body for a button key ("route:<name>" for a ROUTE choice, "pageRead:<value>" for a stock page peek choice), or null. */
export function requestForButton(key, world) {
  if (key === "win" || key === "installNow" || key === "killInstall") {
    return { commandName: key, data: {} };
  }
  if (key === "sf1") {
    if (exploitButtonFace(switchesOf(world))) {
      return { commandName: "exploits", data: {} };
    }
    return null;
  }
  if (key === "infilAuto") {
    return { commandName: "infilAuto", data: { value: switchesOf(world).infilAuto === false } };
  }
  if (key === "hands") {
    return { commandName: "hands", data: { value: switchesOf(world).hands !== true } };
  }
  if (key === "waitSleeves") {
    if (switchesOf(world).sleeveHoldNode === true) {
      return { commandName: "waitSleeves", data: { value: switchesOf(world).waitSleeves !== true } };
    }
    return null;
  }
  if (["pageRead:auto", "pageRead:on", "pageRead:off"].includes(key)) {
    return { commandName: "pageRead", data: { value: key.slice(9) } };
  }
  if (typeof key === "string" && key.startsWith("route:")) {
    const routeName = key.slice(6);
    if (!routeChoices(world).includes(routeName)) {
      return null;
    }
    let value = routeName;
    if (routeName === "auto") {
      value = null;
    }
    return { commandName: "routeForce", data: { value } };
  }
  return null;
}

/**
 * One press. Returns the queued request body `{formatVersion, id, commandName, data}` or null (armed, chooser
 * toggled, double click, unknown key). Never throws: a fault lands in P.faults.
 */
export function pressButton(presser, key, world, now = Date.now()) {
  try {
    if (key === "routeForce") {
      presser.routeOpen = !presser.routeOpen;
      return null;
    }
    const button = BUTTONS.find((candidate) => candidate.key === key);
    let lastPress = presser.last[key];
    if (!lastPress) {
      lastPress = 0;
    }
    if (now - lastPress < presser.gapMs) {
      return null;
    }
    // the third press: already armed once, one press sends
    let force = false;
    if (key === "installNow") {
      force = isForceInstallReady(presser, world, now);
    }
    if (button && button.arm && !force) {
      let age = Infinity;
      if (presser.armed[key]) {
        age = now - presser.armed[key];
      }
      if (age < ARM_GAP_MS) {
        return null;
      }
      if (age > ARM_MS) {
        presser.armed[key] = now;
        return null;
      }
    }
    const request = requestForButton(key, world);
    if (!request) {
      return null;
    }
    if (force) {
      request.data = { force: true };
    }
    presser.armed[key] = 0;
    presser.last[key] = now;
    presser.pressCount += 1;
    const body = {
      formatVersion: 1,
      id: `eye-${presser.tag}-${presser.pressCount}`,
      commandName: request.commandName,
      data: request.data,
    };
    let slot = key;
    if (key.startsWith("route:")) {
      slot = "routeForce";
    }
    presser.sent[slot] = body.id;
    presser.sentAt[slot] = now;
    if (key.startsWith("route:")) {
      presser.routeOpen = false;
    }
    presser.queue.push(body);
    return body;
  } catch (err) {
    let reason = err;
    if (err && err.message) {
      reason = err.message;
    }
    presser.faults.push(`press ${key}: ${String(reason)}`);
    return null;
  }
}

/** What the brain said about a request id: "…" waiting, "ok why", "no why". */
export function answerText(world, id) {
  if (!id) {
    return "";
  }
  let answers = [];
  if (world && Array.isArray(world.answers)) {
    answers = world.answers;
  }
  const answer = answers.find((candidate) => {
    if (!candidate) {
      return false;
    }
    return candidate.id === id;
  });
  if (!answer) {
    return "…";
  }
  let verdict = "no";
  if (answer.accepted) {
    verdict = "ok";
  }
  let why = "";
  if (answer.why) {
    why = ` ${answer.why}`;
  }
  return `${verdict}${why}`;
}

/** Whether a button shows: WAIT SLEEVES only on a 10.x node, SF -1 only while an exploit is missing. */
function buttonShows(button, switches, sf1) {
  if (button.key === "waitSleeves" && switches.sleeveHoldNode !== true) {
    return false;
  }
  if (button.key === "sf1" && !sf1) {
    return false;
  }
  return true;
}

/** One button row: its label and colour from the switches, the armed state and the brain's last answer. */
function buttonRow(button, presser, world, now, switches, sf1) {
  let label = button.label;
  if (button.key === "sf1") {
    label = sf1.label;
  }
  let color = "primary";
  if (button.key === "infilAuto") {
    const on = switches.infilAuto !== false;
    if (on) {
      label = "INFIL ON";
      color = "success";
    } else {
      label = "INFIL OFF";
      color = "warning";
    }
  }
  if (button.key === "hands") {
    if (switches.hands === true) {
      label = "HANDS: YOURS";
      color = "warning";
    } else {
      label = "HANDS: SWARM";
      color = "primary";
    }
  }
  if (button.key === "waitSleeves") {
    if (switches.waitSleeves === true) {
      label = "WAIT SLEEVES ON";
      color = "warning";
    } else {
      label = "WAIT SLEEVES OFF";
      color = "primary";
    }
  }
  if (button.key === "routeForce") {
    let forced = "auto";
    if (switches.routeForce) {
      forced = switches.routeForce;
    }
    label = `ROUTE ${forced}`;
  }
  if (button.arm && presser.armed[button.key] && now - presser.armed[button.key] <= ARM_MS) {
    label = `${button.label}?`;
    color = "error";
  }
  if (button.key === "installNow" && isForceInstallReady(presser, world, now)) {
    label = "FORCE INSTALL";
    color = "error";
  }
  let gateOpen = false;
  if (world && world.view && world.view.install && world.view.install.gate && world.view.install.gate.open) {
    gateOpen = true;
  }
  if (button.key === "win" && gateOpen && color === "primary") {
    color = "success";
  }
  let title = button.title;
  if (button.key === "sf1") {
    title = `${button.title}; ${sf1.title}`;
  }
  if (button.arm) {
    title = `${title} (press twice)`;
  }
  let sentAt = presser.sentAt[button.key];
  if (!sentAt) {
    sentAt = 0;
  }
  let status = "";
  if (now - sentAt < STATUS_MS) {
    status = answerText(world, presser.sent[button.key]);
  }
  return {
    key: button.key,
    label,
    title,
    color,
    arm: Boolean(button.arm),
    status,
  };
}

/** One ROUTE chooser row. */
function routeRow(routeName, switches) {
  let title = `force the ${routeName} route`;
  if (routeName === "auto") {
    title = "clear the force; the brain picks";
  }
  let color = "info";
  if (switches.routeForce === routeName || (routeName === "auto" && !switches.routeForce)) {
    color = "success";
  }
  return {
    key: `route:${routeName}`,
    label: routeName,
    title,
    color,
    status: "",
  };
}

/**
 * The buttons to draw: [{key, label, title, color, status}], then the ROUTE choices when the
 * chooser is open. Labels show switch states; status shows the brain's answer to the last press for STATUS_MS.
 */
export function buttonRows(presser, world, now = Date.now()) {
  const switches = switchesOf(world);
  const sf1 = exploitButtonFace(switches);
  const shown = BUTTONS.filter((button) => buttonShows(button, switches, sf1));
  const out = shown.map((button) => buttonRow(
    button,
    presser,
    world,
    now,
    switches,
    sf1
  ));
  if (presser.routeOpen) {
    for (const routeName of routeChoices(world)) {
      out.push(routeRow(routeName, switches));
    }
  }
  return out;
}

/** Take the queued requests (the loop posts them; a click handler never touches ns). */
export function takeQueuedRequests(presser) {
  return presser.queue.splice(0, presser.queue.length);
}
