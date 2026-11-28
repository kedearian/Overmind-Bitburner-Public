// brain/inbox.js: drain INBOX and ERRORS, file what came in.
// up/report/done/bye go to brain/lobes.js; report `log` rows to state/lobe/<lobe>-<box>.txt
// (decision rows also to state/os-decisions.txt, unless BOX_ONLY_CHOICES or marked log=node); `keep` to state/lobe/<lobe>-keep.txt;
// errors to state/os-errors.txt; Eye `request`s to the handlers the brain owns, each
// answered in `answers` (WORLD) plus one decision line.
// Gotchas: one read+write per file per pass however many rows arrive (a 50-entry burst is
// one drain); the brain is the only writer under state/.

import { PORT, drain, openEnvelope } from "/core/ports.js";
import { appendRing, writeJson } from "/core/state.js";
import { decisionLine, parseDecision } from "/core/log.js";
import { onLobeUp, onLobeReport, onJobDone, onLobeBye } from "/brain/lobes.js";
import { BRIBE_PER_REP } from "/brain/rules.js";
import { addGainedRep } from "/brain/jobs.js";
import { textOrEmptyIfFalsy } from "/core/helpers.js";

export const DECISIONS_FILE = "state/os-decisions.txt";
export const ERRORS_FILE = "state/os-errors.txt";
export const JOBS_FILE = "state/os-jobs.txt"; // the drones' done rows, the screen lobe's jobs box shape (audit only)
// games: the go lobe's games box keeps a node's games (6 h at 260 games an hour is 1,560): the bonus curve of each cycle
export const RING_LINES = {
  decisions: 600,
  errors: 200,
  box: 400,
  games: 2000,
};
export const MAX_KEEP_BYTES = 32768;
const KINDS = ["up", "report", "done", "bye", "request"];
/** Per-host choices stay in the lobe's own box: one line per target per restart would fill the shared ring
 *  in about 6 min. Lobe -> choice pattern; anything else still goes to the shared log. */
export const BOX_ONLY_CHOICES = { hgw: /^(prep|deny|deny-prep|weaken|hack|grow|drain)-/, go: /^reroll$/, stock: /^pushForecast$/ };
/** A line for the shared ring: not a BOX_ONLY_CHOICES choice, and not marked `log=node` by its lobe (dnet's pushes, holds and rows,
 *  the corp's bribes: these stay in the lobe's own box). */
function isSharedLine(lobe, line) {
  const parsed = parseDecision(line);
  if (!parsed) {
    return true;
  }
  const boxOnlyPattern = BOX_ONLY_CHOICES[lobe];
  if (boxOnlyPattern && boxOnlyPattern.test(parsed.choice)) {
    return false;
  }
  if (parsed.because.log === "node") {
    return false;
  }
  return true;
}
/** Screen black boxes WORLD view.boxes carries for the Eye: rows kept per box. */
export const BOX_VIEW_ROWS = { infil: 10, casino: 10, augs: 5 };

/**
 * The Eye's boxes from the box files at boot: the last BOX_VIEW_ROWS rows the screen lobe filed, so a brain
 * restart (every deploy) keeps the INFIL, CASINO and aug-try logs instead of blanking them until the next run.
 */
export function seedBoxes(ns, since = 0) {
  const result = {};
  for (const box of Object.keys(BOX_VIEW_ROWS)) {
    let rows = [];
    let text = "";
    try {
      text = ns.read(boxFile("screen", box));
      if (!text) {
        text = "";
      }
    } catch {
      text = "";
    }
    for (const line of String(text).split("\n")) {
      try {
        let row = null;
        if (line) {
          row = JSON.parse(line);
        }
        if (row && typeof row === "object" && Number(row.at) >= since) {
          rows.push(row);
        }
      } catch {
        // a torn line
      }
    }
    rows.sort(compareByAt);
    rows = rows.slice(-BOX_VIEW_ROWS[box]);
    if (rows.length) {
      result[box] = rows;
    }
  }
  return result;
}

/** A row's `at` time as a number, 0 when it has none. */
function atOf(row) {
  const at = Number(row.at);
  if (!at) {
    return 0;
  }
  return at;
}

/** Sort rows by their `at` time, oldest first. */
function compareByAt(first, second) {
  return atOf(first) - atOf(second);
}

