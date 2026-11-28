// lobe/screen/dom-terminal.js: the terminal, by hand, and the browser timer that outlives us.
// 0 GB. Input #terminal-input (disabled while an action runs); the prompt adornment "[host /]>"
// is the game's word on the current server; an emptied input means the line ran; ctrl+c has
// no isTrusted check. scheduleTerminalCommand types from a page timer, so a relaunch survives
// an install, and walks the BitVerse portal for a breach (scheduled BEFORE the door: the page
// change kills every script). The one typeIntoTerminal.
// Gotchas: the timer touches no ns; one schedule per page; modals are MuiModal-root only.

import {
  click,
  flattenSpaces,
  attemptOr,
  findByText,
  findButtonStarting,
  goToTerminal,
  leaveFocusedWork,
  isWorkFocused,
  waitUntil,
  reactProps,
  keyDownOnPage,
  openModals,
  OUR_WINDOWS_SELECTOR,
} from "/lobe/screen/dom-core.js";
import { numberOrZero } from "/core/helpers.js";

/** Bring the Terminal up: {input, why}; input null with the reason. */
export async function openTerminal(sleep, doc, tries = 40) {
  if (leaveFocusedWork(doc)) {
    const leftFocus = await waitUntil(sleep, () => !isWorkFocused(doc), tries);
    if (!leftFocus) {
      return { input: null, why: "focusKept" };
    }
  }
  function inputOnPage() {
    return doc.querySelector("#terminal-input");
  }
  if (inputOnPage()) {
    return { input: inputOnPage(), why: "" };
  }
  const link = await waitUntil(sleep, () => findByText(doc, "Terminal"), tries);
  if (!link) {
    return { input: null, why: "noSidebar" };
  }
  click(link);
  const input = await waitUntil(sleep, inputOnPage, tries);
  if (input) {
    return { input, why: "" };
  }
  return { input: null, why: "noInput" };
}

/** A timed action runs (hack, backdoor...): the input is disabled. */
export function terminalBusy(doc) {
  const input = attemptOr(() => doc.querySelector("#terminal-input"), null);
  return Boolean(input && input.disabled);
}

/** The last `count` terminal lines, oldest first. */
export function terminalLines(doc, count = 12) {
  return attemptOr(() => {
    const lineNodes = [...doc.querySelectorAll("#terminal li")];
    const lastNodes = lineNodes.slice(-Math.max(1, count));
    return lastNodes.map((node) => flattenSpaces(node.textContent)).filter(Boolean);
  }, []);
}

