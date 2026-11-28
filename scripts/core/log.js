// core/log.js: decision lines, script log, terminal, error records. 0 GB.
// One greppable shape everywhere: `[who] chose X because k=v ...`.
// Errors go to the ERRORS queue as `error` messages; the brain files them on home.
// Gotchas: `decide` keeps its "last choice" per topic in the closure, never in module
// state (the game shares module instances between scripts). Reporting never throws.

import { PORT, BODY_VERSION, makeEnvelope, post } from "/core/ports.js";

// `who` takes every name a writer uses: lobes (hgw), drones (drone:copy), the brain's parts (brain/screenQueue)
export const DECISION_PATTERN = /^\[([A-Za-z0-9:\/_.-]+)\] chose (\S+) because (.+)$/;

/** A value with no spaces, so the line splits on spaces. */
function word(value) {
  if (value === null || value === undefined) {
    return "?";
  }
  let text;
  if (typeof value === "number" && !Number.isInteger(value)) {
    text = String(Math.round(value * 1000) / 1000);
  } else if (typeof value === "object") {
    // an object prints its `why`, else its JSON
    if (typeof value.why === "string" && value.why) {
      text = value.why;
    }
    else {
      text = JSON.stringify(value);
    }
  } else {
    text = String(value);
  }
  const joined = text.trim().replace(/\s+/g, "_");
  if (joined) {
    return joined;
  }
  return "-";
}

/** `because` is {k: v} (order kept) or a ready "k=v k=v" string. */
export function decisionLine(who, choice, because) {
  let why;
  if (typeof because === "string") {
    why = because.trim();
  } else {
    const pairs = [];
    let fields = because;
    if (!fields) {
      fields = {};
    }
    for (const [key, value] of Object.entries(fields)) {
      pairs.push(`${key}=${word(value)}`);
    }
    why = pairs.join(" ");
  }
  if (!why) {
    why = "why=none";
  }
  return `[${who}] chose ${word(choice)} because ${why}`;
}

/** {who, choice, because: {k: v}} or null. */
export function parseDecision(line) {
  let lineText = line;
  if (!lineText) {
    lineText = "";
  }
  const found = String(lineText).match(DECISION_PATTERN); // not RE.exec: the bare name bills ns.exec
  if (!found) {
    return null;
  }
  const because = {};
  for (const part of found[3].split(" ")) {
    const equalsAt = part.indexOf("=");
    if (equalsAt > 0) {
      because[part.slice(0, equalsAt)] = part.slice(equalsAt + 1);
    }
  }
  return { who: found[1], choice: found[2], because };
}

/** The message of an error, whatever was thrown. */
export function errorMessage(err) {
  if (err === null || err === undefined) {
    return "unknown error";
  }
  if (typeof err === "string") {
    return err;
  }
  if (typeof err === "object" && "message" in err && err.message) {
    return String(err.message);
  }
  return String(err);
}

/** First three stack frames, trimmed. */
export function errorStack(err) {
  let stackText = "";
  if (err && typeof err === "object" && err.stack) {
    stackText = String(err.stack);
  }
  const frames = stackText.split("\n").slice(1, 4);
  const trimmed = frames.map((frame) => frame.trim().replace(/^at /, ""));
  return trimmed.filter(Boolean);
}

/** `HH:MM:SS` of a time (local). */
export function clockText(at = Date.now()) {
  return new Date(at).toTimeString().slice(0, 8);
}

/** An `error` body. */
export function errorBody(where, err, host, dropped = 0) {
  const whereText = String(where);
  const message = errorMessage(err);
  const stack = errorStack(err);
  let hostName = host;
  if (!hostName) {
    hostName = "?";
  }
  return {
    formatVersion: BODY_VERSION.error,
    where: whereText,
    errorText: message,
    stack,
    host: String(hostName),
    dropped,
  };
}

/**
 * A logger for one script. `ctx` is its envelope context {pid, boot, epoch, messageNumber}; share it
 * with any other sender in the process so `messageNumber` stays one counter.
 */
export function makeLog(ns, who, host, ctx = {}) {
  const lastChoice = new Map();
  let dropped = 0;
  function info(text) {
    try {
      ns.print(`${clockText()} ${text}`);
    } catch {
      // the log window is optional
    }
  }
  return {
    info,
    /** Logs (and returns) the line only when the choice for `topic` changed; else null. */
    decide(topic, choice, because, force = false) {
      const key = String(topic);
      if (!force && lastChoice.get(key) === String(choice)) {
        return null;
      }
      lastChoice.set(key, String(choice));
      const line = decisionLine(who, choice, because);
      info(line);
      return line;
    },
    term(text) {
      try {
        ns.tprint(`[os:${who}] ${text}`);
      } catch {
        // never throws
      }
    },
    /** Posts an `error` to ERRORS; a full queue is counted and told with the next one. */
    error(where, err) {
      info(`ERROR ${where}: ${errorMessage(err)}`);
      const body = errorBody(
        where,
        err,
        host,
        dropped,
      );
      const msg = makeEnvelope(
        "error",
        who,
        "brain",
        body,
        ctx,
      );
      const ok = post(ns, PORT["ERRORS"], msg);
      if (ok) {
        dropped = 0;
      }
      else {
        dropped = dropped + 1;
      }
      return ok;
    },
  };
}
