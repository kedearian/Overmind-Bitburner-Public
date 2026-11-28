// brain/lobes.js: the one talker to lobes: exec, pid table, standing
// orders (sent only when they change, as a new `orderVersion`), `up` answers, acks and re-sends,
// jobs and their deadlines, drones, liveness. Manifest rows live in plan/place.js.
// The lobe table is plain data, so the index `lobes`/`jobs` blocks are a copy of it.
// Gotchas: right after exec the order goes to the new pid with no await between; the brain
// never kills itself: a duplicate or dead pid goes to `drone/kill.js` (returned in `kills` as
// "pid|host|file": the drone checks the pid still runs that file, a reload reuses pids).

import { COMMAND_PORTS, BODY_VERSION, makeEnvelope, post } from "/core/ports.js";
import { nearlyEqual, isClockField } from "/core/fmt.js";
import { ROW_BY_NAME } from "/plan/place.js";
import { valueOrIfFalsy, valueOrIfMissing } from "/core/helpers.js";

export const KILL_DRONE = "drone/kill.js";

export function makeLobeTable(context = {}) {
  return {
    boot: valueOrIfFalsy(Number(context.boot), 0),
    epoch: valueOrIfFalsy(Number(context.epoch), 0),
    stamp: valueOrIfFalsy(Number(context.stamp), 0),
    rows: {},
    drones: {},
    jobSeq: 0,
    messageNumber: 0,
  };
}

function rowOf(table, name) {
  if (!table.rows[name]) {
    table.rows[name] = {
      name,
      pid: 0,
      host: "",
      file: "",
      threads: 1,
      stamp: 0,
      startedAt: 0,
      upAt: 0,
      lastAt: 0,
      orderVersion: 0,
      orderChangeTimes: [],
      ackedOrderVersion: 0,
      sentOrderVersion: 0,
      sentAt: 0,
      order: null,
      orderKey: "",
      lobeStatus: "absent",
      mode: "",
      why: "",
      reportMs: 5000,
      jobs: {},
      stopAt: 0,
      oldPids: [],
      last: null,
    };
  }
  return table.rows[name];
}

function messageContext(table, toPid) {
  return {
    pid: 0,
    boot: table.boot,
    epoch: table.epoch,
    toPid,
    messageNumber: table.messageNumber,
  };
}

function sendMessage(ns, table, name, kind, body, toPid) {
  const context = messageContext(table, toPid);
  const ok = post(ns, COMMAND_PORTS[name], makeEnvelope(kind, "brain", name, body, context));
  table.messageNumber = context.messageNumber;
  return ok;
}

/** Restore from the index blocks after a restart (pids may be gone: `up`s will tell).
 * heardAt = now gives a live lobe deadMs to see the new boot and re-up. */
export function tableFromBlocks(table, lobes, jobs, now = 0) {
  let savedLobes = lobes;
  if (!savedLobes) {
    savedLobes = {};
  }
  for (const [name, saved] of Object.entries(savedLobes)) {
    const row = rowOf(table, name);
    let state = valueOrIfFalsy(saved.lobeStatus, "absent");
    if (saved.pid) {
      state = "starting";
    }
    // ov carries on from the last boot: an old order a lobe still holds never reaches the new ov
    Object.assign(
      row,
      {
        orderVersion: Math.max(row.orderVersion, valueOrIfFalsy(Number(saved.orderVersion), 0)),
        pid: valueOrIfFalsy(saved.pid, 0),
        host: valueOrIfFalsy(saved.host, ""),
        file: valueOrIfFalsy(saved.file, ""),
        threads: valueOrIfFalsy(saved.threads, 1),
        ramGigabytes: valueOrIfFalsy(saved.ramGigabytes, 0),
        stamp: valueOrIfFalsy(saved.stamp, 0),
        startedAt: valueOrIfFalsy(saved.startedAt, 0),
        upAt: 0,
        lastAt: 0,
        heardAt: now,
        mode: valueOrIfFalsy(saved.mode, ""),
        why: valueOrIfFalsy(saved.why, ""),
        lobeStatus: state
      }
    );
    if (saved.seen) {
      row.seen = saved.seen;
    }
  }
  let savedJobs = jobs;
  if (!savedJobs) {
    savedJobs = {};
  }
  for (const [name, list] of Object.entries(savedJobs)) {
    let jobList = list;
    if (!jobList) {
      jobList = [];
    }
    for (const job of jobList) {
      rowOf(table, name).jobs[job.id] = { ...job, sentAt: 0 };
    }
  }
  return table;
}

