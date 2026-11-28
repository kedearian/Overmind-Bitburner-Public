// plan/dnet/solve.js: the dark net password cracker. This file is the dispatcher: the attack loop and the
// model -> handler table. Pure, 0 GB: nothing here calls ns.
// Each password model has one solver, and each solver states its cost in attempts; the caller checks that cost
// against its budget first. A caller's loop:
//   const attack = planAttack(details, { budget: 60, loose });
//   while (!attackDone(attack)) {
//     send each guess of nextBatch(attack, 12) with ns.dnet.authenticate and stop on a success (attack.solved);
//     read the server log with ns.dnet.heartbleed, then feedBatch(attack, matchAnswers(sent, parseLogLines(logs).answers));
//   }
// parseLogLines and parseClue find plain-text passwords in server logs and clue files, at zero attempts.
// Names, lists and small maths are in solve-data.js; log and clue parsers and costs in solve-read.js; the handlers
// by family in solve-hint.js, solve-probe.js, solve-place.js, solve-number.js and solve-hill.js.
// Callers import from here only. Re-exports use import + export {}, never `export ... from "/x.js"`: the game's
// RAM count reads that path raw, finds no such file and refuses the script.

import { MODEL, RESPONSE_CODE, WORDS, alphabetFor } from "/plan/dnet/solve-data.js";
import { parseLogLines, parseClue, matchAnswers, attackEstimate, authTimeMs, fitLoosePasswords, shouldSkipHeld, threadCap } from "/plan/dnet/solve-read.js";
import { HANDLERS as HINT_HANDLERS, addGuess } from "/plan/dnet/solve-hint.js";
import { HANDLERS as PROBE_HANDLERS } from "/plan/dnet/solve-probe.js";
import { HANDLERS as PLACE_HANDLERS } from "/plan/dnet/solve-place.js";
import { HANDLERS as NUMBER_HANDLERS } from "/plan/dnet/solve-number.js";
import { HANDLERS as HILL_HANDLERS } from "/plan/dnet/solve-hill.js";

export { MODEL, RESPONSE_CODE, alphabetFor };
export { parseLogLines, parseClue, matchAnswers, attackEstimate, authTimeMs, shouldSkipHeld, threadCap };

/** The value as a number, or the fallback when that number is 0 or NaN. */
function nonZeroNumberOr(value, fallback) {
  const converted = Number(value);
  if (converted) {
    return converted;
  }
  return fallback;
}

/** The value as text, or the fallback when the value is empty. */
function textOrIfFalsy(value, fallback) {
  if (value) {
    return String(value);
  }
  return fallback;
}

/** The handler for a model, or the one for unknown models. */
function handlerFor(model) {
  const handler = HANDLERS[model];
  if (handler) {
    return handler;
  }
  return HANDLERS.unknown;
}

// ---------------------------------------------------------------------------
// The attack
// ---------------------------------------------------------------------------

/**
 * Whether the solver for this server has to read the server's log to go on.
 *
 * `heartbleed` refuses while our charisma is under the server's `requiredCharismaSkill`, so
 * below that only solvers with no `observe` work: word lists and one-shot decoders. Two
 * models with an `observe` skip it on some servers: Roman numerals when the hint is one
 * numeral rather than a range, and the sorted echo under five characters (arrangements only).
 */
export function needsFeedback(details) {
  const model = textOrIfFalsy(details.modelId, "");
  if (model === MODEL.LABYRINTH) {
    return true;
  }
  if (model === MODEL.ROMAN) {
    return textOrIfFalsy(details.data, "").includes(",");
  }
  if (model === MODEL.SORTED_ECHO) {
    return nonZeroNumberOr(details.passwordLength, 0) >= 5;
  }
  const handler = handlerFor(model);
  return typeof handler.observe === "function";
}

/**
 * The worst-case time to crack a server, in milliseconds.
 *
 * Attempts times one attempt's time, plus one heartbleed (1.5 attempts) per batch when the
 * solver reads the log. Ranking by attempts alone puts a deep 40-attempt server ahead of a
 * shallow 60-attempt one, and at low charisma the deep one can take ten times as long. A
 * binary search sends one guess per batch, so every attempt pays its own read.
 */
