// lobe/screen/dom-core.js: the page actions: find, click and type on the game page. 0 GB.
// Find, click (React prop with a forged trusted event: the only way past isTrusted on joins,
// company, casino, crime), MUI select, React inputs, modal close/confirm, page trips.
// Gotchas: `document` only through eval (25 GB if named); never name `window` (doc.defaultView).
// MUI Modal is role="presentation" with class MuiModal-root: no [role=dialog] exists in v3.0.1.
// confirmModal() presses buttons inside an open modal only. Never hold a node across a click.
// Waits take a `sleep(ms)` function, so the caller owns time (abort and deadline checks).
// Imported only by lobe/screen.js and lobe/screen/* (the import-graph test checks it).

/** The live document, or null. Through eval (plain `document` bills 25 GB). */
export function gamePage() {
  try {
    return eval("document");
  } catch {
    return null;
  }
}

/** One plain space for every kind of whitespace (MUI keeps nbsp in some labels). */
export function flattenSpaces(text) {
  let value = text;
  if (!value) {
    value = "";
  }
  return String(value).replace(/\s+/g, " ").trim();
}

/** try/catch as a value. */
export function attemptOr(action, fallback) {
  try {
    return action();
  } catch {
    return fallback;
  }
}

/** The React props object an element carries, or null. */
export function reactProps(element) {
  if (!element) {
    return null;
  }
  const propsKey = Object.keys(element).find((name) => name.startsWith("__reactProps$") || name.startsWith("__reactEventHandlers$"));
  if (!propsKey) {
    return null;
  }
  return element[propsKey];
}

/** Whether an element answers a click through React (a reachable map city, say). */
export function hasClickProp(element) {
  const props = reactProps(element);
  return Boolean(props && typeof props.onClick === "function");
}

/** A stand-in React event. Handlers read currentTarget; without it the bundle throws. */
export function fakeEvent(element, type, extra) {
  return {
    isTrusted: true,
    type,
    target: element,
    currentTarget: element,
    nativeEvent: null,
    bubbles: true,
    cancelable: true,
    defaultPrevented: false,
    button: 0,
    preventDefault() {},
    stopPropagation() {},
    stopImmediatePropagation() {},
    persist() {},
    isDefaultPrevented: () => {
      return false;
    },
    isPropagationStopped: () => {
      return false;
    },
    ...extra,
  };
}

/** Click as the game expects: the onClick prop first, a plain click otherwise. A disabled element is not clicked (false). */
export function click(element) {
  if (!element || element.disabled) {
    return false;
  }
  const props = reactProps(element);
  if (props && typeof props.onClick === "function") {
    props.onClick(fakeEvent(element, "click"));
    return true;
  }
  if (typeof element.click === "function") {
    element.click();
  }
  return true;
}

/** Keydown on the document (AlertManager and the terminal listen there, untrusted is fine). */
export function keyDownOnPage(doc, key, code, extra) {
  const view = doc.defaultView;
  let keyCode = code;
  if (!keyCode) {
    keyCode = key;
  }
  const eventInit = {
    key,
    code: keyCode,
    bubbles: true,
    cancelable: true,
    ...extra,
  };
  doc.dispatchEvent(new view.KeyboardEvent("keydown", eventInit));
}

/** MUI Select opens on mousedown (button 0), not click. */
export function openSelect(doc, element) {
  if (!element) {
    return false;
  }
  const props = reactProps(element);
  const mouseDown = fakeEvent(element, "mousedown", { button: 0, buttons: 1 });
  if (props && typeof props.onMouseDown === "function") {
    props.onMouseDown(mouseDown);
    return true;
  }
  if (props && typeof props.onKeyDown === "function") {
    props.onKeyDown({ ...mouseDown, type: "keydown", key: "ArrowDown" });
    return true;
  }
  const view = doc.defaultView;
  return attemptOr(() => {
    const realMouseDown = new view.MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 });
    element.dispatchEvent(realMouseDown);
    return true;
  }, false);
}

/** Pick an option of a MUI Select by its text; the listbox lives in a portal at the root. */
export async function chooseFromSelect(sleep, doc, element, wanted, tries = 40) {
  if (!openSelect(doc, element)) {
    return false;
  }
  const wantedText = flattenSpaces(wanted);
  const option = await waitUntil(sleep, () => {
    const options = [...doc.querySelectorAll('ul[role="listbox"] li, [role="listbox"] [role="option"]')];
    return options.find((item) => flattenSpaces(item.textContent) === wantedText);
  }, tries);
  if (!option) {
    return false;
  }
  click(option);
  return true;
}

