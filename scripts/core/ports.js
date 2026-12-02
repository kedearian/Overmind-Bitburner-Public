// core/ports.js: the synapse map, the envelope, and the five port verbs. 0 GB.
// Every port number lives here; no other file has a literal.
// Shapes: "one" = one writer, `publish` (clear + write, no await between), readers peek;
// "queue" = one reader drains it, writers `post` (tryWrite), never port.write (drops oldest).
// Gotchas: objects cross by structuredClone, so no JSON; no field or function here may be
// named after an ns leaf (test-schemas); no module state (the game shares module instances).

export const BUS_VERSION = 2;
export const NULL_PORT = "NULL PORT DATA";
export const MAX_REPORT_BYTES = 16384; // a REPORT_<lobe> body: the Eye peeks 13 of them a second (kit trims log, then state arrays)

// One row per number, 1-40 (the game has no port 0; the brain owns 1). Spare: 41 and up.
// A removed port leaves its number unused.
export const PORTS = [
  {
    portNumber: 1,
    name: "INBOX",
    shape: "queue",
    writer: "*",
    readers: ["brain"],
  },
  {
    portNumber: 2,
    name: "WORLD",
    shape: "one",
    writer: "brain",
    readers: ["*"],
    staleMs: 30000,
  },
  {
    portNumber: 3,
    name: "ERRORS",
    shape: "queue",
    writer: "*",
    readers: ["brain"],
  },
  {
    portNumber: 4,
    name: "CMD_HGW",
    shape: "queue",
    writer: "brain",
    readers: ["hgw"],
  },
  {
    portNumber: 5,
    name: "CMD_SCREEN",
    shape: "queue",
    writer: "brain",
    readers: ["screen"],
  },
  {
    portNumber: 6,
    name: "CMD_STOCK",
    shape: "queue",
    writer: "brain",
    readers: ["stock"],
  },
  {
    portNumber: 7,
    name: "CMD_GANG",
    shape: "queue",
    writer: "brain",
    readers: ["gang"],
  },
  {
    portNumber: 8,
    name: "CMD_CORP",
    shape: "queue",
    writer: "brain",
    readers: ["corp"],
  },
  {
    portNumber: 9,
    name: "CMD_BLADE",
    shape: "queue",
    writer: "brain",
    readers: ["blade"],
  },
  {
    portNumber: 10,
    name: "CMD_SLEEVE",
    shape: "queue",
    writer: "brain",
    readers: ["sleeve"],
  },
  {
    portNumber: 11,
    name: "CMD_GO",
    shape: "queue",
    writer: "brain",
    readers: ["go"],
  },
  {
    portNumber: 12,
    name: "CMD_DNET",
    shape: "queue",
    writer: "brain",
    readers: ["dnet"],
  },
  {
    portNumber: 13,
    name: "CMD_EYE",
    shape: "queue",
    writer: "brain",
    readers: ["eye"],
  },
  // 14-16 unused
  {
    portNumber: 17,
    name: "CMD_HACKNET",
    shape: "queue",
    writer: "brain",
    readers: ["hacknet"],
  },
  // REPORT_<lobe>: the lobe's latest report body without `log`; the Eye draws its card from it
  {
    portNumber: 18,
    name: "REPORT_HGW",
    shape: "one",
    writer: "hgw",
    readers: ["eye", "brain"],
  },
  {
    portNumber: 19,
    name: "REPORT_SCREEN",
    shape: "one",
    writer: "screen",
    readers: ["eye", "brain"],
  },
  {
    portNumber: 20,
    name: "HGW_SPARE",
    shape: "one",
    writer: "hgw",
    readers: ["worker"],
  },
  {
    portNumber: 21,
    name: "DNET_FIND",
    shape: "queue",
    writer: "worker",
    readers: ["dnet"],
  },
  {
    portNumber: 22,
    name: "DNET_MAZE",
    shape: "one",
    writer: "dnet",
    readers: ["worker"],
  },
  {
    portNumber: 23,
    name: "CORP_REPLY",
    shape: "queue",
    writer: "worker",
    readers: ["corp"],
  },
  {
    portNumber: 24,
    name: "DNET_GEN",
    shape: "one",
    writer: "dnet",
    readers: ["worker"],
  },
  // the Eye's whole view: only the Eye clones it (every lobe peeks WORLD each tick)
  {
    portNumber: 25,
    name: "EYE_VIEW",
    shape: "one",
    writer: "brain",
    readers: ["eye"],
  },
  // the sleeve lobe's hand (sleeve-shop) answers here
  {
    portNumber: 26,
    name: "SLEEVE_REPLY",
    shape: "queue",
    writer: "drone",
    readers: ["sleeve"],
  },
  {
    portNumber: 27,
    name: "REPORT_STOCK",
    shape: "one",
    writer: "stock",
    readers: ["eye", "brain"],
  },
  {
    portNumber: 28,
    name: "REPORT_GANG",
    shape: "one",
    writer: "gang",
    readers: ["eye", "brain"],
  },
  {
    portNumber: 29,
    name: "REPORT_CORP",
    shape: "one",
    writer: "corp",
    readers: ["eye", "brain"],
  },
  {
    portNumber: 30,
    name: "REPORT_BLADE",
    shape: "one",
    writer: "blade",
    readers: ["eye", "brain"],
  },
  {
    portNumber: 31,
    name: "REPORT_SLEEVE",
    shape: "one",
    writer: "sleeve",
    readers: ["eye", "brain"],
  },
  {
    portNumber: 32,
    name: "REPORT_GO",
    shape: "one",
    writer: "go",
    readers: ["eye", "brain"],
  },
  {
    portNumber: 33,
    name: "REPORT_DNET",
    shape: "one",
    writer: "dnet",
    readers: ["eye", "brain"],
  },
  // 34-36 unused
  {
    portNumber: 37,
    name: "REPORT_HACKNET",
    shape: "one",
    writer: "hacknet",
    readers: ["eye", "brain"],
  },
  {
    portNumber: 38,
    name: "REPORT_EYE",
    shape: "one",
    writer: "eye",
    readers: ["eye", "brain"],
  },
  // the faction lobe (lobe/faction.js): the brain's rep goals in, its tactics and progress out
  {
    portNumber: 39,
    name: "CMD_FACTION",
    shape: "queue",
    writer: "brain",
    readers: ["faction"],
  },
  {
    portNumber: 40,
    name: "REPORT_FACTION",
    shape: "one",
    writer: "faction",
    readers: ["eye", "brain"],
  },
];