export function crackTimeMs(details, charisma, threads = 1, batch = 12) {
  const attempts = attackEstimate(details);
  const one = authTimeMs(details, charisma, threads);
  const model = textOrIfFalsy(details.modelId, "");
  // guesses per log read
  let each = 1;
  if (model !== MODEL.ROMAN && model !== MODEL.GUESS_NUMBER) {
    each = Math.max(1, nonZeroNumberOr(batch, 12));
  }
  let reads = 0;
  if (needsFeedback(details)) {
    reads = Math.ceil(attempts / each);
  }
  return attempts * one + reads * 1.5 * one;
}

/** Models that cannot work without an alphabet, so an ASCII or unicode password stops them. */
const NEEDS_ALPHABET = new Set([MODEL.TIMING, MODEL.YESNT, MODEL.SPICE, MODEL.MASTERMIND]);

/**
 * Start an attack on one server.
 *
 * `details` is from ns.dnet.getServerDetails. `opts.budget` caps attempts. `opts.loose` is
 * the pool of unattributed passwords seen on the net, filtered by `fitLoosePasswords`. Their answers
 * never reach a solver: a solver reads every answer as a measurement of its own probe.
 *
 * A solver no dearer than the loose list (or four attempts) goes first and the loose passwords
 * follow only if it fails (it's nearly always right; they rarely are). A pricier solver goes
 * after them, since a few attempts can save many.
 */
export function planAttack(details, opts = {}) {
  let data = "";
  if (details.data !== undefined && details.data !== null) {
    data = String(details.data);
  }
  let chars = [];
  if (Array.isArray(opts.chars)) {
    chars = opts.chars;
  }
  const attack = {
    model: textOrIfFalsy(details.modelId, ""),
    answerLength: Math.max(0, nonZeroNumberOr(details.passwordLength, 0)),
    format: textOrIfFalsy(details.passwordFormat, "numeric"),
    difficulty: nonZeroNumberOr(details.difficulty, 0),
    hint: textOrIfFalsy(details.passwordHint, ""),
    data,
    budget: Math.max(1, nonZeroNumberOr(opts.budget, 60)),
    firstGuesses: [],
    post: [],
    queue: [],
    sent: [],
    sentPre: false,
    tried: new Set(),
    offered: new Set(),
    spent: 0,
    solved: null,
    failed: "",
    phase: "start",
    solverState: { chars },
  };
  attack.alphabet = alphabetFor(attack.format);
  let words = WORDS[attack.model];
  if (!words) {
    words = [];
  }
  attack.words = fitLoosePasswords(words, details);
  const fits = fitLoosePasswords(opts.loose, details);
  const after = attackEstimate(details) <= Math.max(4, fits.length);
  // Kept out of `tried`: a pre guess's answer never reaches the solver, and a loose "0000" is also the
  // yesn't probe for 0 (and the pepper count's, and the sorted echo's base). A probe the solver still
  // needs is sent again, one attempt, rather than skipped with its measurement unread.
  for (const text of fits) {
    if (text.length > 100 || attack.offered.has(text)) {
      continue;
    }
    attack.offered.add(text);
    if (after) {
      attack.post.push(text);
    }
    else {
      attack.firstGuesses.push(text);
    }
  }
  if (NEEDS_ALPHABET.has(attack.model) && !attack.alphabet) {
    attack.failed = `a ${attack.format} password has no alphabet to search`;
    return attack;
  }
  step(attack);
  return attack;
}

/** True when the attack has an answer, or has run out of ideas or budget. */
export function attackDone(attack) {
  if (attack.solved !== null) {
    return true;
  }
  if (!attack.failed) {
    return false;
  }
  if (attack.post && attack.post.length) {
    return false;
  }
  return true;
}

