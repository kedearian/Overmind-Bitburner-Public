// lobe/eye.js: the Eye. It peeks WORLD, EYE_VIEW and every REPORT_<lobe> port each second, draws the dock, turns
// button presses into `request`s on INBOX and shows the brain's answers. It plans nothing: it shows WORLD's header,
// the brain's EYE_VIEW and each lobe's own report, one peek a second per port (a peek clones the body).
// CMD_EYE carries only `stop` and the brain's order. 1.60 GB (base only: port.peek, port.tryWrite, getStyles and atExit
// bill 0; the page comes through eval). Any host.
// Gotchas: every tick step and every click handler sits in try/catch, as one throw outside would end the Eye. Click
// handlers only queue, and the loop posts. A view click (pane, tab, pager) re-renders at once from the last frame
// (React state, no ns). The kit's up/report/bye feed the brain's liveness check; a job gets unknownCmd.

import { startLobe } from "/lobe/kit.js";
import { DEFAULTS } from "/lobe/eye-cfg.js";
import { PORT, REPORT_PORTS, makeEnvelope, openEnvelope, post, peekOne } from "/core/ports.js";
import { buildFrame } from "/lobe/eye/frame.js";
import { liveView } from "/lobe/eye/sysview.js";
import { makePresser, pressButton, buttonRows, takeQueuedRequests } from "/lobe/eye/buttons.js";
import { gamePage, gameReact, mountDock, unmountDock, readAnchor, steadyAnchor, placeDock, watchDock, DOCK_ID } from "/lobe/eye/dock.js";
import { paint } from "/lobe/eye/paint.js";

const UI_KEY = "os-eye-ui";

/** The browser storage of the page, or null. */
function pageStorage(doc) {
  if (doc && doc.defaultView) {
    return doc.defaultView.localStorage;
  }
  return null;
}

/** The view the last Eye left in the page's storage (open, pane, tabs): an install or a deploy brings the Eye back where it was. {} when none or shut. */
export function loadUi(doc) {
  try {
    const store = pageStorage(doc);
    let saved = null;
    if (store) {
      let savedText = store.getItem(UI_KEY);
      if (!savedText) {
        savedText = "null";
      }
      saved = JSON.parse(savedText);
    }
    if (!saved || typeof saved !== "object") {
      return {};
    }
    const expanded = saved.expanded === true;
    let pane = "overview";
    if (saved.pane) {
      pane = String(saved.pane);
    }
    let page = {};
    if (saved.page && typeof saved.page === "object") {
      page = saved.page;
    }
    return { expanded, pane, page };
  } catch {
    return {};
  }
}

/** Keep the view for the next Eye. A shut storage (private page, tests) means the view lasts this run only. */
export function saveUi(doc, ui) {
  try {
    const store = pageStorage(doc);
    if (store) {
      store.setItem(UI_KEY, JSON.stringify({ expanded: ui.expanded, pane: ui.pane, page: ui.page }));
    }
  } catch {
    // nothing to keep it in
  }
}

/** The Eye's state around a kit. io = {pageDocument, font} (tests pass a fake page; null = headless). */
export function makeEye(ns, kit, io = {}) {
  let doc = io.pageDocument;
  if (doc === undefined) {
    doc = gamePage();
  }
  let font = null;
  if (io.font) {
    font = io.font;
  }
  const eye = {
    ns,
    kit,
    pageDocument: doc,
    font,
    configuration: { ...DEFAULTS },
    presser: makePresser(Date.now().toString(36), DEFAULTS.pressGapMs),
    ui: {
      expanded: false,
      pane: "overview",
      page: {},
      ...loadUi(doc),
    },
    dockElement: null,
    anchor: null,
    unwatch: null,
    frames: 0,
    paints: 0,
    sent: 0,
    faults: 0,
    lastFault: "",
    frame: null,
    reports: {}, // lobe -> its live report
    reportAt: {},
  };
  eye.fault = (where, err) => {
    eye.faults += 1;
    let reason = err;
    if (err && err.message) {
      reason = err.message;
    }
    const msg = `${where}: ${String(reason)}`;
    // a repeat of the last fault is not re-sent
    if (msg !== eye.lastFault) {
      kit.error(`eye/${where}`, err);
    }
    eye.lastFault = msg;
  };
  function redrawNow() {
    try {
      if (eye.frame) {
        draw(eye, Date.now());
      }
    } catch (err) {
      eye.fault("click", err);
    }
  }
  function setUi(patch) {
    eye.ui = { ...eye.ui, ...patch };
    saveUi(eye.pageDocument, eye.ui);
    redrawNow();
  }
  eye.hooks = {
    onPress: (key) => {
      pressButton(
        eye.presser,
        key,
        currentWorld(eye),
        Date.now()
      );
      redrawNow();
    },
    onToggle: () => {
      return setUi({ expanded: !eye.ui.expanded });
    },
    onPick: (pane) => {
      let paneName = "overview";
      if (pane) {
        paneName = String(pane);
      }
      setUi({ pane: paneName });
    },
    onUi: (patch) => {
      return setUi(patch);
    },
  };
  eye.unwatchPage = () => {
    try {
      if (eye.unwatch) {
        eye.unwatch();
      }
    } catch {
      // gone
    }
    eye.unwatch = null;
  };
  eye.close = () => {
    eye.unwatchPage();
    if (eye.pageDocument) {
      unmountDock(eye.pageDocument);
    }
    eye.dockElement = null;
  };
  return eye;
}

