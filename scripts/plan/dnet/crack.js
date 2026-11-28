// plan/dnet/crack.js: one dark net server cracked, the way the scout does it. Owner: the dnet lobe (this worker
// code is the lobe's hands); copied to every agent host with AGENT_FILES; worker/dnet/scout.js imports it. Loose
// passwords that fit, then leaks from the server's own log, then the solver (plan/dnet/solve.js); a
// session resumed on a known password; held marks posted to the book. `scout` is the scout's state
// {host, by, mine, held, dropped, outbox, n, note, log, send, auth, session, logs, stop?}: the scout hands in
// `send` (the bus), the three ns.dnet calls and an optional `stop()` (true once it must retire), so this file
// stays pure (0 GB) like the policy.
// Gotchas: a timeout logs nothing, so a guess is resent (three tries: we make no backdoors); a log read
// REMOVES the lines another scout's crack may wait on, so the caller claims the host first.

import { findBody } from "/plan/dnet/book.js";
import { RESPONSE_CODE, attackDone, feedBatch, matchAnswers, nextBatch, offerCandidate, parseLogLines, planAttack } from "/plan/dnet/solve.js";
import { heldMark } from "/plan/dnet/policy.js";

const HARVEST_RETRY_MS = 60000; // a log read refused for an unknown reason: short skip
const LOG_LINES = 200; // MAX_LOG_LINES (packetSniffing.ts): the whole log, so noise pushed mid-batch never hides an answer

/** The value as a number, or the fallback when that number is 0 or NaN. */
function nonZeroNumberOr(value, fallback) {
  const converted = Number(value);
  if (converted) {
    return converted;
  }
  return fallback;
}

/** The keys of a map, or none when there is no map. */
function keysOf(map) {
  if (!map) {
    return [];
  }
  return Object.keys(map);
}

/** Post a find through the scout's sender (worker/dnet/scout.js): finds that miss wait in its outbox. */
function send(ns, scout, find, keepIt) {
  return scout.send(find, keepIt);
}

/** A held mark goes to the book (every scout skips it) and to our own copy at once. */
export function markHeld(ns, scout, host, details, need, why, retry = 0, kind = "") {
  scout.tallies.skipped += 1;
  scout.note = `${host} ${why}`;
  const mark = heldMark(details, need, why, retry, kind);
  scout.held[host] = mark;
  scout.log.decide(`held:${host}`, "hold", { host, why: String(why).replace(/ /g, "_") });
  send(ns, scout, findBody("held", host, scout.by, mark));
}

/** Sessions are per pid: a restarted scout presents the password again, free of any wait. */
export function resumeSession(ns, scout, target) {
  if (target.details.hasSession) {
    return true;
  }
  if (target.known === undefined) {
    return false;
  }
  const result = scout.session(target.name, target.known);
  if (result && result.success) {
    return true;
  }
  dropPassword(ns, scout, target.name, target.known); // a server rebuilt under the same name has a new password
  return false;
}

function dropPassword(ns, scout, host, password) {
  scout.dropped[host] = password;
  delete scout.mine[host];
  send(ns, scout, findBody("drop", host, scout.by, null));
}

/** Open the target with the view's password; a refusal drops it from the book. */
export async function openWithKnownPassword(ns, scout, target) {
  const result = await tryPassword(scout, target.name, target.known);
  if (result.success) {
    keepPassword(ns, scout, target.name, target.known, target.details);
  }
  else if (!result.gone) {
    dropPassword(ns, scout, target.name, target.known);
  }
  let outcome = "knownFailed";
  if (result.success) {
    outcome = "known";
  }
  scout.log.decide(`open:${target.name}`, outcome, { host: target.name });
  return result.success;
}

/**
 * Crack one server. `blind` (charisma under its level): no log to read, only a solver that needs no
 * answer. `cfg` is the view's configuration (crackBudget, batch, claimMs). True when the password landed.
 */