/** A row's last state reading for the index, its small fields only: a restart reads the HGW income, the corp's dividends,
 * the stock book from it until each lobe reports again (brain/world.js lastSeenOf). No report yet is not zero. The lobes
 * block caps at 8 KB (core/state.js MAX_BLOCK), so each lobe keeps SEEN_MAX bytes of state: the fields the brain reads
 * from a lobe that is not reporting first: FIGURES and SEEN_FIRST, then SEEN_NEXT (the other lobeState readers), then
 * the smallest fields. Each group goes smallest first, so a read field that does not fit is the largest of its group. */
const SEEN_MAX = 415;
const SEEN_FIRST = {
  hgw: ["levelPerS", "poolGb", "expTotalPerS", "freeGb"],
  corp: ["profitPerS", "funds", "public", "round", "padGb", "answers"],
  stock: ["book", "promote", "pageReads"],
  blade: ["blackOps", "factionReady"],
  sleeve: ["covenant", "wants"],
  dnet: ["farm", "promote", "promoteStats", "dig"],
  faction: ["donations", "rates"],
  gang: ["faction"],
  go: ["game", "stats"],
};
const SEEN_NEXT = {
  hgw: ["idleGb", "usedGb", "push", "sources", "batchDemandGb", "lagMaxMs", "lagLoad", "hackLoopKills", "hackLoopStarts", "procs", "execsAvg"],
  corp: ["growth", "bribeOpen"],
  stock: ["forecast", "pushes", "positions"],
  dnet: ["starts"],
  gang: ["respectPerS"],
  sleeve: ["count"],
};

function seenOf(row) {
  let lastReport = row.last;
  if (!lastReport) {
    lastReport = row.seen;
  }
  if (!lastReport) {
    return null;
  }
  let keptState = null;
  if (lastReport.state && typeof lastReport.state === "object") {
    // the fields the brain reads first
    const first = [];
    if (FIGURES[row.name]) {
      first.push(...FIGURES[row.name]);
    }
    if (SEEN_FIRST[row.name]) {
      first.push(...SEEN_FIRST[row.name]);
    }
    // the other fields the brain reads
    let next = [];
    if (SEEN_NEXT[row.name]) {
      next = SEEN_NEXT[row.name];
    }

    // 0 for a field read first, 1 for a field read next, 2 for any other field
    function groupOf(key) {
      if (first.includes(key)) {
        return 0;
      }
      if (next.includes(key)) {
        return 1;
      }
      return 2;
    }

    // the groups in order, and in each group the smallest field first
    function compareFields(left, right) {
      const groupDifference = groupOf(left[0]) - groupOf(right[0]);
      if (groupDifference) {
        return groupDifference;
      }
      return left[2] - right[2];
    }

    // each field with its size in bytes as JSON
    const sized = [];
    for (const [key, value] of Object.entries(lastReport.state)) {
      const size = JSON.stringify(key).length + JSON.stringify(valueOrIfMissing(value, null)).length + 2;
      sized.push([key, value, size]);
    }
    sized.sort(compareFields);
    keptState = {};
    let used = 0;
    for (const [key, value, size] of sized) {
      if (used + size > SEEN_MAX) {
        continue;
      }
      keptState[key] = value;
      used += size;
    }
  }
  return {
    at: lastReport.at,
    value: valueOrIfMissing(lastReport.value, null),
    state: keptState,
  };
}

