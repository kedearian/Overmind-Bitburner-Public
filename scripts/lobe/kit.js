// lobe/kit.js: the lobe side of the bus. Every lobe imports it. 0 GB.
// Use: const kit = startLobe(ns, {name, reportMs, pace}); loop { await kit.tick(ms); act;
// kit.report(state, {value, supply, answers: answerRequests(kit.order, handlers)}) } until kit.stopping,
// then kit.bye(why) and return.
// pace (opt-in, pace: true) sends the tick pace (the brain restarts a crawler). kit.doing
// feeds the report's doing; kit.safe is true while the brain is down (no spend, no DOM).
// It drains CMD_<name>, applies the newest order ((boot, ov) wins), queues jobs, answers a
// repeated job id from its cache, re-announces (`up`) at start / on a new brain boot /
// every 30 s with no order, rate-limits reports (<= 1 per reportMs, >= 1 per 2 x reportMs).
// Gotchas: a message addressed to a higher pid means a newer instance exists: put it back
// for that instance, say bye, stop; one for a lower pid is stale and dropped. `up`, `done`, `bye` retry each tick until written;
// a report that finds INBOX full is dropped (the next carries the whole state). Each sent report is also published,
// with an empty `log` and no `keep`, on REPORT_<name> (the Eye's card feed): a one-port, so a full INBOX never starves the Eye.

import { PORT, COMMAND_PORTS, REPORT_PORTS, BODY_VERSION, MAX_REPORT_BYTES, makeEnvelope, openEnvelope, drain, post, publish, peekOne, waitForWrite } from "/core/ports.js";
import { makeLog, decisionLine } from "/core/log.js";
import { numberOrZero, valueOrIfMissing, finiteNumberOr, objectOrEmptyIfFalsy } from "/core/helpers.js";

const UP_EVERY_MS = 30000;
const WORLD_STALE_MS = 30000;
const LOG_BUFFER = 200;
const LOG_PER_REPORT = 20;
const NOTE_MS = 30000; // kit.note: a record line a key in this long (3 push hosts x 20 min = 120 of the 400 rows the brain keeps of a lobe's decisions box)
const DONE_CACHE = 20;
const SPEND_HALF_LIFE_MIN = 10;
const OUTBOX_MAX = 60; // up, done and bye messages kept while INBOX is full; the oldest go first

/** Stops after which the lobe runs again (a deploy, a newer instance, a move to home): its workers and views stay. */
export const RESTART_REASONS = ["deploy", "not addressed", "move"];

/** --lobe name --boot n --stamp n from the start args. */
export function lobeArgs(argv) {
  const out = {};
  for (let i = 0; i + 1 < argv.length; i += 2) {
    const flag = String(argv[i]);
    if (flag.startsWith("--")) {
      out[flag.slice(2)] = argv[i + 1];
    }
  }
  return out;
}

/**
 * A spending lobe's order money: key = boot:ov. A new key starts at spent 0, unless keep carries
 * the same key (a restart under one order resumes what it spent); seed(keep) runs on each new key.
 * order.fraction (from 0 to 1): the budget is that fraction of the free cash plus the recent spend, keyed by
 * the boot alone. The recent spend halves every SPEND_HALF_LIFE_MIN minutes, so the lobe takes the fraction
 * of the cash that passes through over time, and new order versions never grant it again.
 */
export function budgetState(memo, order, boot, seed = null, now = Date.now()) {
  const ofCash = typeof order.fraction === "number" && order.fraction >= 0 && order.fraction <= 1;
  let fraction = 0;
  if (ofCash) {
    fraction = order.fraction;
  }
  let key;
  if (ofCash) {
    key = `${boot}`;
  }
  else {
    key = `${boot}:${order.orderVersion}`;
  }
  if (memo.key !== key) {
    let keep = null;
    if (order.keep && typeof order.keep === "object") {
      keep = order.keep;
    }
    memo.key = key;
    if (keep && keep.key === key) {
      memo.spent = Math.max(0, finiteNumberOr(keep.spent));
    }
    else {
      memo.spent = 0;
    }
    memo.at = now;
    if (seed) {
      seed(keep);
    }
  }
  if (ofCash) {
    const halfLives = Math.max(0, now - finiteNumberOr(memo.at)) / (60000 * SPEND_HALF_LIFE_MIN);
    memo.spent *= 0.5 ** halfLives;
  }
  memo.at = now;
  const budget = Math.max(0, finiteNumberOr(order.budget) + fraction * memo.spent);
  return { budget, left: Math.max(0, budget - memo.spent) };
}