/**
 * Try this password next, ahead of everything the solver planned.
 *
 * The server's own log sometimes prints its own password. One attempt settles it, so it
 * jumps the queue, into `pre` (whose answers the solver ignores: it's not a probe).
 */
export function offerCandidate(attack, password) {
  if (password === null || password === undefined) {
    return false;
  }
  const text = String(password);
  if (text.length > 100 || attack.tried.has(text) || attack.offered.has(text)) {
    return false;
  }
  attack.offered.add(text);
  attack.firstGuesses.unshift(text);
  return true;
}

/**
 * The next guesses to send.
 *
 * Guesses in a batch don't depend on each other's answers, so one heartbleed covers them.
 * A solver that must see each answer first returns a batch of one.
 */
export function nextBatch(attack, max = 12) {
  if (attackDone(attack)) {
    return [];
  }
  const room = attack.budget - attack.spent;
  if (room <= 0) {
    attack.failed = `the budget of ${attack.budget} attempts is spent`;
    return [];
  }
  if (attack.firstGuesses.length) {
    const take = Math.min(Math.max(1, max), room, attack.firstGuesses.length);
    attack.sent = attack.firstGuesses.splice(0, take);
    attack.sentPre = true;
    attack.spent += attack.sent.length;
    return attack.sent;
  }
  if (!attack.failed && !attack.queue.length) {
    step(attack);
  }
  // Solver's dry: the loose passwords held for afterwards are the last try.
  if (!attack.queue.length && attack.post && attack.post.length) {
    for (const text of attack.post.splice(0)) {
      if (attack.tried.has(text)) {
        continue;
      }
      attack.tried.add(text);
      attack.firstGuesses.push(text);
    }
    if (attack.firstGuesses.length) {
      attack.failed = "";
      return nextBatch(attack, max);
    }
  }
  if (attackDone(attack)) {
    return [];
  }
  if (!attack.queue.length) {
    if (!attack.failed) {
      attack.failed = "no candidates left";
    }
    return [];
  }
  const take = Math.min(Math.max(1, max), room, attack.queue.length);
  attack.sent = attack.queue.splice(0, take);
  attack.sentPre = false;
  attack.spent += attack.sent.length;
  return attack.sent;
}

/**
 * Give the attack the answers to the batch it last returned.
 *
 * `answers` comes from `matchAnswers`. A 200 means the guess was right; the caller already
 * knows from authenticate, but accepting it here keeps both paths the same.
 */
export function feedBatch(attack, answers) {
  let list = [];
  if (Array.isArray(answers)) {
    list = answers;
  }
  const fromPre = attack.sentPre;
  attack.sent = [];
  attack.sentPre = false;
  const queued = attack.queue.length;
  const lost = [];
  for (const answer of list) {
    if (!answer) {
      continue;
    }
    if (Number(answer.code) === RESPONSE_CODE.SUCCESS) {
      attack.solved = answer.guess;
      return;
    }
    if (fromPre) {
      continue;
    }
    if (answer.missing) {
      lost.push(answer.guess);
      continue;
    }
    const handler = handlerFor(attack.model);
    if (handler.observe) {
      handler.observe(attack, answer);
    }
  }
  // A lost answer (another reader took the line, or a timed-out guess that logged nothing) is a question
  // still open: ask it again, ahead of the queue, so the phase isn't stepped past it with a hole in its
  // data. One lost count would leave a multiset wrong for the whole crack. Not when the handler emptied the queue
  // on an answer in this batch (the position settled): the lost probes asked about it.
  let settled = false;
  if (queued && !attack.queue.length) {
    settled = true;
  }
  if (lost.length && !fromPre && !settled) {
    attack.queue.unshift(...lost);
  }
  if (!fromPre && !attack.queue.length && !attackDone(attack)) {
    step(attack);
  }
}

/** Ask the model for the next round of guesses. */
function step(attack) {
  const handler = handlerFor(attack.model);
  handler.step(attack);
  if (!attack.queue.length && !attack.firstGuesses.length && !attackDone(attack)) {
    let name = attack.model;
    if (!name) {
      name = "an unknown model";
    }
    attack.failed = `${name} ran out of candidates`;
  }
}