/** Name -> number: PORT["INBOX"] is 1. */
export const PORT = {};
for (const row of PORTS) {
  PORT[row.name] = row.portNumber;
}

/** Resident lobe -> its command port. A new lobe takes the next free number. */
export const COMMAND_PORTS = {};
for (const row of PORTS) {
  if (row.name.startsWith("CMD_")) {
    COMMAND_PORTS[row.readers[0]] = row.portNumber;
  }
}

/** Lobe -> its report port (the writer). */
export const REPORT_PORTS = {};
for (const row of PORTS) {
  if (row.name.startsWith("REPORT_")) {
    REPORT_PORTS[row.writer] = row.portNumber;
  }
}

/** Body version per kind (order/report `want`/`state` carry their own `formatVersion` inside). */
export const BODY_VERSION = {
  world: 1,
  order: 1,
  job: 1,
  stop: 1,
  up: 1,
  report: 1,
  done: 1,
  bye: 1,
  request: 1,
  error: 1,
};

// Field lists per kind and version: what a reader may rely on. test-schemas checks every
// name against the ns leaf list. `need` = must be present; the rest may be missing.
export const SCHEMAS = {
  envelope: { 1: { need: ["formatVersion", "kind", "from", "to", "pid", "toPid", "boot", "epoch", "messageNumber", "at", "body"] } },
  // rep {faction: [value, at]}: the faction lobe's readings; home {freeGb, farmGb}: home's free RAM for a drone, the dnet farm's grant
  world: { 1: { need: ["formatVersion", "boot", "epoch", "node", "mode", "pass"], optionalFields: ["view", "answers", "rep", "played", "home"] } },
  // optional fields (non-breaking: a reader that skips them still reads the rest):
  // an order may add policy, requests and goals; a report may add keep, pace, doing, value, supply, answers and progress
  order: {
    1: {
      need: ["formatVersion", "orderVersion", "mode", "budget", "horizonHours", "configuration", "want", "keep"],
      optionalFields: ["policy", "requests", "goals", "fraction"],
    },
  }, // goals: optional
  job: { 1: { need: ["formatVersion", "id", "commandName", "data", "deadlineAt"] } },
  stop: { 1: { need: ["formatVersion", "why"] } },
  up: { 1: { need: ["formatVersion", "file", "host", "threads", "stamp", "orderVersion"] } },
  report: { 1: { need: ["formatVersion", "orderVersion", "mode", "why", "spent", "state", "log"], optionalFields: ["keep", "pace", "doing", "value", "supply", "answers", "progress"] } },
  done: { 1: { need: ["formatVersion", "id", "ok", "why", "data"] } },
  bye: { 1: { need: ["formatVersion", "why"], optionalFields: ["log"] } }, // log: the lobe's last rows (brain/inbox.js files them)
  request: { 1: { need: ["formatVersion", "id", "commandName", "data"] } },
  error: { 1: { need: ["formatVersion", "where", "errorText", "stack", "host", "dropped"] } },
  // Nested shapes other parts fill; listed so their names are checked too.
  worldView: { 1: { optionalFields: ["route", "clock", "money", "install", "switches", "ram", "boxes", "lobes", "errors"] } },
  worldLobe: { 1: { optionalFields: ["lobeStatus", "host", "pid", "file", "at", "mode", "why", "doing", "orderChangesPerMinute", "onDemand"] } },
  answer: { 1: { need: ["id", "accepted", "why", "at"] } },
  logRow: { 1: { need: ["box", "at"], optionalFields: ["line"] } },
};

