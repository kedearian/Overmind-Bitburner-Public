// lobe/eye/dock.js: the Eye's dock under the game's character overview, its place and size. 0 GB.
// Mount: one ReactDOM root a dock div, the game's own React (paint.js draws).
// Gotchas: the page comes only through eval("document") (a `document` name bills 25 GB);
// `#os-eye-dock` must stay in the screen lobe's OURS so its text search never clicks us.
// Every function here swallows page errors: a missing overview or style gives the fallback place.

export const DOCK_ID = "os-eye-dock";
const ANCHOR_SLACK_PX = 12;

/** The game page, or null (tests and a headless run). */
export function gamePage() {
  try {
    const doc = eval("document");
    if (doc && typeof doc.createElement === "function") {
      return doc;
    }
    return null;
  } catch {
    return null;
  }
}

/** Dock place when the overview isn't on the page: the top right corner. */
export function fallbackAnchor(screenH = 800, screenW = 0) {
  return {
    top: 12,
    right: 12,
    width: 260,
    bar: null,
    zIndex: 1500,
    screenH,
    screenW,
    found: false,
  };
}

/** The overview panel: the first position-fixed ancestor of "overview-extra-hook-0", or null. */
export function findOverview(doc, page) {
  const hook = doc.getElementById("overview-extra-hook-0");
  let el = null;
  if (hook) {
    el = hook.parentElement;
  }
  while (el && el !== doc.body) {
    if (page.getComputedStyle(el).position === "fixed") {
      return el;
    }
    el = el.parentElement;
  }
  return null;
}

/** The dock's place from the overview: top = its bottom, same right edge, width and zIndex. */
export function readAnchor(el) {
  try {
    const doc = el.ownerDocument;
    let page = null;
    if (doc) {
      page = doc.defaultView;
    }
    if (!page || typeof page.getComputedStyle !== "function") {
      return fallbackAnchor();
    }
    let screenH = Number(page.innerHeight);
    if (!screenH) {
      screenH = 800;
    }
    let screenW = Number(page.innerWidth);
    if (!screenW) {
      screenW = 0;
    }
    const panel = findOverview(doc, page);
    if (!panel) {
      return fallbackAnchor(screenH, screenW);
    }
    const box = panel.getBoundingClientRect();
    if (!(box.width > 0 && box.height > 0)) {
      return fallbackAnchor(screenH, screenW);
    }
    const panelZ = parseInt(page.getComputedStyle(panel).zIndex, 10);
    const left = Math.round(box.left);
    const hook = doc.getElementById("overview-extra-hook-0");
    let fontPx = 0;
    if (hook) {
      let hookFont = parseFloat(page.getComputedStyle(hook).fontSize);
      if (!hookFont) {
        hookFont = 0;
      }
      fontPx = Math.round(hookFont * 100) / 100;
    }
    let zIndex = 1500;
    if (Number.isFinite(panelZ)) {
      zIndex = panelZ;
    }
    // with no screen width the right edge counts as the screen edge
    let screenRight = screenW;
    if (!screenRight) {
      screenRight = box.right;
    }
    return {
      top: Math.round(box.bottom),
      right: Math.max(0, Math.round(screenRight - box.right)),
      width: Math.round(box.width),
      bar: {
        top: Math.round(box.bottom),
        left,
        width: Math.round(box.right) - left,
        fontPx,
      },
      zIndex,
      screenH,
      screenW,
      found: true,
    };
  } catch {
    return fallbackAnchor();
  }
}

export function sameBar(first, second) {
  if (!first || !second) {
    return first === second;
  }
  return first.top === second.top && first.left === second.left && first.width === second.width &&
    first.fontPx === second.fontPx;
}

export function sameAnchor(first, second) {
  if (!first || !second) {
    return false;
  }
  if (first.top !== second.top || first.right !== second.right || first.width !== second.width) {
    return false;
  }
  if (!sameBar(first.bar, second.bar)) {
    return false;
  }
  return first.zIndex === second.zIndex && first.screenH === second.screenH && first.screenW === second.screenW;
}

/** Height in px of `maxLines` lines of the game font, plus the frame's padding. */
export function dockHeightPx(fontPx, maxLines) {
  let size = 14;
  if (Number(fontPx) > 0) {
    size = Number(fontPx);
  }
  let wantedLines = Number(maxLines);
  if (!wantedLines) {
    wantedLines = 34;
  }
  const lines = Math.max(16, wantedLines);
  return Math.ceil(lines * size * 1.25 + 24);
}

/**
 * The next place from the last place and a new reading. The overview's width follows its
 * text, so `right`/`width` wiggles under ANCHOR_SLACK_PX keep the old place (no jitter);
 * a drag (top moved > 2 px), a new screen size or zIndex takes the reading as is.
 */