/** Value through the prototype setter, then Enter through the input's React onKeyDown. */
export function typeIntoTerminal(input, command) {
  const view = input.ownerDocument.defaultView;
  const descriptor = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value");
  if (descriptor && descriptor.set) {
    descriptor.set.call(input, command);
  } else {
    input.value = command;
  }
  input.dispatchEvent(new view.Event("input", { bubbles: true }));
  const props = reactProps(input);
  if (props && typeof props.onKeyDown === "function") {
    props.onKeyDown({
      key: "Enter",
      target: input,
      currentTarget: input,
      preventDefault() {},
      stopPropagation() {},
    });
    return;
  }
  input.dispatchEvent(new view.KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
}

/**
 * Type one line and wait until the game took it (input emptied) and no action runs.
 * {ok, why, lines}: lines = terminal lines printed after ours.
 */
export async function terminalRun(sleep, doc, command, opts = {}) {
  const opened = await openTerminal(sleep, doc);
  if (!opened.input) {
    return { ok: false, why: opened.why, lines: [] };
  }
  const idle = await waitUntil(
    sleep,
    () => !terminalBusy(doc),
    200,
    100
  );
  if (!idle) {
    return { ok: false, why: "busy", lines: [] };
  }
  const before = doc.querySelectorAll("#terminal li").length;
  typeIntoTerminal(doc.querySelector("#terminal-input"), String(command));
  const took = await waitUntil(sleep, () => {
    const current = doc.querySelector("#terminal-input");
    if (!current) {
      return false;
    }
    return current.value !== String(command);
  }, 20);
  if (!took) {
    return { ok: false, why: "notTaken", lines: [] };
  }
  if (opts.waitIdle !== false) {
    await waitUntil(
      sleep,
      () => !terminalBusy(doc),
      600,
      100
    );
  }
  // a full terminal drops its oldest line for each new one, so the count may not grow: then the last few lines
  const all = attemptOr(() => [...doc.querySelectorAll("#terminal li")].map((node) => flattenSpaces(node.textContent)), []);
  let lines;
  if (all.length > before) {
    lines = all.slice(before);
  } else {
    lines = all.slice(-4);
  }
  return { ok: true, why: "", lines };
}

const SCHEDULE = "__osTerminalSchedule";

/** The page's own setTimeout (it outlives the script), else the script's. */
function pageTimer(doc) {
  const view = doc.defaultView;
  if (view && typeof view.setTimeout === "function") {
    return view.setTimeout.bind(view);
  }
  return setTimeout;
}

/** The command as a string ("" for a missing one). */
function commandText(command) {
  if (!command) {
    return "";
  }
  return String(command);
}

/**
 * Type `command` from a page timer that outlives the script. opts: delayMs, deadlineMs,
 * everyMs (>= 100, default 1000), portal (BitNode n: walk the BitVerse first),
 * clearScreen (close up to 5 modals, press "Continue ...", open the Terminal). One schedule
 * per page: a second call returns null, except the same portal errand (deadline pushed out).
 * An emptied input means the line ran; three Enters that take nothing end the errand.
 */
export function scheduleTerminalCommand(doc, command, opts) {
  let options = opts;
  if (!options) {
    options = {};
  }
  const delayMs = Math.max(0, numberOrZero(options.delayMs));
  const deadlineMs = Math.max(0, numberOrZero(options.deadlineMs));
  let everyMs = Number(options.everyMs);
  if (!everyMs) {
    everyMs = 1000;
  }
  everyMs = Math.max(100, everyMs);
  const portal = Math.floor(numberOrZero(options.portal));
  const timer = pageTimer(doc);
  try {
    const now = Date.now();
    const running = doc[SCHEDULE];
    if (running && !running.cancelled && running.endAt >= now) {
      const samePortalErrand = portal > 0 && running.portal === portal && running.command === commandText(command) && !running.entered;
      if (!samePortalErrand) {
        return null;
      }
      running.endAt = Math.max(running.endAt, now + delayMs + deadlineMs);
      running.renewed = true; // the caller did not make it: not its own to cancel
      return running;
    }
    const plan = {
      endAt: now + delayMs + deadlineMs,
      cancelled: false,
      done: false,
      modals: 0,
      entered: false,
      typed: 0,
      portal,
      command: commandText(command),
    };
    doc[SCHEDULE] = plan;
    function lookOnce() {
      if (plan.cancelled) {
        return;
      }
      const finished = attemptOr(() => {
        return terminalStep(
          doc,
          command,
          options,
          plan
        );
      }, false);
      if (finished) {
        plan.done = true;
      }
      if (finished || Date.now() >= plan.endAt) {
        if (plan.typed > 0) {
          plan.done = true; // entered at the last look: done, as typed
        }
        if (doc[SCHEDULE] === plan) {
          doc[SCHEDULE] = null;
        }
        return;
      }
      timer(lookOnce, everyMs);
    }
    timer(lookOnce, delayMs);
    return plan;
  } catch {
    return null;
  }
}

/** Stop a schedule before its next look. Safe with null. */
export function cancelTerminalCommand(doc, plan) {
  if (!plan) {
    return;
  }
  plan.cancelled = true;
  attemptOr(() => {
    if (doc[SCHEDULE] === plan) {
      doc[SCHEDULE] = null;
    }
  }, null);
}

/** One look of a schedule. True when the work is done. */
export function terminalStep(doc, command, options, plan) {
  const portal = Math.floor(numberOrZero(options.portal));
  if (portal > 0 && !portalStep(doc, portal, plan)) {
    return false;
  }
  if (options.clearScreen && plan.modals < 5 && openModals(doc).length) {
    plan.modals += 1;
    keyDownOnPage(doc, "Escape", "Escape"); // AlertManager clears every alert on Escape
    const modal = openModals(doc).pop();
    if (modal) {
      const closeIcon = modal.querySelector(".MuiIconButton-root");
      if (closeIcon) {
        click(closeIcon);
      }
    }
    return false;
  }
  const input = doc.querySelector("#terminal-input");
  if (!input) {
    if (options.clearScreen) {
      const next = findButtonStarting(doc, "Continue"); // BladeburnerCinematic ends on it
      if (next) {
        click(next);
      } else {
        goToTerminal(doc);
      }
    }
    return false;
  }
  if (!command) {
    return true;
  }
  if (input.disabled) {
    return false;
  }
  if (plan.typed > 0 && (input.value !== String(command) || plan.typed >= 3)) {
    return true;
  }
  plan.typed += 1;
  typeIntoTerminal(input, String(command));
  return false;
}

/** The BitVerse part of a breach walk. True once Enter was clicked and the page moved on. */
export function portalStep(doc, bitNode, plan) {
  if (!onBitVerse(doc)) {
    return plan.entered === true;
  }
  const enter = doc.querySelector(`[aria-label="enter-bitnode-${bitNode}"]`);
  if (enter) {
    plan.entered = true;
    click(enter);
    return false;
  }
  const door = findPortal(doc, bitNode);
  if (door) {
    closeBitverseLore(doc);
    click(door);
  }
  return false;
}

/** The BitVerse is up: a portal or an Enter, no terminal. */
export function onBitVerse(doc) {
  if (doc.querySelector("#terminal-input")) {
    return false;
  }
  if (findPortal(doc, 0)) {
    return true;
  }
  return Boolean(doc.querySelector('[aria-label^="enter-bitnode-"]'));
}

/** The aria-label of an element as a string ("" when it has none). */
function ariaLabel(element) {
  const label = element.getAttribute("aria-label");
  if (!label) {
    return "";
  }
  return String(label);
}

/** Portal to node n ("BitNode-<n>:" so 1 never finds 10), any portal when n is 0. */
export function findPortal(doc, bitNode) {
  let prefix = "BitNode-";
  if (bitNode) {
    prefix = `BitNode-${bitNode}:`;
  }
  const labelledNodes = [...doc.querySelectorAll("[aria-label]")];
  const labelled = labelledNodes.find((element) => !element.closest(OUR_WINDOWS_SELECTOR) && ariaLabel(element).startsWith(prefix));
  if (labelled) {
    return labelled;
  }
  return findButtonStarting(doc, prefix);
}

/** Close the BitVerse guide (OK button, no Escape); portals work under it anyway. */
export function closeBitverseLore(doc) {
  const lore = openModals(doc).find((modal) => flattenSpaces(modal.textContent).includes("which BitNode"));
  if (!lore) {
    return;
  }
  const okButton = [...lore.querySelectorAll("button")].find((button) => flattenSpaces(button.textContent) === "OK");
  if (okButton) {
    click(okButton);
  }
}