/** The value as a number, or 0 when that number is 0 or NaN. */
function numberOrZero(value) {
  const asNumber = Number(value);
  if (asNumber) {
    return asNumber;
  }
  return 0;
}

/**
 * One envelope. `ctx` is the sender's {pid, boot, epoch, messageNumber, toPid}; messageNumber is bumped in
 * place, so keep one ctx per process.
 */
export function makeEnvelope(kind, from, to, body, ctx = {}) {
  ctx.messageNumber = numberOrZero(ctx.messageNumber) + 1;
  const pid = numberOrZero(ctx.pid);
  const toPid = numberOrZero(ctx.toPid);
  const boot = numberOrZero(ctx.boot);
  const epoch = numberOrZero(ctx.epoch);
  const seq = ctx.messageNumber;
  let at = Number(ctx.at);
  if (!at) {
    at = Date.now();
  }
  return {
    formatVersion: BUS_VERSION,
    kind,
    from,
    to,
    pid,
    toPid,
    boot,
    epoch,
    messageNumber: seq,
    at,
    body,
  };
}

/** Why a raw port value is not a message we want, or "" when it is. */
export function dropReason(raw, want = {}) {
  if (!raw || typeof raw !== "object") {
    return "shape";
  }
  if (raw.formatVersion !== BUS_VERSION) {
    return "busV";
  }
  for (const field of SCHEMAS.envelope[1].need) {
    if (!(field in raw)) {
      return `missing:${field}`;
    }
  }
  if (want.kinds && !want.kinds.includes(raw.kind)) {
    return "kind";
  }
  if (!(raw.kind in BODY_VERSION)) {
    return "kind";
  }
  const body = raw.body;
  if (!body || typeof body !== "object") {
    return "body";
  }
  let bodyVersion = BODY_VERSION[raw.kind];
  if (want.bodyVersions && want.bodyVersions[raw.kind] !== undefined) {
    bodyVersion = want.bodyVersions[raw.kind];
  }
  if (body.formatVersion !== bodyVersion) {
    return "bodyV";
  }
  let schema = undefined;
  if (SCHEMAS[raw.kind]) {
    schema = SCHEMAS[raw.kind][bodyVersion];
  }
  if (schema) {
    let needed = schema.need;
    if (!needed) {
      needed = [];
    }
    for (const field of needed) {
      if (!(field in body)) {
        return `missing:${field}`;
      }
    }
  }
  return "";
}

/**
 * The message, or null. `onDrop(key, line)` hears each drop; feed it to a log's `decide`
 * with `key` as the topic and it logs once per (from, kind, v).
 */
export function openEnvelope(raw, want = {}, onDrop = null) {
  const why = dropReason(raw, want);
  if (!why) {
    return raw;
  }
  if (onDrop && raw !== NULL_PORT) {
    let message = {};
    if (raw && typeof raw === "object") {
      message = raw;
    }
    let bodyV = "?";
    if (message.body && typeof message.body === "object") {
      bodyV = message.body.formatVersion;
    }
    const key = `drop:${message.from}:${message.kind}:${bodyV}`;
    onDrop(key, `[bus] chose drop because from=${message.from} kind=${message.kind} v=${bodyV} why=${why}`);
  }
  return null;
}