/** {lobes, jobs} data for the index. */
export function tableToBlocks(table) {
  const lobes = {};
  const jobs = {};
  for (const row of Object.values(table.rows)) {
    const seen = seenOf(row);
    if (row.pid) {
      lobes[row.name] = {
        pid: row.pid,
        host: row.host,
        file: row.file,
        threads: row.threads,
        ramGigabytes: valueOrIfFalsy(row.ramGigabytes, 0),
        stamp: row.stamp,
        startedAt: row.startedAt,
        orderVersion: row.orderVersion,
        mode: row.mode,
        why: row.why,
        seen,
      };
    } else if (seen) {
      // a stopped lobe is not a lobe that never ran: the row says which, and its last word
      lobes[row.name] = { lobeStatus: row.lobeStatus, why: row.why, seen };
    }
    const open = [];
    for (const job of Object.values(row.jobs)) {
      open.push({
        id: job.id,
        commandName: job.commandName,
        data: job.data,
        deadlineAt: job.deadlineAt,
      });
    }
    if (open.length) {
      jobs[row.name] = open;
    }
  }
  return { lobes, jobs };
}

// orderChangesPerMinute counts the orderVersion bumps inside OV_WINDOW_MS (the orderChurn invariant reads it).
// Numbers within OV_TOL of the last sent order are the same order (setOrder).
const OV_WINDOW_MS = 60000;
const OV_TOL = 0.05;

/** The change key's JSON replacer: numbers (not clocks) at three figures. */
function roundForKey(key, value) {
  if (typeof value === "number" && Number.isFinite(value) && !isClockField(key, value)) {
    return Number(value.toPrecision(3));
  }
  return value;
}

/** Set the standing order. A changed order gets the next `orderVersion` and is due to send; `now` stamps the bump for orderChangesPerMinute. */
export function setOrder(table, name, order, now = 0) {
  const row = rowOf(table, name);
  // the whole order rides, not a copy of named fields; the common fields always exist, null when unset, so a lobe reading one never sees undefined
  let requests = [];
  if (Array.isArray(order.requests)) {
    requests = order.requests;
  }
  const fullOrder = {
    ...order,
    mode: order.mode,
    budget: valueOrIfMissing(order.budget, null),
    horizonHours: valueOrIfMissing(order.horizonHours, null),
    configuration: valueOrIfMissing(order.configuration, null),
    want: valueOrIfMissing(order.want, null),
    keep: valueOrIfMissing(order.keep, null),
    requests,
  };
  // the change key reads numbers at three figures: a grant that drifts a hair each pass is the same order; the body sent keeps the exact values
  const key = JSON.stringify({ ...fullOrder, keep: null }, roundForKey);
  // same: every number within OV_TOL of the last one sent (core/fmt.js nearlyEqual): a drifting grant or rate is no new version, and a
  // spend under it is no new grant (lobe/kit.js budgetState counts the spend per ov, or the recent spend under a fraction)
  if (row.order) {
    if (key === row.orderKey || nearlyEqual({ ...row.order, keep: null }, { ...fullOrder, keep: null }, OV_TOL)) {
      row.order.keep = fullOrder.keep;
      return false;
    }
  }
  row.orderVersion += 1;
  const recentBumps = row.orderChangeTimes.filter((at) => now - at < OV_WINDOW_MS);
  row.orderChangeTimes = [...recentBumps, now];
  row.order = fullOrder;
  row.orderKey = key;
  row.sentOrderVersion = 0;
  return true;
}

function sendOrder(ns, table, row, now) {
  if (!row.order || !row.pid) {
    return false;
  }
  const body = { formatVersion: BODY_VERSION.order, orderVersion: row.orderVersion, ...row.order };
  const ok = sendMessage(ns, table, row.name, "order", body, row.pid);
  if (ok) {
    row.sentOrderVersion = row.orderVersion;
    row.sentAt = now;
  }
  return ok;
}