export function steadyAnchor(old, next) {
  if (!old || !next) {
    return next;
  }
  if (Math.abs(next.top - old.top) > 2) {
    return next;
  }
  if (next.screenH !== old.screenH || next.screenW !== old.screenW) {
    return next;
  }
  if (next.zIndex !== old.zIndex || next.found !== old.found) {
    return next;
  }
  const rightWiggle = Math.abs(next.right - old.right) < ANCHOR_SLACK_PX;
  const widthWiggle = Math.abs(next.width - old.width) < ANCHOR_SLACK_PX;
  let place = next;
  if (rightWiggle && widthWiggle) {
    place = { ...old, bar: next.bar };
  }
  if (sameAnchor(old, place)) {
    return old;
  }
  return place;
}

/** Watch page resize, overview resize and the keyboard (eye.js keyOf: Escape collapses). Returns the cleanup. */
export function watchDock(el, redraw, onEscape) {
  const undo = [];
  try {
    const doc = el.ownerDocument;
    const page = doc.defaultView;
    function onResize() {
      try {
        redraw();
      } catch {
        // the next tick redraws
      }
    }
    page.addEventListener("resize", onResize);
    undo.push(() => page.removeEventListener("resize", onResize));
    // the Eye sorts the key (eye.js keyOf)
    function onKey(event) {
      try {
        if (event) {
          onEscape(event);
        }
      } catch {
        // ignore
      }
    }
    doc.addEventListener("keydown", onKey);
    undo.push(() => doc.removeEventListener("keydown", onKey));
    let panel = null;
    if (typeof page.getComputedStyle === "function") {
      panel = findOverview(doc, page);
    }
    if (panel && typeof page.ResizeObserver === "function") {
      const watcher = new page.ResizeObserver(onResize);
      watcher.observe(panel);
      undo.push(() => watcher.disconnect());
    }
  } catch {
    // watch what we can; every tick repaints anyway
  }
  return () => {
    for (const undoStep of undo) {
      try {
        undoStep();
      } catch {
        // gone
      }
    }
  };
}

/** The game's React pair, or null (a headless run, the RAM walk). */
export function gameReact() {
  const react = globalThis.React;
  const reactDom = globalThis.ReactDOM;
  if (!react || typeof react.createElement !== "function") {
    return null;
  }
  if (!reactDom) {
    return null;
  }
  if (typeof reactDom.createRoot === "function" || typeof reactDom.render === "function") {
    return reactDom;
  }
  return null;
}

/**
 * Mount a fresh dock div with its React root on el.osEyeRoot (any dock an earlier start left
 * behind goes first). createRoot when the game has it, else the older render.
 */
export function mountDock(doc) {
  unmountDock(doc);
  const el = doc.createElement("div");
  el.id = DOCK_ID;
  doc.body.appendChild(el);
  const reactDom = gameReact();
  if (reactDom && typeof reactDom.createRoot === "function") {
    el.osEyeRoot = reactDom.createRoot(el);
  } else if (reactDom) {
    el.osEyeRoot = {
      render: (node) => {
        return reactDom.render(node, el);
      },
      unmount: () => {
        return reactDom.unmountComponentAtNode(el);
      },
    };
  }
  startWatchdog(doc, el);
  return el;
}

/** Milliseconds as whole seconds, like "12s". */
function secondsText(ms) {
  return `${Math.round(ms / 1000)}s`;
}

/**
 * The page's own heartbeat: a dead Eye leaves its dock up with the last frame. A page timer, not the
 * script, reads the paint stamp step() writes and paints an alarm bar over the dock's top edge. A dead
 * brain while the Eye lives is the bar's BRAIN ABSENT.
 * An install kills the Eye with every script: its last paint saw the sequence (dataset.installAt), so for
 * installMs the bar says the swarm is restarting, amber; past that the real alarms come back.
 */