export async function crackServer(ns, scout, view, target, cfg, cha) {
  const host = target.name;
  scout.act = `crack:${host}`;
  let loose = [];
  if (view && Array.isArray(view.loose)) {
    loose = view.loose;
  }
  let allChars = [];
  if (view && Array.isArray(view.chars)) {
    allChars = view.chars;
  }
  const chars = allChars.filter((row) => Boolean(row) && row.host === host);
  const budget = Math.max(1, nonZeroNumberOr(cfg.crackBudget, 520));
  const attack = planAttack(target.details, { budget, loose, chars });
  let hosts = [];
  if (view) {
    const bookHosts = [view.passwordByHost, view.held, view.claims].flatMap(keysOf);
    let agents = view.agents;
    if (!agents) {
      agents = {};
    }
    const agentHosts = Object.values(agents).map((agent) => agent.host);
    hosts = bookHosts.concat(agentHosts);
  }
  // Renewed a third of the way into the lease: a batch of 12 plus the read runs 13.5 attempt times,
  // past one lease on a deep server, and a keep-false renewal can drop on a full port.
  let leased = 0;
  function renewLease() {
    if (Date.now() - leased < cfg.claimMs / 3) {
      return;
    }
    leased = Date.now();
    send(ns, scout, findBody("claim", host, scout.by, { until: leased + cfg.claimMs }), false);
  }
  while (!attackDone(attack)) {
    if (scout.stop && scout.stop()) {
      return false; // new code on the net: we retire mid-crack, the claim lapses
    }
    const guesses = nextBatch(attack, Math.max(1, nonZeroNumberOr(cfg.batch, 12)));
    if (!guesses.length) {
      break;
    }
    const sent = [];
    let gone = false;
    for (const guess of guesses) {
      renewLease();
      const result = await tryPassword(scout, host, guess);
      if (result.gone) {
        gone = true;
        break;
      }
      if (result.success) {
        attack.solved = guess;
        break;
      }
      sent.push(guess); // a guess that timed out logged nothing: the read marks it missing and it is asked again
    }
    if (gone) {
      return false;
    }
    if (attack.solved !== null) {
      break;
    }
    if (target.blind) {
      feedBatch(attack, []);
      continue;
    }
    if (!sent.length) {
      continue;
    }
    renewLease();
    const { lines, code } = await harvestLog(ns, scout, host, hosts);
    if (!lines) {
      // offline or migrated is no failed crack: another scout meets it where it went
      if (code === RESPONSE_CODE.SERVICE_UNAVAILABLE || code === RESPONSE_CODE.DIRECT_CONNECTION_REQUIRED) {
        return false;
      }
      scout.tallies.failed += 1;
      const need = nonZeroNumberOr(target.details.requiredCharismaSkill, 0);
      if (code === RESPONSE_CODE.NOT_ENOUGH_CHARISMA) {
        markHeld(ns, scout, host, target.details, need, `logsRefused cha=${Math.round(cha)} need=${need}`);
      } else {
        markHeld(ns, scout, host, target.details, 0, `logsRefused code=${code}`, HARVEST_RETRY_MS);
      }
      return false;
    }
    for (const leak of lines.leaks) {
      if (leak.self || leak.host === host) {
        offerCandidate(attack, leak.password);
      }
    }
    feedBatch(attack, matchAnswers(sent, lines.answers));
  }
  if (attack.solved === null) {
    scout.tallies.failed += 1;
    let reason = attack.failed;
    if (!reason) {
      reason = "noAnswer";
    }
    markHeld(ns, scout, host, target.details, 0, `solver=${reason} spent=${attack.spent}`);
    return false;
  }
  keepPassword(ns, scout, host, attack.solved, target.details);
  scout.log.decide(`open:${host}`, "cracked", { host, model: target.details.modelId, spent: attack.spent });
  return true;
}

// One attempt; a timeout logs nothing, so resend, up to three tries.
async function tryPassword(scout, host, guess) {
  for (let i = 0; i < 3; i++) {
    const answer = await scout.auth(host, guess);
    if (!answer) {
      return { success: false, gone: true };
    }
    if (answer.success) {
      return { success: true, gone: false };
    }
    if (answer.code === RESPONSE_CODE.REQUEST_TIMEOUT) {
      continue;
    }
    const gone = answer.code === RESPONSE_CODE.SERVICE_UNAVAILABLE || answer.code === RESPONSE_CODE.DIRECT_CONNECTION_REQUIRED;
    return { success: false, gone };
  }
  return { success: false, gone: false };
}

/**
 * Read the host's whole log; free passwords go out as a clue find. {lines, code}: lines null on refusal.
 * `hosts` are the names we know, so a leak whose host holds a ":" splits right (parseLogLines).
 */
export async function harvestLog(ns, scout, host, hosts = []) {
  const result = await scout.logs(host, LOG_LINES);
  if (!result || !result.success) {
    let code = 0;
    if (result) {
      code = nonZeroNumberOr(result.code, 0);
    }
    return { lines: null, code };
  }
  let extraHosts = [];
  if (Array.isArray(hosts)) {
    extraHosts = hosts;
  }
  const known = [host, scout.host, ...Object.keys(scout.mine), ...Object.keys(scout.held), ...extraHosts];
  const lines = parseLogLines(result.logs, known);
  const pw = {};
  const loose = [...lines.loose];
  for (const leak of lines.leaks) {
    if (leak.self) {
      pw[host] = leak.password;
    }
    else if (leak.host) {
      pw[leak.host] = leak.password;
    }
    else {
      loose.push(leak.password);
    }
  }
  for (const [leakHost, password] of Object.entries(pw)) {
    if (!(leakHost in scout.mine)) {
      scout.mine[leakHost] = password;
    }
  }
  if (Object.keys(pw).length || loose.length) {
    const clue = { passwordByHost: pw, loose, chars: [] };
    send(ns, scout, findBody("clue", host, scout.by, clue));
  }
  return { lines, code: RESPONSE_CODE.SUCCESS };
}

function keepPassword(ns, scout, host, password, details) {
  scout.mine[host] = password;
  delete scout.held[host];
  scout.tallies.cracked += 1;
  const seen = {
    model: details.modelId,
    depth: details.depth,
    difficulty: details.difficulty,
    charismaNeeded: details.requiredCharismaSkill,
  };
  send(ns, scout, findBody("password", host, scout.by, { foundPassword: password, seen }));
}