/** Exec a lobe and hand it its order in the same breath. Returns the pid (0 = failed). */
export function launchLobe(ns, table, name, spec, now) {
  const row = rowOf(table, name);
  const threads = valueOrIfFalsy(spec.threads, 1);
  const pid = ns.exec(
    spec.file,
    spec.host,
    { threads, temporary: false },
    "--lobe",
    name,
    "--boot",
    table.boot,
    "--stamp",
    table.stamp,
  );
  if (!pid) {
    return 0;
  }
  // open jobs went to the old pid: the new one gets them on its `up`
  Object.assign(row, {
    pid,
    host: spec.host,
    file: spec.file,
    threads,
    stamp: table.stamp,
    startedAt: now,
    upAt: 0,
    lastAt: 0,
    ackedOrderVersion: 0,
    lobeStatus: "starting",
    stopAt: 0,
    reportMs: valueOrIfFalsy(spec.reportMs, row.reportMs),
    resend: true,
  });
  sendOrder(ns, table, row, now);
  return pid;
}

/** Orders not sent yet, or sent and not acked in `ackMs`. Returns names sent. */
export function sendOrders(ns, table, now, ackMs = 15000) {
  const sentNames = [];
  for (const row of Object.values(table.rows)) {
    if (!row.pid || !row.order || row.stopAt) {
      continue;
    }
    let due = false;
    if (row.sentOrderVersion < row.orderVersion) {
      due = true;
    }
    if (row.ackedOrderVersion < row.orderVersion && now - row.sentAt >= ackMs) {
      due = true;
    }
    if (due) {
      if (sendOrder(ns, table, row, now)) {
        sentNames.push(row.name);
      }
    }
  }
  return sentNames;
}

/** An `up`: adopt the pid (newest wins), re-send the order and the open jobs to it. */
export function onLobeUp(ns, table, msg, now) {
  const row = rowOf(table, msg.from);
  const body = msg.body;
  if (row.pid && msg.pid !== row.pid) {
    if (msg.pid < row.pid && row.lastAt) {
      row.oldPids.push({
        pid: msg.pid,
        at: now,
        host: body.host,
        file: body.file,
      });
      return { adopted: false };
    }
    row.oldPids.push({
      pid: row.pid,
      at: now,
      host: row.host,
      file: row.file,
    });
  }
  let fresh = false;
  if (row.pid !== msg.pid || row.resend) {
    fresh = true;
  }
  Object.assign(row, {
    pid: msg.pid,
    host: body.host,
    file: body.file,
    threads: body.threads,
    stamp: body.stamp,
    upAt: now,
    lastAt: now,
    lobeStatus: "up",
    resend: false,
  });
  sendOrder(ns, table, row, now);
  if (fresh) {
    for (const job of Object.values(row.jobs)) {
      sendJobBody(ns, table, row, job, now);
    }
  }
  return { adopted: true, fresh };
}

export function onLobeReport(table, msg, now) {
  const row = table.rows[msg.from];
  if (!row) {
    return false;
  }
  if (row.pid && msg.pid !== row.pid) {
    return false;
  }
  const body = msg.body;
  row.lastAt = now;
  // an ov from another boot's order says nothing about ours (tableFromBlocks keeps ov climbing too)
  if (Number(msg.boot) === table.boot) {
    row.ackedOrderVersion = Math.max(row.ackedOrderVersion, valueOrIfFalsy(Number(body.orderVersion), 0));
  }
  row.mode = body.mode;
  row.why = body.why;
  // what the lobe is doing now, in its own terms (kit.doing)
  if (body.doing !== undefined) {
    row.doing = body.doing;
  }
  let previous = row.last;
  if (!previous) {
    previous = row.seen;
  }
  row.last = {
    at: now,
    orderVersion: body.orderVersion,
    mode: body.mode,
    why: body.why,
    spent: body.spent,
    state: body.state,
    value: body.value,
    supply: body.supply,
    answers: body.answers,
  };
  if (Array.isArray(body.progress)) {
    row.last.progress = body.progress;
  }
  keepFigures(msg.from, row.last, previous);
  updateTickPace(row, body.pace, now);
  return true;
}