/**
 * The lobe's answer to each order request: handlers[kind](req) -> {granted, amount, why, hours}.
 * -> [{id, kind, granted, amount, why, hours}]. No handler for a kind is a refusal "unsupported"; a handler that
 * throws refuses with its message. A refusal's `hours` is when the lobe expects to grant (null: unknown).
 */
export function answerRequests(order, handlers = {}) {
  let requests = [];
  if (order && Array.isArray(order.requests)) {
    requests = order.requests.filter((request) => request && typeof request.kind === "string");
  }
  return requests.map((request) => {
    let idValue = request.id;
    if (!idValue) {
      idValue = request.kind;
    }
    const id = String(idValue);
    const handler = handlers[request.kind];
    if (typeof handler !== "function") {
      return {
        id,
        kind: request.kind,
        granted: false,
        amount: null,
        why: "unsupported",
        hours: null,
      };
    }
    try {
      let answer = handler(request);
      if (!answer) {
        answer = {};
      }
      const granted = answer.granted === true;
      const amount = valueOrIfMissing(answer.amount, null);
      const why = String(valueOrIfMissing(answer.why, ""));
      const hours = valueOrIfMissing(answer.hours, null);
      return {
        id,
        kind: request.kind,
        granted,
        amount,
        why,
        hours,
      };
    } catch (err) {
      let message;
      if (err && err.message) {
        message = err.message;
      }
      else {
        message = err;
      }
      return {
        id,
        kind: request.kind,
        granted: false,
        amount: null,
        why: String(message),
        hours: null,
      };
    }
  });
}

/** The length of a value as JSON text. */
function jsonSize(value) {
  return JSON.stringify(value).length;
}

/**
 * The REPORT_<lobe> body: the report with an empty `log` (INBOX carries the rows; the schema wants the field)
 * and no `keep` (resume data, the brain's file); past `max` bytes the biggest array in `state` goes, largest
 * first, one decision line.
 */
export function trimReport(body, decide = null, name = "lobe", max = MAX_REPORT_BYTES) {
  const out = { ...body, log: [] };
  delete out.keep;
  if (jsonSize(out) <= max || !out.state || typeof out.state !== "object") {
    return out;
  }
  const trimmedState = { ...out.state };
  const arrayKeys = Object.keys(trimmedState).filter((key) => Array.isArray(trimmedState[key]));
  arrayKeys.sort((first, second) => jsonSize(trimmedState[second]) - jsonSize(trimmedState[first]));
  const cut = [];
  for (const key of arrayKeys) {
    if (jsonSize({ ...out, state: trimmedState }) <= max) {
      break;
    }
    trimmedState[key] = null;
    cut.push(key);
  }
  if (cut.length && decide) {
    decide("reportTrim", `[${name}] chose reportTrim because bytes=${jsonSize(body)} cut=${cut.join(",")}`);
  }
  return { ...out, state: trimmedState };
}