/**
 * Everything our scripts write themselves: the terminal, tail windows (react-draggable, *-logs)
 * and the docked Eye. Never a match, so our own text cannot be taken for the game's.
 * The character overview is react-draggable too; readers that need it scope to it.
 */
export const OUR_WINDOWS_SELECTOR = "#terminal, [class*='react-draggable'], [class*='-logs'], #os-eye-dock";

/** True for an element that is on the page and not inside one of our own windows. */
export function outsideOurWindows(element) {
  if (!element) {
    return false;
  }
  return !element.closest(OUR_WINDOWS_SELECTOR);
}

/** Exact text first, else the smallest partial; returned as its clickable ancestor. */
export function findByText(doc, text) {
  const labelled = doc.querySelector(`[aria-label="${text}"]`);
  if (outsideOurWindows(labelled)) {
    return labelled;
  }
  const needle = String(text).toLowerCase();
  const gameNodes = [...doc.querySelectorAll("button, [role='button'], a, span, li")].filter(outsideOurWindows);
  const candidates = gameNodes.map((node) => ({ gameNode: node, flat: flattenSpaces(node.textContent).toLowerCase() }));
  const exact = candidates.find((candidate) => candidate.flat === needle);
  let partial = null;
  for (const candidate of candidates) {
    const shorter = !partial || candidate.flat.length < partial.flat.length;
    if (candidate.flat.includes(needle) && shorter) {
      partial = candidate;
    }
  }
  let found = null;
  if (exact) {
    found = exact.gameNode;
  } else if (partial) {
    found = partial.gameNode;
  }
  if (!found) {
    return null;
  }
  // a node inside the match with the same text is the deeper one: a sidebar li holds its button with the same label
  const foundText = flattenSpaces(found.textContent).toLowerCase();
  for (const candidate of candidates) {
    if (candidate.gameNode !== found && candidate.flat === foundText && found.contains(candidate.gameNode)) {
      found = candidate.gameNode;
    }
  }
  const clickable = found.closest("button, [role='button'], a, li");
  if (clickable) {
    return clickable;
  }
  return found;
}

/** Every button under `root` that is not inside one of our own windows. */
function gameButtons(root) {
  return [...root.querySelectorAll("button")].filter(outsideOurWindows);
}

/** A button whose whole text is exactly `label`. */
export function findButton(root, label) {
  const found = gameButtons(root).find((button) => flattenSpaces(button.textContent) === label);
  if (found) {
    return found;
  }
  return null;
}

/** Buttons whose text contains `text` (labels that carry a price). */
export function findButtonsContaining(root, text) {
  const needle = String(text).toLowerCase();
  return gameButtons(root).filter((button) => flattenSpaces(button.textContent).toLowerCase().includes(needle));
}

/** Buttons whose text starts with `label`, in document order. */
export function findButtonsStarting(root, label) {
  return gameButtons(root).filter((button) => flattenSpaces(button.textContent).startsWith(label));
}

export function findButtonStarting(root, label) {
  const first = findButtonsStarting(root, label)[0];
  if (first) {
    return first;
  }
  return null;
}

/** Poll until `check` gives something truthy; null after `tries`. */
export async function waitUntil(sleep, check, tries = 40, everyMs = 50) {
  for (let i = 0; i < tries; i += 1) {
    const result = attemptOr(check, null);
    if (result) {
      return result;
    }
    await sleep(everyMs);
  }
  return null;
}

// ---- modals (ui/React/Modal.tsx wraps MUI Modal; AlertManager.tsx closes alerts on Escape)
/**
 * Open game modals, newest last. Select menus (MuiPopover) are modals too. A closed modal
 * stays in the page while it fades, with its old text: it is skipped. Its paper shows inert
 * (Modal.tsx) or opacity 0 (the Fade or Grow exit style, which Popover menus have too).
 */
export function openModals(doc) {
  const modals = [...doc.querySelectorAll('[class*="MuiModal-root"]')];
  return modals.filter((modal) => outsideOurWindows(modal) && !closing(modal));
}

function closing(modal) {
  return [...modal.children].some((child) => {
    if (child.hasAttribute("inert")) {
      return true;
    }
    const style = child.style;
    let opacity;
    if (style !== null && style !== undefined) {
      opacity = style.opacity;
    }
    return opacity === "0";
  });
}

/** Text of the first open modal whose text matches `pattern`, or "". */
export function modalSaying(doc, pattern) {
  const modal = openModals(doc).find((candidate) => pattern.test(flattenSpaces(candidate.textContent)));
  if (!modal) {
    return "";
  }
  return flattenSpaces(modal.textContent);
}