/** The figures the holds read (rules.js incomeOf, corpDue, bankOf): a live report's null is "not measured yet" (HGW's income
 * for one window after a restart, the book's return before its base, the dividends' first cycles), not zero,
 * so it keeps the last number. "value" is the report's own. */
const FIGURES = {
  hgw: ["incomePerS", "otherPerS", "infilPerS", "gbPricePerS"],
  stock: ["netPerS", "value"],
  corp: ["otherIncomePerS"],
};

function keepFigures(name, last, previous) {
  if (!previous || !FIGURES[name]) {
    return;
  }
  // the message's own object stays as sent
  if (last.state && typeof last.state === "object") {
    last.state = { ...last.state };
  }
  for (const field of FIGURES[name]) {
    let target;
    let source;
    if (field === "value") {
      target = last;
      source = previous;
    } else {
      target = last.state;
      source = previous.state;
    }
    if (target && typeof target === "object" && target[field] == null && source && Number.isFinite(source[field])) {
      target[field] = source[field];
    }
  }
}

const PACE_WINDOW_MS = 60e3;
/** A minute of ticks against the tick it asks for: slow = over 5x and over 10 s a tick. A lobe that ticks
 *  slowly is never silent 60 s, so it never reads dead; this catches it. */
export function updateTickPace(row, paceReport, now) {
  if (!paceReport || !(Number(paceReport.askedTickMs) > 0) || !Number.isFinite(Number(paceReport.ticks))) {
    return;
  }
  const lastTicks = valueOrIfFalsy(row.paceTicks, 0);
  if (!row.paceAt || Number(paceReport.ticks) < lastTicks) {
    Object.assign(row, { paceAt: now, paceTicks: Number(paceReport.ticks) });
    return;
  }
  if (now - row.paceAt < PACE_WINDOW_MS) {
    return;
  }
  const period = (now - row.paceAt) / Math.max(1, Number(paceReport.ticks) - row.paceTicks);
  if (period > Math.max(10e3, 5 * Number(paceReport.askedTickMs))) {
    row.slow = Math.round(period);
  }
  else {
    row.slow = 0;
  }
  Object.assign(row, { paceAt: now, paceTicks: Number(paceReport.ticks) });
}

/** A `done`: the job (or drone) record it closes, or null. */
export function onJobDone(table, msg, now) {
  const id = msg.body.id;
  if (table.drones[id]) {
    const drone = table.drones[id];
    delete table.drones[id];
    return { ...drone, kind: "drone" };
  }
  const row = table.rows[msg.from];
  if (row) {
    row.lastAt = now;
    const job = row.jobs[id];
    if (job) {
      delete row.jobs[id];
      return { ...job, kind: "job" };
    }
  }
  return null;
}

export function onLobeBye(table, msg, now) {
  const row = table.rows[msg.from];
  if (!row) {
    return false;
  }
  row.oldPids = row.oldPids.filter((old) => old.pid !== msg.pid);
  if (msg.pid !== row.pid) {
    return false;
  }
  // last: null: a stopped lobe has no report to conform.
  // seen keeps that report for the states the game still holds (brain/world.js lastSeenOf). A lobe that quits unasked
  // keeps its bye's why as its last word; one the brain stopped keeps its last report's
  if (!row.stopAt && msg.body && msg.body.why) {
    row.why = String(msg.body.why);
  }
  let seen = row.last;
  if (!seen) {
    seen = row.seen;
  }
  if (!seen) {
    seen = null;
  }
  Object.assign(row, {
    pid: 0,
    lobeStatus: "stopped",
    stopAt: 0,
    lastAt: now,
    ackedOrderVersion: 0,
    sentOrderVersion: 0,
    seen,
    last: null,
  });
  return true;
}

function sendJobBody(ns, table, row, job, now) {
  const body = {
    formatVersion: BODY_VERSION.job,
    id: job.id,
    commandName: job.commandName,
    data: job.data,
    deadlineAt: job.deadlineAt,
  };
  const ok = sendMessage(ns, table, row.name, "job", body, row.pid);
  if (ok) {
    job.sentAt = now;
  }
  return ok;
}

