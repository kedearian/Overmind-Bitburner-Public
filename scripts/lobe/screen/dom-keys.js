// lobe/screen/dom-keys.js: keystrokes infiltration believes. 0 GB. Infiltration only.
// InfiltrationRoot.tsx fails a run on `!isTrusted || !(e instanceof KeyboardEvent)`. The hook
// wraps doc.addEventListener: a keydown listener added after it gets a middleman that hands an
// untrusted event over as a trusted-looking copy (methods rebound to the real event, prototype
// KeyboardEvent). Idempotent per document; removal is
// wrapped too, so the game's removeEventListener(cb) finds its middleman. Real keys pass as is.
// Gotcha: only listeners added AFTER the hook are wrapped: install before the run starts.

const MARK = "__osTrustedKeydown";

/** The capture flag of addEventListener options (a boolean or an options object). */
function captureFlag(options) {
  if (typeof options === "boolean") {
    return options;
  }
  return Boolean(options && options.capture);
}

/** Install the hook once per document. Returns true when this call installed it. */
export function installTrustedKeydown(doc) {
  if (doc[MARK]) {
    return false;
  }
  doc[MARK] = true;
  const view = doc.defaultView;
  const realAdd = doc.addEventListener.bind(doc);
  const realRemove = doc.removeEventListener.bind(doc);
  const registry = new WeakMap(); // callback -> Map(capture -> middleman)

  doc.addEventListener = function (type, callback, options) {
    if (type !== "keydown" || typeof callback !== "function") {
      return realAdd(type, callback, options);
    }
    const capture = captureFlag(options);
    let byCapture = registry.get(callback);
    if (!byCapture) {
      byCapture = new Map();
      registry.set(callback, byCapture);
    }
    let middleman = byCapture.get(capture);
    if (!middleman) {
      const once = Boolean(options && typeof options === "object" && options.once);
      middleman = function (event) {
        if (once && byCapture.get(capture) === middleman) {
          byCapture.delete(capture);
        }
        if (event.isTrusted) {
          return callback(event);
        }
        const standIn = {};
        for (const key in event) {
          const value = event[key];
          if (typeof value === "function") {
            standIn[key] = value.bind(event);
          } else {
            standIn[key] = value;
          }
        }
        standIn.isTrusted = true;
        Object.setPrototypeOf(standIn, view.KeyboardEvent.prototype);
        return callback(standIn);
      };
      byCapture.set(capture, middleman);
    }
    return realAdd(type, middleman, options);
  };

  doc.removeEventListener = function (type, callback, options) {
    if (type !== "keydown" || typeof callback !== "function") {
      return realRemove(type, callback, options);
    }
    const capture = captureFlag(options);
    const byCapture = registry.get(callback);
    let middleman = undefined;
    if (byCapture) {
      middleman = byCapture.get(capture);
    }
    if (!middleman) {
      return realRemove(type, callback, options); // added before the hook
    }
    byCapture.delete(capture);
    if (!byCapture.size) {
      registry.delete(callback);
    }
    return realRemove(type, middleman, options);
  };
  return true;
}

/** One keystroke as KeyboardEventKey.ts names it (" ", "ArrowUp", "7"). Hook first. */
export function pressKey(doc, key) {
  const view = doc.defaultView;
  doc.dispatchEvent(new view.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
}