/** A name with every character other than a letter, digit or dash turned into "_". */
function safeName(text) {
  return String(text).replace(/[^a-z0-9-]/gi, "_");
}

export function boxFile(lobe, box) {
  return `state/lobe/${safeName(lobe)}-${safeName(box)}.txt`;
}

export function keepFile(lobe) {
  return `state/lobe/${safeName(lobe)}-keep.txt`;
}

function isoTime(at) {
  return new Date(at).toISOString();
}

/** A drone done's short why: its result when it went, else the reason it gave. */
function jobWhy(body) {
  if (body.ok === true) {
    let shown = {};
    if (body.data) {
      shown = body.data.result;
      if (!shown) {
        shown = body.data;
      }
    }
    return JSON.stringify(shown).slice(0, 160);
  }
  return textOrEmptyIfFalsy(body.why);
}

/** Everything waiting on both queues, opened. Bad messages go to onDrop(key, line). */
export function drainInbox(ns, onDrop = null) {
  const msgs = [];
  for (const raw of drain(ns, PORT["INBOX"])) {
    const opened = openEnvelope(raw, { kinds: KINDS }, onDrop);
    if (opened) {
      msgs.push(opened);
    }
  }
  const errors = [];
  for (const raw of drain(ns, PORT["ERRORS"])) {
    const opened = openEnvelope(raw, { kinds: ["error"] }, onDrop);
    if (opened) {
      errors.push(opened);
    }
  }
  return { msgs, errors };
}

/** An error line: `<iso> <who>@<host> <where>: <msg> | <f1> < <f2> < <f3>`. */
export function errorLine(msg) {
  const body = msg.body;
  let stack = "";
  if (Array.isArray(body.stack)) {
    stack = body.stack.join(" < ");
  } else {
    stack = textOrEmptyIfFalsy(body.stack);
  }
  let lost = "";
  if (body.dropped) {
    lost = ` (+${body.dropped} lost)`;
  }
  let stackPart = "";
  if (stack) {
    stackPart = ` | ${stack}`;
  }
  return `${isoTime(msg.at)} ${msg.from}@${body.host} ${body.where}: ${body.errorText}${lost}${stackPart}`;
}

/**
 * File one drained batch. `S` = {lobeTable, epoch, nodeKey, answers, errorsView};
 * `handlers` = {cmd: (data, msg, S, now) => {accepted, why}}. Returns the pass's events.
 */