/** The Eye's last world, or the kit's when the Eye has none yet. */
function currentWorld(eye) {
  if (eye.world) {
    return eye.world;
  }
  return eye.kit.world;
}

/** Post queued requests; a full INBOX keeps the rest for the next tick. */
export function sendRequests(eye) {
  const waiting = takeQueuedRequests(eye.presser);
  while (waiting.length) {
    const body = waiting[0];
    const message = makeEnvelope(
      "request",
      "eye",
      "brain",
      body,
      eye.kit.ctx
    );
    if (!post(eye.ns, PORT["INBOX"], message)) {
      break;
    }
    waiting.shift();
    eye.sent += 1;
  }
  eye.presser.queue.unshift(...waiting);
}

/** A key typed into a text field (the terminal, a script editor, a search box) is the player's, never ours. */
export function isTypingInField(ev) {
  let target = null;
  if (ev) {
    target = ev.target;
  }
  let tag = "";
  if (target && target.tagName) {
    tag = String(target.tagName).toUpperCase();
  }
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") {
    return true;
  }
  if (target && target.isContentEditable) {
    return true;
  }
  return false;
}

/**
 * A page key: Escape folds the open Eye. Every other key is the game's: infiltration's minigames read arrows and
 * digits off the same page.
 */
export function handleKey(eye, ev) {
  if (!ev || !eye.ui.expanded) {
    return false;
  }
  if (isTypingInField(ev)) {
    return false;
  }
  if (ev.ctrlKey || ev.altKey || ev.metaKey) {
    return false;
  }
  if (ev.key === "Escape") {
    eye.hooks.onToggle();
    return true;
  }
  return false;
}

/** Mount (or re-mount after the page dropped it), place and paint. */
export function draw(eye, now) {
  const doc = eye.pageDocument;
  if (!doc || !gameReact()) {
    return false;
  }
  // ours, not just any dock by the id (an old Eye's orphan)
  if (!eye.dockElement || doc.getElementById(DOCK_ID) !== eye.dockElement) {
    eye.close();
    eye.dockElement = mountDock(doc);
    eye.anchor = null;
    function forgetKey() {
      eye.dockElement.osEyeKey = null;
    }
    eye.unwatch = watchDock(eye.dockElement, forgetKey, (event) => handleKey(eye, event));
  }
  eye.anchor = steadyAnchor(eye.anchor, readAnchor(eye.dockElement));
  placeDock(
    eye.dockElement,
    eye.anchor,
    eye.ui.expanded,
    eye.configuration.maxLines,
    eye.font
  );
  const buttons = buttonRows(eye.presser, currentWorld(eye), now);
  if (paint(
    eye.dockElement,
    eye.frame,
    buttons,
    eye.ui,
    eye.hooks,
    eye.font
  )) {
    eye.paints += 1;
  }
  return true;
}

/**
 * Each lobe's live report off its REPORT_<lobe> port, at most one peek a second per port (a peek
 * clones the body): eye.reports[lobe] = {at, ...body} or null (no port data: no card from the lobe).
 */
