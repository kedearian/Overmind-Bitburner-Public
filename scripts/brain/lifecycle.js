// brain/lifecycle.js: mode, the one recovery path, the deploy watch, the doorbell wait.
// Install, reload, node change and brain restart are told apart by the index header vs
// the game's epoch (resetInfo.lastAugReset) and node.
// Deploy: the stamp is read at module load by os-brain.js, before its first await
// (a later read can adopt a stamp written mid-push); a later `at` -> reboot drone, retried every 5 min, unless the
// stamp's `code` says the brain's own code did not move: then the brain adopts it and restarts only the moved lobes.
// Gotcha: a missing mode block means `gated`: no breach on a guess.

import { PORT, waitForWrite } from "/core/ports.js";
import { readJson, dropScope } from "/core/state.js";
import { NODE_ORDER } from "/brain/steps.js";

export const DEPLOY_FILE = "state/os-deploy.txt";
export const REBOOT_DRONE = "drone/reboot.js";

/** flags {full-auto, gated} + saved mode block data -> {mode, why, save}. */
export function resolveMode(flags = {}, saved = null) {
  if (flags["gated"] === true) {
    let why = "--gated";
    if (flags["full-auto"] === true) {
      why = "--gated_overrides_--full-auto";
    }
    return { mode: "gated", why: why, save: true };
  }
  if (flags["full-auto"] === true) {
    return { mode: "full-auto", why: "--full-auto", save: true };
  }
  if (saved && saved.mode === "full-auto") {
    return { mode: "full-auto", why: "saved", save: false };
  }
  let why = "never-saved";
  if (saved && saved.mode === "gated") {
    why = "saved";
  }
  return { mode: "gated", why: why, save: false };
}

/**
 * Which case: first | restart | install | node. Reload reads as restart (same handling). A flume back into the same
 * node keeps its name: a later node start (getResetInfo lastNodeReset) is a new node too, so the played
 * hours, installs, market and casino flags of the old run must not carry into it.
 */
export function recoveryCase(index, game) {
  if (!index) {
    return "first";
  }
  if (String(index.node) !== String(game.node)) {
    return "node";
  }
  const bothStartsKnown = Number.isFinite(index.nodeStart) && Number.isFinite(game.nodeStart);
  if (bothStartsKnown && game.nodeStart !== index.nodeStart) {
    return "node";
  }
  if (Number(index.epoch) !== Number(game.epoch)) {
    return "install";
  }
  return "restart";
}

// The highest BitNode 10 level in NODE_ORDER.
const bn10Levels = [];
for (const [nodeNumber, level] of NODE_ORDER) {
  if (nodeNumber === 10) {
    bn10Levels.push(level);
  }
}
const LAST_BN10 = Math.max(...bn10Levels);

/**
 * The Eye's switches at wake, from the saved block (scope forever). A new node clears the ROUTE force (its gate was
 * checked on the node it was pressed on), turns INFIL back on and PAGE back to auto (Rule: a press holds for the rest of that node only).
 * The block carries its node, so a node wake that died before its first save still clears them on the next one.
 * HANDS stays: the player took the screen (brain/jobs.js handsHeld holds the jobs).
 * Rule: WAIT SLEEVES is set once per 10.x node: on for the last BN10 level in NODE_ORDER, off for the earlier ones. The Eye's
 * switch decides inside the node.
 */
export function wakeSwitches(saved, nodeKey, kase) {
  // spreading a missing saved block gives the defaults alone
  let switches = {
    infilAuto: true,
    pageRead: "auto",
    routeForce: null,
    waitSleeves: false,
    ...saved,
  };
  if (kase === "node" || (switches.node && switches.node !== nodeKey)) {
    switches = {
      ...switches,
      infilAuto: true,
      pageRead: "auto",
      routeForce: null,
    };
  }
  if (/^10\./.test(nodeKey) && switches.waitSleevesAt !== nodeKey) {
    const level = Number(nodeKey.split(".")[1]);
    switches = {
      ...switches,
      waitSleeves: level >= LAST_BN10,
      waitSleevesAt: nodeKey,
      waitSleevesNode: undefined,
    };
  }
  return { ...switches, node: nodeKey };
}

/** Apply the case to the index (in place: an install drops its install-scoped blocks, a node change its node ones too)
 * and stamp the header with the game's values. Returns {bootCase}. */
export function recoverIndex(index, game) {
  const kase = recoveryCase(index, game);
  if (kase === "first") {
    return { bootCase: kase };
  }
  if (kase === "install" || kase === "node") {
    dropScope(index, "install");
  }
  if (kase === "node") {
    dropScope(index, "node");
  }
  index.epoch = game.epoch;
  index.node = game.node;
  index.boot = game.boot;
  if (Number.isFinite(game.nodeStart)) {
    index.nodeStart = game.nodeStart;
  }
  return { bootCase: kase };
}

/** A stamp's `at` as a number: 0 when the stamp or its time is missing or unreadable. */
function stampTime(stamp) {
  if (!stamp) {
    return 0;
  }
  const at = Number(stamp.at);
  if (!at) {
    return 0;
  }
  return at;
}

/** The stamp's `at` (0 when missing or unreadable) and code (null when absent). Call at module load. */
export function readDeployStamp(ns) {
  const stamp = readJson(ns, DEPLOY_FILE);
  let code = null;
  if (stamp && stamp.code && typeof stamp.code === "object") {
    code = stamp.code;
  }
  return { at: stampTime(stamp), code: code };
}

/** The watch: the stamp seen at load. A stamp first seen later is a new deploy. */
export function makeDeployWatch(stampAtLoad) {
  return { loadAt: stampTime(stampAtLoad), triedAt: 0 };
}

/**
 * {reboot, adopt, why}: a new stamp whose `code` says the brain's own import closure did not move since the stamp it
 * runs on is adopted: the brain keeps running and restarts only the lobes it moved, so no boot pass acts on a
 * half-read world. Otherwise reboot, when the last try is 5 min old.
 */
export function checkDeploy(watch, stampNow, now, retryMs = 300000) {
  const at = stampTime(stampNow);
  if (!at || at === watch.loadAt) {
    return { reboot: false, why: "same" };
  }
  const code = stampNow.code;
  if (code && Number(code["os-brain.js"]) <= watch.loadAt) {
    watch.loadAt = at;
    return { reboot: false, adopt: true, why: `stamp=${at}` };
  }
  if (watch.triedAt && now - watch.triedAt < retryMs) {
    return { reboot: false, why: "retryWait" };
  }
  watch.triedAt = now;
  return { reboot: true, why: `stamp=${at}` };
}

/** Exec the reboot drone: home when it fits, else the drone host (at 8 GB the brain leaves
 *  home too little; only that host holds drone files). It kills this brain, execs os-brain.js on home. */
export function rebootNow(ns, jobId, droneHost = null) {
  const thisScript = ns.self();
  const hosts = ["home"];
  if (droneHost) {
    hosts.push(droneHost);
  }
  for (const host of hosts) {
    const runOptions = { threads: 1, temporary: true };
    const pid = ns.exec(REBOOT_DRONE, host, runOptions, jobId, thisScript.pid, ...thisScript.args);
    if (pid) {
      return pid;
    }
  }
  return 0;
}

/** The brain's wait: an INBOX/ERRORS write or `ms`, whichever first (asleep race). */
export function waitForDoorbell(ns, ms) {
  return waitForWrite(ns, [PORT["INBOX"], PORT["ERRORS"]], ms);
}