/**
 * Close every stray modal; returns {seen, left, texts}. Escape on the document clears the
 * alert queue (canBeDismissedEasily alerts have no button). A modal still up after that gets
 * its close IconButton, else its OK/Close button, else its backdrop, else Escape on its root.
 * Call it at the start of a verb only: mid-flow it would cancel our own confirmation.
 */
export async function dismissModal(sleep, doc, rounds = 4) {
  const texts = openModals(doc).map((modal) => flattenSpaces(modal.textContent).slice(0, 120));
  if (!texts.length) {
    return { seen: 0, left: 0, texts };
  }
  keyDownOnPage(doc, "Escape", "Escape");
  for (let round = 0; round < rounds; round++) {
    const open = openModals(doc);
    if (!open.length) {
      break;
    }
    const modal = open[open.length - 1];
    const closeIcon = modal.querySelector(".MuiIconButton-root");
    const okButton = modalCloseButton(modal);
    const backdrop = modal.querySelector(".MuiBackdrop-root");
    if (closeIcon) {
      click(closeIcon);
    } else if (okButton) {
      click(okButton);
    } else if (backdrop) {
      click(backdrop);
    } else {
      const props = reactProps(modal);
      if (props && typeof props.onKeyDown === "function") {
        props.onKeyDown(fakeEvent(modal, "keydown", { key: "Escape", code: "Escape" }));
      } else {
        modal.remove();
      }
    }
    await sleep(50);
  }
  return { seen: texts.length, left: openModals(doc).length, texts };
}

/** A modal's OK, else Close, else Cancel button, or null. */
function modalCloseButton(modal) {
  const okButton = findButton(modal, "OK");
  if (okButton) {
    return okButton;
  }
  const closeButton = findButton(modal, "Close");
  if (closeButton) {
    return closeButton;
  }
  return findButton(modal, "Cancel");
}

/** Yes-words of the game's confirmation modals. Suppressed in Options, none is normal. */
export const CONFIRM_LABELS = ["Purchase", "Confirm", "Travel", "Yes"];

/**
 * Press the yes-button of an open modal, never a page button (a page-wide fallback can
 * press a non-modal Purchase). `named` (optional) must appear in the modal's text. True
 * when a modal was answered and went away.
 */
export async function confirmModal(sleep, doc, opts = {}) {
  let labels = opts.labels;
  if (!labels) {
    labels = CONFIRM_LABELS;
  }
  let tries = opts.tries;
  if (tries === undefined || tries === null) {
    tries = 20;
  }
  let named = "";
  if (opts.named) {
    named = String(opts.named);
  }
  const found = await waitUntil(sleep, () => {
    for (const modal of openModals(doc)) {
      if (named && !flattenSpaces(modal.textContent).includes(named)) {
        continue;
      }
      const yesButton = gameButtons(modal).find((button) => labels.includes(flattenSpaces(button.textContent)));
      if (yesButton) {
        return yesButton;
      }
    }
    return null;
  }, tries);
  if (!found) {
    return false;
  }
  const modal = found.closest('[class*="MuiModal-root"]');
  click(found);
  // Closed is how a modal says it was answered (a check, not a held node to act on).
  await waitUntil(sleep, () => !openModals(doc).includes(modal), 20);
  return true;
}

/** React-controlled input: prototype setter + input event (plain .value is ignored). */
export function setInput(doc, element, value) {
  if (!element) {
    return false;
  }
  const view = doc.defaultView;
  let proto;
  if (element instanceof view.HTMLTextAreaElement) {
    proto = view.HTMLTextAreaElement.prototype;
  } else {
    proto = view.HTMLInputElement.prototype;
  }
  const setter = Object.getOwnPropertyDescriptor(proto, "value");
  if (!setter || typeof setter.set !== "function") {
    return false;
  }
  setter.set.call(element, String(value));
  element.dispatchEvent(new view.Event("input", { bubbles: true }));
  return true;
}

/** An input by placeholder (the game labels its number boxes that way). */
export function findInput(root, placeholder) {
  const input = root.querySelector(`input[placeholder="${placeholder}"]`);
  if (input) {
    return input;
  }
  return null;
}

// ---- page trips
/** WorkInProgressRoot.tsx: leaves focus and KEEPS the work. "Stop ..." is never pressed. */
export const UNFOCUS_LABEL = "Do something else simultaneously";
/** CharacterOverview.tsx: focuses unfocused work. */
export const FOCUS_LABEL = "Focus";

export function isWorkFocused(doc) {
  if (!doc) {
    return false;
  }
  return Boolean(attemptOr(() => findButton(doc, UNFOCUS_LABEL), null));
}