/** The model -> handler table: every family's handlers, plus the sorted echo below. */
const HANDLERS = {
  ...HINT_HANDLERS,
  ...PROBE_HANDLERS,
  ...PLACE_HANDLERS,
  ...NUMBER_HANDLERS,
  ...HILL_HANDLERS,
};

/**
 * The sorted echo.
 *
 * The hint is the password sorted, so a short one is just its arrangements. From five
 * characters up the server also reports the RMS deviation, which inverts exactly: all zeros
 * gives the sum of squares, and a 9 in one position shifts it by 81 - 18 * digit.
 */
HANDLERS[MODEL.SORTED_ECHO] = {
  step(attack) {
    if (attack.phase === "start") {
      let sorted = attack.data;
      if (!sorted) {
        sorted = attack.hint.trim().split(/\s+/).pop();
      }
      if (!sorted) {
        sorted = "";
      }
      attack.solverState.sorted = sorted;
      attack.solverState.pending = [];
      if (attack.answerLength < 5 || sorted.length !== attack.answerLength || /[^0-9]/.test(sorted)) {
        attack.phase = "permute";
      } else {
        attack.solverState.probes = new Array(attack.answerLength).fill(null);
        attack.phase = "probe";
        addGuess(attack, "0".repeat(attack.answerLength));
        for (let i = 0; i < attack.answerLength; i++) {
          addGuess(attack, "0".repeat(i) + "9" + "0".repeat(attack.answerLength - i - 1));
        }
        return;
      }
    }
    if (attack.phase === "permute") {
      attack.phase = "done";
      for (const candidate of permutations(attack.solverState.sorted.split(""))) {
        addGuess(attack, candidate);
      }
      return;
    }
    if (attack.phase === "probe") {
      const digits = attack.solverState.probes;
      if (!Number.isFinite(attack.solverState.base) || digits.some((digit) => digit === null)) {
        attack.phase = "permute";
        step(attack);
        return;
      }
      attack.phase = "done";
      addGuess(attack, digits.join(""));
      return;
    }
    attack.failed = "the deviation did not resolve the password";
  },
  observe(attack, answer) {
    if (attack.phase !== "probe") {
      return;
    }
    const match = textOrIfFalsy(answer.data, "").match(/RMS Deviation:\s*([\d.]+)/);
    let rmsd = NaN;
    if (match) {
      rmsd = Number(match[1]);
    }
    if (!Number.isFinite(rmsd)) {
      return;
    }
    const error = rmsd * rmsd * attack.answerLength;
    const at = String(answer.guess).indexOf("9");
    if (at === -1) {
      attack.solverState.base = error;
      for (const held of attack.solverState.pending) {
        attack.solverState.probes[held.at] = digitFrom(error, held.error);
      }
      attack.solverState.pending = [];
      return;
    }
    if (!Number.isFinite(attack.solverState.base)) {
      attack.solverState.pending.push({ at, error });
      return;
    }
    attack.solverState.probes[at] = digitFrom(attack.solverState.base, error);
  },
};

/** The digit under a sorted echo probe, from the base error and the probe error. */
function digitFrom(base, error) {
  return String(Math.max(0, Math.min(9, Math.round((base + 81 - error) / 18))));
}

/** Every distinct arrangement of a multiset of characters. Used only for short passwords. */
function permutations(chars) {
  const out = [];
  const sorted = chars.slice().sort();
  const used = new Array(sorted.length).fill(false);
  const current = [];
  function walk() {
    if (out.length >= 400) {
      return;
    }
    if (current.length === sorted.length) {
      out.push(current.join(""));
      return;
    }
    let previous = null;
    for (let i = 0; i < sorted.length; i++) {
      if (used[i] || sorted[i] === previous) {
        continue;
      }
      previous = sorted[i];
      used[i] = true;
      current.push(sorted[i]);
      walk();
      current.pop();
      used[i] = false;
    }
  }
  walk();
  return out;
}