export function readReports(eye, now) {
  for (const [name, port] of Object.entries(REPORT_PORTS)) {
    if (name === eye.kit.name) {
      continue;
    }
    let lastPeek = eye.reportAt[name];
    if (!lastPeek) {
      lastPeek = 0;
    }
    if (now - lastPeek < 1000) {
      continue;
    }
    eye.reportAt[name] = now;
    const message = openEnvelope(peekOne(eye.ns, port), { kinds: ["report"] });
    if (message) {
      eye.reports[name] = { at: message.at, ...message.body };
    } else {
      eye.reports[name] = null;
    }
  }
  return eye.reports;
}

/** WORLD's header with the Eye's whole view (EYE_VIEW) laid over its thin one, when it is this node's. */
export function worldWithEyeView(world, eyeView) {
  if (!world || !eyeView) {
    return world;
  }
  if (!eyeView.view || typeof eyeView.view !== "object") {
    return world;
  }
  if (String(eyeView.node) !== String(world.node)) {
    return world;
  }
  return { ...world, view: eyeView.view };
}

/** One tick after kit.tick: jobs, requests, frame, dock, report. Each part guarded alone. */
export function step(eye, now = Date.now()) {
  const kit = eye.kit;
  for (const job of kit.jobs) {
    try {
      kit.done(job.id, false, "unknownCmd");
    } catch (err) {
      eye.fault("job", err);
    }
  }
  try {
    sendRequests(eye);
  } catch (err) {
    eye.fault("send", err);
  }
  for (const pressFault of eye.presser.faults.splice(0)) {
    eye.fault("press", pressFault);
  }
  try {
    readReports(eye, now);
  } catch (err) {
    eye.fault("reports", err);
  }
  try {
    const world = worldWithEyeView(kit.world, peekOne(eye.ns, PORT["EYE_VIEW"]));
    if (world) {
      eye.world = { ...world, view: liveView(world.view, eye.reports, now) };
    } else {
      eye.world = world;
    }
    eye.frame = buildFrame(eye.world, { now, worldAt: kit.worldAt, configuration: eye.configuration });
    eye.frames += 1;
    for (const rowFault of eye.frame.faults) {
      eye.fault("row", rowFault);
    }
  } catch (err) {
    eye.fault("frame", err);
  }
  try {
    if (eye.frame) {
      draw(eye, now);
    }
  } catch (err) {
    eye.fault("draw", err);
  }
  try {
    if (eye.dockElement) {
      eye.dockElement.dataset.paintAt = String(now);
      const world = currentWorld(eye);
      let sequence = null;
      if (world && world.view && world.view.install) {
        sequence = world.view.install.sequence;
      }
      if (sequence && sequence.kind === "install" && sequence.stage && sequence.stage !== "run") {
        eye.dockElement.dataset.installAt = String(now); // the watchdog's restart grace
      }
    }
  } catch {
    // the watchdog reads 0 as unknown
  }
  try {
    let why = "drawing";
    if (!eye.pageDocument) {
      why = "headless";
    } else if (!gameReact()) {
      why = "noReact";
    } else if (kit.brainAbsent) {
      why = "brainAbsent";
    }
    const body = {
      formatVersion: 1,
      mounted: Boolean(eye.dockElement),
      frames: eye.frames,
      paints: eye.paints,
      sent: eye.sent,
      faults: eye.faults,
      lastFault: eye.lastFault,
    };
    kit.report(body, { mode: kit.mode(), why });
  } catch (err) {
    eye.fault("report", err);
  }
}

export async function main(ns) {
  const kit = startLobe(ns, { name: "eye", reportMs: DEFAULTS.reportMs, pace: true });
  let font = null;
  try {
    let family = ns.ui.getStyles().fontFamily;
    if (!family) {
      family = "";
    }
    family = String(family);
    if (family) {
      font = family;
    }
  } catch {
    // a plain monospace stands in
  }
  const eye = makeEye(ns, kit, { font });
  // a kill leaves the dock up with its last frame, so the page watchdog can raise EYE STOPPED or INSTALL;
  // the next start removes it. Only a stop from the brain takes the dock down.
  try {
    ns.atExit(() => eye.unwatchPage(), "eye");
  } catch {
    // the next start unmounts the old dock
  }
  while (!kit.stopping) {
    await kit.tick(eye.configuration.tickMs);
    if (kit.stopping) {
      break;
    }
    step(eye);
  }
  eye.close();
  kit.bye();
}