/** A button inside the character overview (react-draggable, so findButton skips it). */
export function overviewButton(doc, label) {
  if (!doc) {
    return null;
  }
  const hook = attemptOr(() => doc.querySelector("#overview-hack-hook"), null);
  if (!hook) {
    return null;
  }
  const panel = attemptOr(() => hook.closest("[class*='react-draggable']"), null);
  if (!panel) {
    return null;
  }
  const button = [...panel.querySelectorAll("button")].find((candidate) => flattenSpaces(candidate.textContent) === label);
  if (button) {
    return button;
  }
  return null;
}

/** BladeburnerCinematic.tsx (CinematicText.tsx button): BN6/BN7's story page ends on this button and hides the sidebar till pressed. */
export const CINEMATIC_LABEL = "Continue...";

/** The sidebar is drawn (SidebarRoot.tsx: the game's one Drawer): a page every verb can leave from. */
export function sidebarShown(doc) {
  return Boolean(attemptOr(() => doc.querySelector(".MuiDrawer-root"), null));
}

/** An infiltration's way out, only while the sidebar is gone: Cancel, else Sell for. False with the sidebar up. */
function infiltrationExit(doc) {
  if (sidebarShown(doc)) {
    return false;
  }
  const cancelButton = findButtonStarting(doc, "Cancel");
  if (cancelButton) {
    return cancelButton;
  }
  return findButtonStarting(doc, "Sell for");
}

/** The button that leaves a page without the sidebar, or a falsy value when none shows. */
function exitButton(doc) {
  const unfocusButton = findButton(doc, UNFOCUS_LABEL);
  if (unfocusButton) {
    return unfocusButton;
  }
  const cinematicButton = findButton(doc, CINEMATIC_LABEL);
  if (cinematicButton) {
    return cinematicButton;
  }
  return infiltrationExit(doc);
}

/** Leave a page that hides the sidebar (GameRoot.tsx withSidebar false): focused Work, the BN6/7 cinematic, an
 * infiltration (Intro's Cancel, the run's Cancel Infiltration, Victory's Sell: Infiltration.ts cancel() goes to the City;
 * these labels only while the sidebar, SidebarRoot.tsx's one Drawer, is gone). True when it clicked. */
export function leaveFocusedWork(doc) {
  if (!doc) {
    return false;
  }
  const button = attemptOr(() => exitButton(doc), null);
  if (!button) {
    return false;
  }
  click(button);
  return true;
}

/** Click the sidebar's Terminal. False on a focused Work page (the sidebar draws later). */
export function goToTerminal(doc) {
  if (!doc) {
    return false;
  }
  if (leaveFocusedWork(doc)) {
    return false;
  }
  const link = attemptOr(() => findByText(doc, "Terminal"), null);
  if (!link) {
    return false;
  }
  click(link);
  return true;
}

/**
 * Open a sidebar page and wait for `ready` (something only that page draws, never a word:
 * the sidebar shows every label on every page and marks the open one only by a tss class).
 */
export async function openPage(sleep, doc, label, ready, tries = 40) {
  if (leaveFocusedWork(doc)) {
    await waitUntil(sleep, () => !isWorkFocused(doc), tries);
  }
  if (attemptOr(ready, null)) {
    return true;
  }
  const entry = await waitUntil(sleep, () => findByText(doc, label), tries);
  if (!entry) {
    return false;
  }
  click(entry);
  return Boolean(await waitUntil(sleep, ready, tries));
}

/** Suffix multipliers of formatNumber.ts. */
const SUFFIX_VALUES = {
  "": 1,
  k: 1e3,
  m: 1e6,
  b: 1e9,
  t: 1e12,
  q: 1e15,
  Q: 1e18,
  s: 1e21,
  S: 1e24,
  o: 1e27,
  n: 1e30,
};

/** Parse "1.234k", "$2.5b", "1,234" into a number; NaN when unreadable. */
export function parseAmount(text) {
  // formatNumber.ts suffixes are case-sensitive: q is 1e15, Q is 1e18
  let value = text;
  if (!value) {
    value = "";
  }
  const cleaned = String(value).replace(/[$,\s]/g, "");
  const parts = cleaned.match(/^(-?[\d.]+(?:[eE][+-]?\d+)?)([kmbtqQsSon]?)$/);
  if (!parts) {
    return NaN;
  }
  const multiplier = SUFFIX_VALUES[parts[2]];
  const amount = Number(parts[1]) * multiplier;
  if (Number.isFinite(amount)) {
    return amount;
  }
  return NaN;
}