export function startWatchdog(doc, el, eyeMs = 10e3, installMs = 180e3) {
  if (!doc) {
    return;
  }
  const page = doc.defaultView;
  if (!page || typeof page.setInterval !== "function") {
    return;
  }
  const alarmId = `${DOCK_ID}-alarm`;
  const timerId = page.setInterval(() => {
    try {
      let bar = doc.getElementById(alarmId);
      // a dock that is gone, or not the page's dock any more (an old Eye's left beside the live one), stops its
      // alarm: else an orphan reads its own stale stamps and keeps INSTALL/EYE STOPPED up over a live Eye
      if (!el.isConnected || doc.getElementById(DOCK_ID) !== el) {
        page.clearInterval(timerId);
        if (bar && bar.dataset.owner === String(timerId)) {
          bar.remove();
        }
        return;
      }
      const now = Date.now();
      let paintAt = Number(el.dataset.paintAt);
      if (!paintAt) {
        paintAt = 0;
      }
      let installAt = Number(el.dataset.installAt);
      if (!installAt) {
        installAt = 0;
      }
      const sincePaint = now - paintAt;
      let restarting = false;
      if (paintAt && sincePaint > eyeMs && installAt > 0 && paintAt - installAt < eyeMs && sincePaint <= installMs) {
        restarting = true;
      }
      let why = "";
      if (restarting) {
        why = `INSTALL: swarm restarting ${secondsText(sincePaint)} (alarms back after ${secondsText(installMs)})`;
      } else if (paintAt && sincePaint > eyeMs) {
        why = `EYE STOPPED ${secondsText(sincePaint)} ago: data below is old (run os-brain.js)`;
      }
      if (!why) {
        if (bar) {
          bar.remove();
        }
        return;
      }
      if (!bar) {
        bar = doc.createElement("div");
        bar.id = alarmId;
        bar.dataset.owner = String(timerId);
        Object.assign(bar.style, {
          position: "fixed",
          color: "#fff",
          font: "bold 12px monospace",
          padding: "2px 6px",
          pointerEvents: "none",
        });
        doc.body.appendChild(bar);
      }
      const box = el.getBoundingClientRect();
      let dockZ = Number(el.style.zIndex);
      if (!dockZ) {
        dockZ = 1000;
      }
      Object.assign(bar.style, {
        top: `${Math.max(0, box.top - 18)}px`,
        left: `${box.left}px`,
        width: `${box.width}px`,
        zIndex: String(dockZ + 1),
        boxSizing: "border-box",
      });
      if (restarting) {
        bar.style.background = "#8a5a00";
      } else {
        bar.style.background = "#b00020";
      }
      bar.textContent = why;
    } catch {
      // the next tick tries again
    }
  }, 2000);
}

/** Unmount the dock's root and remove its div. Safe with no dock. */
export function unmountDock(doc) {
  // every dock by that id: two Eyes overlapping (a restart, an install) can leave two, and the first wins the id
  if (!doc) {
    return;
  }
  let el = doc.getElementById(DOCK_ID);
  let count = 0;
  while (el && count < 8) {
    try {
      if (el.osEyeRoot) {
        el.osEyeRoot.unmount();
      }
    } catch {
      // remove the div in any case
    }
    try {
      el.remove();
    } catch {
      return;
    }
    el = doc.getElementById(DOCK_ID);
    count++;
  }
}

/** Width open: sidebar 14ch + detail 64ch plus their padding. */
export const EXPANDED_WIDTH = "calc(14ch + 26px + 64ch + 40px)";

/**
 * Fixed-position style for the dock at `anchor`. Collapsed: the bar, exactly as wide as the
 * overview (its items wrap). Open: EXPANDED_WIDTH (never under the overview's), a fixed height
 * (the room under the overview, capped at maxLines) so ticks never make it jump.
 */
export function placeDock(el, anchor, expanded, maxLines, font = null) {
  let place = anchor;
  if (!place) {
    place = fallbackAnchor();
  }
  const bar = place.bar;
  const style = el.style;
  style.position = "fixed";
  style.zIndex = String(place.zIndex);
  style.top = `${place.top}px`;
  style.right = `${place.right}px`;
  style.boxSizing = "border-box";
  if (expanded) {
    style.width = `max(${place.width}px, ${EXPANDED_WIDTH})`;
  } else {
    let barWidth = place.width;
    if (bar && bar.width) {
      barWidth = bar.width;
    }
    style.width = `${barWidth}px`;
  }
  style.maxWidth = `calc(100vw - ${place.right}px - 8px)`;
  if (expanded) {
    let barFontPx = bar;
    if (bar) {
      barFontPx = bar.fontPx;
    }
    const linesHeight = dockHeightPx(barFontPx, maxLines);
    const roomHeight = Math.max(120, place.screenH - place.top - 8);
    style.height = `${Math.min(linesHeight, roomHeight)}px`;
  } else {
    style.height = "";
  }
  if (expanded) {
    style.display = "flex";
  } else {
    style.display = "block";
  }
  style.flexDirection = "column";
  style.overflow = "hidden";
  // the game's own monospace (ns.ui.getStyles), so a ch here is a ch in the pane
  if (font) {
    style.fontFamily = font;
  } else {
    style.fontFamily = "monospace";
  }
  if (bar && bar.fontPx) {
    style.fontSize = `${bar.fontPx}px`;
  } else {
    style.fontSize = "12px";
  }
  style.whiteSpace = "normal";
}