export function startLobe(ns, opts = {}) {
  ns.disableLog("ALL");
  const myScript = ns.self();
  const startArgs = lobeArgs(ns.args);
  let lobeName = opts.name;
  if (!lobeName) {
    lobeName = startArgs["lobe"];
  }
  if (!lobeName) {
    lobeName = "lobe";
  }
  const name = String(lobeName);
  const cmdPort = COMMAND_PORTS[name];
  let askedReportMs = Number(opts.reportMs);
  if (!askedReportMs) {
    askedReportMs = 5000;
  }
  const reportMs = Math.max(2000, askedReportMs);
  const ctx = {
    pid: myScript.pid,
    boot: numberOrZero(startArgs["boot"]),
    epoch: 0,
    messageNumber: 0,
  };
  const log = makeLog(
    ns,
    name,
    myScript.server,
    ctx,
  );
  const outbox = []; // up / done / bye waiting for room, OUTBOX_MAX at most
  const rows = [];
  const doneCache = new Map();
  const onceSeen = new Set();
  // A read of a field the order lacks says so once (e.g. the gang reading order.free when no one sent it)
  const QUIET_FIELDS = new Set(["toJSON", "then", "constructor", "valueOf", "toString", "inspect"]);
  function watchOrder(orderBody) {
    if (!orderBody || typeof orderBody !== "object") {
      return orderBody;
    }
    return new Proxy(orderBody, {
      get(target, field) {
        if (typeof field === "string" && !(field in target) && !QUIET_FIELDS.has(field)) {
          kit.decideLine(`orderMissing:${field}`, `[${name}] chose orderMissing because field=${field} ov=${target.orderVersion}`);
        }
        return target[field];
      },
    });
  }
  function send(kind, body, must) {
    const msg = makeEnvelope(
      kind,
      name,
      "brain",
      body,
      ctx,
    );
    if (post(ns, PORT["INBOX"], msg)) {
      return true;
    }
    if (must) {
      outbox.push(msg);
    }
    if (outbox.length > OUTBOX_MAX) {
      outbox.splice(0, outbox.length - OUTBOX_MAX);
    }
    return false;
  }
  const kit = {
    name,
    pid: myScript.pid,
    host: myScript.server,
    file: myScript.filename,
    threads: myScript.threads,
    startedAt: Date.now(),
    stamp: numberOrZero(startArgs["stamp"]),
    reportMs,
    ctx,
    log,
    order: null,
    orderBoot: 0,
    jobs: [],
    stopping: false,
    stopWhy: "",
    world: null,
    worldAt: 0,
    brainAbsent: true,
    lastUpAt: 0,
    lastReportAt: 0,
    lastSentKey: "",
    pending: null,
    keepSent: "",
    doingNow: null, // what the lobe is doing now
  };
  /** The version of the order the lobe holds, or 0 with none. */
  function orderVersion() {
    if (kit.order) {
      return kit.order.orderVersion;
    }
    return 0;
  }
  /** What the lobe is doing now, in its module's own terms ({action, city} ...). */
  kit.doing = (what) => {
    if (what === undefined) {
      kit.doingNow = null;
    }
    else {
      kit.doingNow = what;
    }
  };
  /** Safe mode while the brain is down: finish the current action, no new spend, no DOM. */
  Object.defineProperty(kit, "safe", {
    get: () => {
      return kit.brainAbsent === true;
    },
  });
  kit.up = () => {
    kit.lastUpAt = Date.now();
    const upBody = {
      formatVersion: BODY_VERSION.up,
      file: kit.file,
      host: kit.host,
      threads: kit.threads,
      stamp: kit.stamp,
      orderVersion: orderVersion(),
    };
    send("up", upBody, true);
  };
  function flushOutbox() {
    while (outbox.length) {
      if (!post(ns, PORT["INBOX"], outbox[0])) {
        return;
      }
      outbox.shift();
    }
  }
  /** Read COMMAND_PORTS and WORLD now; no wait. */
  kit.poll = () => {
    flushOutbox();
    const fresh = [];
    let batch = [];
    if (cmdPort) {
      batch = drain(ns, cmdPort);
    }
    for (let i = 0; i < batch.length; i += 1) {
      const raw = batch[i];
      const msg = openEnvelope(raw, { kinds: ["order", "job", "stop"] }, (topic, line) => kit.decideLine(topic, line));
      if (!msg) {
        continue;
      }
      if (msg.toPid && msg.toPid < kit.pid) {
        continue; // left for a dead older instance (else every new Eye quits on it)
      }
      // sent before this lobe started: no newer instance it could be for. A save reload restarts pids, so an order
      // from before it names a pid far above every new lobe's; skipping it keeps a new lobe from quitting on it in turn
      if (msg.toPid && msg.toPid !== kit.pid && Number(msg.at) < kit.startedAt) {
        continue;
      }
      if (msg.toPid && msg.toPid !== kit.pid) {
        // the newer instance gets the whole batch: what this one read and the rest unread (a dropped job failed a press)
        const putBack = [];
        for (const entry of fresh) {
          putBack.push(entry.raw);
        }
        for (const unread of batch.slice(i)) {
          putBack.push(unread);
        }
        for (const message of putBack) {
          post(ns, cmdPort, message);
        }
        kit.stopping = true;
        kit.stopWhy = "not addressed";
        send("bye", { formatVersion: BODY_VERSION.bye, why: "not addressed" }, true);
        return;
      }
      fresh.push({ ...msg, raw });
    }
    for (const msg of fresh) {
      if (msg.kind === "order") {
        const orderBody = msg.body;
        const newer = msg.boot > kit.orderBoot || (msg.boot === kit.orderBoot && (!kit.order || orderBody.orderVersion > kit.order.orderVersion));
        if (newer) {
          kit.order = watchOrder(orderBody);
          kit.orderBoot = msg.boot;
          if (orderBody.keep !== null && orderBody.keep !== undefined) {
            kit.keepSent = JSON.stringify(orderBody.keep);
          }
        }
      } else if (msg.kind === "job") {
        const cachedDone = doneCache.get(msg.body.id);
        if (cachedDone) {
          const doneMsg = makeEnvelope(
            "done",
            name,
            "brain",
            cachedDone,
            ctx,
          );
          post(ns, PORT["INBOX"], doneMsg);
        }
        else {
          kit.jobs.push(msg.body);
        }
      } else if (msg.kind === "stop") {
        kit.stopping = true;
        let stopWhy = msg.body.why;
        if (!stopWhy) {
          stopWhy = "stop";
        }
        kit.stopWhy = String(stopWhy);
      }
    }
    const worldMsg = openEnvelope(peekOne(ns, PORT["WORLD"]), { kinds: ["world"] });
    if (worldMsg) {
      const boot = numberOrZero(worldMsg.body.boot);
      kit.world = worldMsg.body;
      kit.worldAt = worldMsg.at;
      const worldEpoch = Number(worldMsg.body.epoch);
      if (worldEpoch) {
        ctx.epoch = worldEpoch;
      }
      if (boot && boot !== ctx.boot) {
        ctx.boot = boot;
        kit.up();
      }
    }
    kit.brainAbsent = !worldMsg || Date.now() - kit.worldAt > WORLD_STALE_MS;
    if (!kit.order && Date.now() - kit.lastUpAt >= UP_EVERY_MS) {
      kit.up();
    }
    kit.flushReport();
  };
  /** Wait `ms` or a COMMAND_PORTS/WORLD write, then poll. Jobs from earlier ticks are dropped; the first tick keeps the jobs the start poll read. */
  kit.tick = async (ms) => {
    if (kit.ticks) {
      kit.jobs = [];
    }
    if (kit.stopping) {
      return;
    }
    let ports = [PORT["WORLD"]];
    if (cmdPort) {
      ports = [cmdPort, PORT["WORLD"]];
    }
    await waitForWrite(ns, ports, ms);
    // the pace the brain checks (opts.pace)
    let ticksSoFar = kit.ticks;
    if (!ticksSoFar) {
      ticksSoFar = 0;
    }
    kit.ticks = ticksSoFar + 1;
    kit.tickMs = ms;
    kit.poll();
  };
  kit.mode = () => {
    if (kit.order) {
      return String(kit.order.mode);
    }
    return "wait";
  };
  /** True when the lobe must stop: the kit is stopping, or the order's mode is "stop". */
  kit.stopAsked = () => {
    if (kit.stopping) {
      return true;
    }
    if (kit.order && kit.order.mode === "stop") {
      return true;
    }
    return false;
  };
  /** Answer every queued job with unknownCmd. */
  kit.refuseJobs = () => {
    for (const job of kit.jobs) {
      kit.done(job.id, false, "unknownCmd");
    }
  };
  /** The defaults with the order's configuration on top (the defaults alone with no order or no configuration). */
  kit.config = (defaults) => {
    let orderConfig = {};
    if (kit.order) {
      orderConfig = objectOrEmptyIfFalsy(kit.order.configuration);
    }
    return { ...defaults, ...orderConfig };
  };
  /** Store the state; sends when due (changed and >= reportMs, or >= 2 x reportMs). */
  kit.report = (state, extra = {}) => {
    if (extra.doing !== undefined) {
      kit.doing(extra.doing); // {doing} rides with the report
    }
    kit.pending = { state, extra };
    return kit.flushReport();
  };
  kit.flushReport = () => {
    const pending = kit.pending;
    if (!pending) {
      return false;
    }
    let extra = pending.extra;
    if (!extra) {
      extra = {};
    }
    const age = Date.now() - kit.lastReportAt;
    if (age < reportMs) {
      return false; // not due whatever changed: skip the whole-state stringify below (every poll)
    }
    const ov = orderVersion();
    const keyParts = [
      pending.state,
      extra.mode,
      extra.why,
      extra.spent,
      extra.value,
      extra.supply,
      extra.answers,
      extra.progress,
      ov,
    ];
    const key = JSON.stringify(keyParts);
    const changed = key !== kit.lastSentKey || rows.length > 0;
    if (!(age >= 2 * reportMs || (changed && age >= reportMs))) {
      return false;
    }
    let state = null;
    if (pending.state !== undefined) {
      state = pending.state;
    }
    let mode = extra.mode;
    if (!mode) {
      mode = kit.mode();
    }
    let why = extra.why;
    if (!why) {
      why = "";
    }
    const spent = numberOrZero(extra.spent);
    const body = {
      formatVersion: BODY_VERSION.report,
      orderVersion: ov,
      mode,
      why,
      spent,
      state,
      log: rows.slice(0, LOG_PER_REPORT),
    };
    // pace is opt-in
    if (opts.pace === true) {
      let paceTicks = kit.ticks;
      if (!paceTicks) {
        paceTicks = 0;
      }
      body.pace = { ticks: paceTicks, askedTickMs: numberOrZero(kit.tickMs) };
    }
    body.doing = null;
    if (kit.doingNow !== null) {
      body.doing = { ...kit.doingNow, orderVersion: ov };
    }
    // the generic fields: worth in the mechanic's unit, what it can give, its answer to each request
    body.value = valueOrIfMissing(extra.value, null);
    body.supply = valueOrIfMissing(extra.supply, null);
    body.answers = [];
    if (Array.isArray(extra.answers)) {
      body.answers = extra.answers;
    }
    if (Array.isArray(extra.progress)) {
      body.progress = extra.progress; // a goal-taking lobe's rate and ETA per goal
    }
    let keepText = "";
    if (extra.keep !== undefined) {
      keepText = JSON.stringify(extra.keep);
      if (keepText !== kit.keepSent) {
        body.keep = extra.keep;
      }
    }
    kit.lastReportAt = Date.now();
    if (REPORT_PORTS[name]) {
      const cardBody = trimReport(body, (topic, line) => kit.decideLine(topic, line), name);
      const cardMsg = makeEnvelope(
        "report",
        name,
        "eye",
        cardBody,
        ctx,
      );
      publish(ns, REPORT_PORTS[name], cardMsg);
    }
    if (!send("report", body, false)) {
      return false;
    }
    rows.splice(0, body.log.length);
    kit.lastSentKey = key;
    if ("keep" in body) {
      kit.keepSent = keepText;
    }
    return true;
  };
  kit.done = (id, ok, why = "", data = null) => {
    let whyText = why;
    if (!whyText) {
      whyText = "";
    }
    const body = {
      formatVersion: BODY_VERSION.done,
      id: String(id),
      ok: ok === true,
      why: String(whyText),
      data,
    };
    doneCache.set(body.id, body);
    while (doneCache.size > DONE_CACHE) {
      doneCache.delete(doneCache.keys().next().value);
    }
    return send("done", body, true);
  };
  kit.bye = (why) => {
    let byeWhy = why;
    if (byeWhy === undefined) {
      byeWhy = kit.stopWhy;
      if (!byeWhy) {
        byeWhy = "stop";
      }
    }
    // the last words ride the bye: log rows a report never carried (a stop's zeroBuys line)
    send("bye", { formatVersion: BODY_VERSION.bye, why: String(byeWhy), log: rows.splice(0, LOG_PER_REPORT) }, true);
    flushOutbox();
  };
  /** A black-box row ({box, ...}) or a plain line (box "lobe"). */
  kit.log = (row) => {
    let logRow;
    if (row && typeof row === "object") {
      logRow = { at: Date.now(), ...row };
    }
    else {
      logRow = { box: "lobe", at: Date.now(), line: String(row) };
    }
    if (!logRow.box) {
      logRow.box = "lobe";
    }
    rows.push(logRow);
    if (rows.length > LOG_BUFFER) {
      rows.splice(0, rows.length - LOG_BUFFER);
    }
  };
  /** A ready decision line, once per topic (bus drops). */
  kit.decideLine = (topic, line) => {
    if (onceSeen.has(topic)) {
      return null;
    }
    onceSeen.add(topic);
    log.info(line);
    kit.log({ box: "decisions", line });
    return line;
  };
  /** A decision line, only when the choice for `topic` changed. */
  kit.decide = (topic, choice, because) => {
    const line = log.decide(topic, choice, because);
    if (line) {
      kit.log({ box: "decisions", line });
    }
    return line;
  };
  const noted = new Map(); // kit.note's clock: kept here; note returns nothing
  // a record-only decision line: at most one a `key` each NOTE_MS, n = the calls since the last one written
  kit.note = (key, choice, because) => {
    let previous = noted.get(key);
    if (!previous) {
      previous = { at: -Infinity, noteCalls: 0 };
    }
    const now = Date.now();
    const due = now - previous.at >= NOTE_MS;
    if (due) {
      noted.set(key, { at: now, noteCalls: 0 });
      const line = log.decide(
        key,
        choice,
        { ...because, noteCalls: previous.noteCalls + 1 },
        true,
      );
      kit.log({ box: "decisions", line });
    } else {
      noted.set(key, { at: previous.at, noteCalls: previous.noteCalls + 1 });
    }
  };
  kit.error = (where, err) => {
    return log.error(where, err);
  };
  kit.line = decisionLine;
  kit.up();
  kit.poll();
  return kit;
}