/** Send a job. {id} or {id: null, why} (no pid, too many open, port full). */
export function sendJob(ns, table, name, cmd, data, now, deadlineMs = 120000, maxJobs = 5) {
  const row = table.rows[name];
  if (!row || !row.pid) {
    return { id: null, why: "noPid" };
  }
  if (Object.keys(row.jobs).length >= maxJobs) {
    return { id: null, why: "tooMany" };
  }
  table.jobSeq += 1;
  let jobData = data;
  if (jobData === null || jobData === undefined) {
    jobData = {};
  }
  const job = {
    id: `${name}-${table.boot.toString(36)}-${table.jobSeq}`,
    commandName: cmd,
    data: jobData,
    deadlineAt: now + deadlineMs,
    sentAt: 0,
  };
  if (!sendJobBody(ns, table, row, job, now)) {
    return { id: null, why: "portFull" };
  }
  row.jobs[job.id] = job;
  return { id: job.id };
}

export function stopLobe(ns, table, name, why, now) {
  const row = table.rows[name];
  if (!row || !row.pid) {
    return false;
  }
  // the first stop starts the bye clock (check: kill after byeWaitMs); a later stop does not restart it
  if (!row.stopAt) {
    row.stopAt = now;
  }
  // a retired lobe has no port: the kill drone ends it
  if (!COMMAND_PORTS[name]) {
    return false;
  }
  return sendMessage(ns, table, name, "stop", { formatVersion: BODY_VERSION.stop, why: String(why) }, row.pid);
}

/** Exec a one-shot drone: args = [jobId, ...args], temporary. {id, pid}. */
export function runDrone(ns, table, file, host, args, now, deadlineMs = 120000, tag = "") {
  table.jobSeq += 1;
  const id = `drone-${table.boot.toString(36)}-${table.jobSeq}`;
  let droneArgs = args;
  if (!droneArgs) {
    droneArgs = [];
  }
  const pid = ns.exec(
    file,
    host,
    { threads: 1, temporary: true },
    id,
    ...droneArgs,
  );
  if (pid) {
    table.drones[id] = {
      id,
      file,
      host,
      pid,
      tag,
      at: now,
      deadlineAt: now + deadlineMs,
    };
    return { id, pid };
  }
  return { id: null, pid };
}

/**
 * Liveness and deadlines. Marks each row up/starting/stale/dead/stopped (a dead row's pid is cleared: placed again); returns
 * {kills: pids for drone/kill.js, failed: jobs}.
 */
export function checkLobes(table, now, settings = {}) {
  const staleMin = valueOrIfMissing(settings.staleMinMs, 15000);
  const deadMs = valueOrIfMissing(settings.deadMs, 60000);
  const byeMs = valueOrIfMissing(settings.byeWaitMs, 30000);
  const result = { kills: [], failed: [] };
  function addKill(pid, host, file) {
    if (host && file) {
      result.kills.push(`${pid}|${host}|${file}`);
    }
    else {
      result.kills.push(pid);
    }
  }
  for (const row of Object.values(table.rows)) {
    for (const old of row.oldPids) {
      if (now - old.at >= byeMs) {
        addKill(old.pid, old.host, old.file);
      }
    }
    row.oldPids = row.oldPids.filter((old) => now - old.at < byeMs);
    for (const job of Object.values(row.jobs)) {
      if (now > job.deadlineAt) {
        delete row.jobs[job.id];
        result.failed.push({ lobe: row.name, ...job, why: "deadline" });
      }
    }
    if (!row.pid) {
      if (row.lobeStatus !== "stopped") {
        row.lobeStatus = "absent";
      }
      continue;
    }
    if (row.stopAt && now - row.stopAt >= byeMs) {
      addKill(row.pid, row.host, row.file);
      Object.assign(row, { pid: 0, lobeStatus: "stopped", stopAt: 0 });
      continue;
    }
    const heard = Math.max(row.lastAt, row.upAt, row.startedAt, valueOrIfFalsy(row.heardAt, 0));
    const age = now - heard;
    // alive but crawling and holding no job (a screen job blocks its loop by design): restart it
    let slow = false;
    if (row.slow > 0 && !Object.keys(row.jobs).length) {
      slow = true;
    }
    if (age >= deadMs || slow) {
      addKill(row.pid, row.host, row.file);
      Object.assign(row, {
        pid: 0,
        lobeStatus: "dead",
        ackedOrderVersion: 0,
        sentOrderVersion: 0,
        slow: 0,
        paceAt: 0,
        paceTicks: 0,
      });
    } else if (age >= Math.max(staleMin, 3 * row.reportMs)) {
      row.lobeStatus = "stale";
    } else if (row.lastAt || row.upAt) {
      row.lobeStatus = "up";
    } else {
      row.lobeStatus = "starting";
    }
  }
  for (const drone of Object.values(table.drones)) {
    if (now > drone.deadlineAt) {
      delete table.drones[drone.id];
      result.failed.push({ lobe: `drone:${drone.file}`, ...drone, why: "deadline" });
    }
  }
  return result;
}