export function fileBatch(ns, brainState, batch, now, handlers = {}) {
  const events = {
    ups: [],
    reports: [],
    dones: [],
    byes: [],
    requests: [],
    errors: 0,
    keeps: [],
  };
  const files = new Map();

  function addLine(path, line) {
    if (!files.has(path)) {
      files.set(path, []);
    }
    files.get(path).push(line);
  }

  function addDecision(line, at) {
    addLine(DECISIONS_FILE, `${isoTime(at)} ${line}`);
  }

  /** An error line into the error ring and the Eye's last five. */
  function fileError(line) {
    addLine(ERRORS_FILE, line);
    let shownErrors = brainState.errorsView;
    if (!shownErrors) {
      shownErrors = [];
    }
    brainState.errorsView = [...shownErrors, line].slice(-5);
  }

  /** A lobe's log rows (a report's, or a bye's last words) into its box files and the shared decisions. */
  function fileLog(from, log, at) {
    let rows = [];
    if (Array.isArray(log)) {
      rows = log.slice(0, 20);
    }
    for (const row of rows) {
      if (!row || typeof row !== "object") {
        continue;
      }
      let box = row.box;
      if (!box) {
        box = "lobe";
      }
      addLine(boxFile(from, box), JSON.stringify(row));
      // the rep it bought; touch: the faction lobe's rate restarts past it (tactics.js sampleRep)
      if (Array.isArray(row.bribed) && brainState.factions) {
        let rowAt = Number(row.at);
        if (!rowAt) {
          rowAt = 0;
        }
        addGainedRep(brainState, row.bribed[0], row.bribed[1] / BRIBE_PER_REP, rowAt);
        let touch = Number(row.at);
        if (!touch) {
          touch = at;
        }
        brainState.factions[row.bribed[0]] = { ...brainState.factions[row.bribed[0]], touch: touch };
      }
      if (box === "decisions" && row.line && isSharedLine(from, String(row.line))) {
        let lineAt = row.at;
        if (!lineAt) {
          lineAt = at;
        }
        addDecision(String(row.line), lineAt);
      }
      if (from === "screen" && BOX_VIEW_ROWS[box]) {
        let boxes = brainState.boxes;
        if (!boxes) {
          boxes = {};
        }
        let keptRows = boxes[box];
        if (!keptRows) {
          keptRows = [];
        }
        brainState.boxes = { ...boxes, [box]: [...keptRows, row].slice(-BOX_VIEW_ROWS[box]) };
      }
    }
  }

  for (const msg of batch.msgs) {
    const body = msg.body;
    if (msg.kind === "up") {
      if (onLobeUp(ns, brainState.lobeTable, msg, now).adopted) {
        events.ups.push(msg.from);
      }
    } else if (msg.kind === "report") {
      if (!onLobeReport(brainState.lobeTable, msg, now)) {
        continue;
      }
      events.reports.push(msg.from);
      fileLog(msg.from, body.log, msg.at);
      if (body.keep !== undefined) {
        const keep = {
          formatVersion: 1,
          at: now,
          epoch: brainState.epoch,
          node: brainState.nodeKey,
          data: body.keep,
        };
        if (JSON.stringify(keep).length <= MAX_KEEP_BYTES) {
          writeJson(ns, keepFile(msg.from), keep);
          events.keeps.push(msg.from);
        } else {
          addDecision(decisionLine("brain", "drop-keep", { lobe: msg.from, why: "size" }), now);
          const size = JSON.stringify(keep).length;
          fileError(`${isoTime(now)} brain@home inbox: ${msg.from} keep dropped: ${size} bytes over ${MAX_KEEP_BYTES}`);
        }
      }
    } else if (msg.kind === "done") {
      const record = onJobDone(brainState.lobeTable, msg, now);
      events.dones.push({ from: msg.from, jobRecord: record, body: body });
      if (record && record.kind === "drone") {
        const jobRow = {
          at: now,
          box: "jobs",
          id: record.id,
          commandName: record.tag,
          ok: body.ok === true,
          why: jobWhy(body),
          durationMs: now - record.at,
        };
        addLine(JOBS_FILE, JSON.stringify(jobRow));
      }
    } else if (msg.kind === "bye") {
      fileLog(msg.from, body.log, msg.at); // a lobe's last words
      if (onLobeBye(brainState.lobeTable, msg, now)) {
        events.byes.push(msg.from);
      }
    } else if (msg.kind === "request") {
      const handler = handlers[body.commandName];
      let reply = { accepted: false, why: "unknownCmd" };
      if (typeof handler === "function") {
        try {
          reply = handler(body.data, msg, brainState, now);
          if (!reply) {
            reply = { accepted: false, why: "noAnswer" };
          }
        } catch (error) {
          reply = { accepted: false, why: "threw" };
        }
      }
      const answer = {
        id: String(body.id),
        accepted: reply.accepted === true,
        why: textOrEmptyIfFalsy(reply.why),
        at: now,
      };
      let answers = brainState.answers;
      if (!answers) {
        answers = [];
      }
      brainState.answers = [...answers, answer].slice(-10);
      let choice = "refuse";
      if (answer.accepted) {
        choice = "accept";
      }
      let why = answer.why;
      if (!why) {
        why = "none";
      }
      addDecision(decisionLine("brain", choice, { commandName: body.commandName, id: answer.id, why: why }), now);
      events.requests.push({ commandName: body.commandName, ...answer });
    }
  }
  for (const errorMsg of batch.errors) {
    fileError(errorLine(errorMsg));
    events.errors += 1;
  }
  for (const [path, lines] of files) {
    let maxLines = RING_LINES.box;
    if (path === DECISIONS_FILE) {
      maxLines = RING_LINES.decisions;
    } else if (path === ERRORS_FILE) {
      maxLines = RING_LINES.errors;
    } else if (path === boxFile("go", "games")) {
      maxLines = RING_LINES.games;
    }
    appendRing(ns, path, lines, maxLines);
  }
  return events;
}