/** One-port write: clear then write, no await between, so readers never see it empty. */
export function publish(ns, port, msg) {
  try {
    ns.port.clear(port);
    ns.port.write(port, msg);
    return true;
  } catch {
    return false;
  }
}

/** One-port read: the value or null. Never `read` a one-port. */
export function peekOne(ns, port) {
  try {
    const value = ns.port.peek(port);
    if (value === NULL_PORT) {
      return null;
    }
    return value;
  } catch {
    return null;
  }
}

/** One-port read of a body at version `bodyV`, else null (writer away or a foreign body). */
export function peekAtVersion(ns, port, bodyV) {
  const value = peekOne(ns, port);
  if (value && typeof value === "object" && value.formatVersion === bodyV) {
    return value;
  }
  return null;
}

/** Post the outbox, then `msg`; a miss waits in the outbox (keep) for the next pass, 60 at most. */
export function postOrKeep(ns, port, outbox, msg, keep = true) {
  while (outbox.length && post(ns, port, outbox[0])) {
    outbox.shift();
  }
  if (!outbox.length && post(ns, port, msg)) {
    return true;
  }
  if (keep) {
    outbox.push(msg);
  }
  if (outbox.length > 60) {
    outbox.splice(0, outbox.length - 60);
  }
  return false;
}

/** Queue read: everything waiting, oldest first (at most `max`). */
export function drain(ns, port, max = Infinity) {
  const out = [];
  try {
    while (out.length < max) {
      const value = ns.port.read(port);
      if (value === NULL_PORT) {
        break;
      }
      out.push(value);
    }
  } catch {
    // a port error must never stop a loop
  }
  return out;
}

/** Queue write: false when full (the old entries stay). */
export function post(ns, port, msg) {
  try {
    return ns.port.tryWrite(port, msg) === true;
  } catch {
    return false;
  }
}

/**
 * The first of a write to one of `ports` (resolves to its number) or `ms` gone (0).
 * ns.asleep, never ns.sleep: a slept script that wakes on a port gets the concurrency kill.
 */
export async function waitForWrite(ns, ports, ms) {
  let portWaits;
  try {
    portWaits = ports.map((port) => ns.port.nextWrite(port).then(() => port));
  } catch {
    portWaits = [];
  }
  const timeUp = ns.asleep(Math.max(0, ms)).then(() => 0);
  return Promise.race([timeUp, ...portWaits]);
}

/**
 * A drone's one answer: `done` to INBOX, 10 tries 200 ms apart.
 * `from` is "drone:<name>"; the job id is the drone's first arg.
 */
export async function sendDone(ns, from, id, ok, why = "", data = null) {
  const idText = String(id);
  let whyText = why;
  if (!whyText) {
    whyText = "";
  }
  const body = {
    formatVersion: BODY_VERSION.done,
    id: idText,
    ok: ok === true,
    why: String(whyText),
    data,
  };
  const msg = makeEnvelope(
    "done",
    from,
    "brain",
    body,
    { pid: ns.self().pid },
  );
  return postWithRetries(ns, PORT["INBOX"], msg);
}

/** One word per value in a done's `why` (spaces would split it), at most 80 chars. */
export function oneWord(value) {
  const joined = String(value).replace(/\s+/g, "_");
  return joined.slice(0, 80);
}

/** A lobe's hand answers its lobe: `done` to the lobe's reply port (CORP_REPLY by default), same tries (a full queue frees as the lobe drains). */
export async function sendReply(ns, from, id, ok, why, data, port = PORT["CORP_REPLY"], to = "corp") {
  const body = {
    formatVersion: 1,
    id,
    ok,
    why,
    data,
  };
  const msg = makeEnvelope(
    "done",
    from,
    to,
    body,
    { pid: ns.self().pid },
  );
  return postWithRetries(ns, port, msg);
}

async function postWithRetries(ns, port, msg) {
  for (let i = 0; i < 10; i++) {
    if (post(ns, port, msg)) {
      return true;
    }
    await ns.asleep(200);
  }
  return false;
}