/** WORLD view.lobes. */
export function lobesView(table, now = 0) {
  const lobeViews = {};
  for (const row of Object.values(table.rows)) {
    const placeRow = ROW_BY_NAME[row.name];
    let onDemand = false;
    if (placeRow && placeRow.onDemand) {
      onDemand = true;
    }
    let bumps = row.orderChangeTimes;
    if (!bumps) {
      bumps = [];
    }
    lobeViews[row.name] = {
      lobeStatus: row.lobeStatus,
      host: row.host,
      pid: row.pid,
      file: row.file,
      at: row.lastAt,
      mode: row.mode,
      why: row.why,
      doing: doingText(row.doing),
      orderChangesPerMinute: bumps.filter((at) => now - at < OV_WINDOW_MS).length,
      onDemand
    };
  }
  return lobeViews;
}

/** One doing value as text: a list joined by ",", an object's values by "/", a number at four figures. */
function doingValueText(value) {
  if (Array.isArray(value)) {
    return value.join(",");
  }
  if (typeof value === "object") {
    return Object.values(value).join("/");
  }
  if (typeof value === "number") {
    return Number(value.toPrecision(4));
  }
  return value;
}

/** A lobe's doing as one short line for the Eye: "k=v" pairs, lists joined, the order's orderVersion dropped; null when none. */
export function doingText(doing) {
  if (!doing || typeof doing !== "object") {
    return null;
  }
  const parts = [];
  for (const [key, value] of Object.entries(doing)) {
    if (key === "orderVersion" || value === null || value === undefined || value === "") {
      continue;
    }
    parts.push(`${key}=${doingValueText(value)}`);
  }
  const line = parts.join(" ");
  if (!line) {
    return null;
  }
  if (line.length > 70) {
    return `${line.slice(0, 69)}…`;
  }
  return line;
}

/** True when the row holds an open casino job. */
function holdsCasinoJob(row) {
  let jobs = row.jobs;
  if (!jobs) {
    jobs = {};
  }
  for (const job of Object.values(jobs)) {
    if (job && job.commandName === "casino") {
      return true;
    }
  }
  return false;
}

/**
 * Running lobes started before the deploy that last moved their code (stamp `code`, tools/lib/ram-table.mjs codeAts;
 * none, or no entry for the file: the stamp's `at`). Stop, re-copy, exec: one a pass. A lobe holding an open casino
 * job waits for it (the session dies with the lobe); its deadline bounds it.
 */
export function staleLobes(table, stamp, code = null) {
  const names = [];
  for (const row of Object.values(table.rows)) {
    if (!row.pid) {
      continue;
    }
    let codeAt = stamp;
    if (code) {
      const fileAt = Number(code[row.file]);
      if (fileAt) {
        codeAt = fileAt;
      }
    }
    if (row.stamp < codeAt) {
      if (!holdsCasinoJob(row)) {
        names.push(row.name);
      }
    }
  }
  return names;
}
