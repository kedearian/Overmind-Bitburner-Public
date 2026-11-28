// plan/dnet/solve-place.js: the pepper and mastermind handlers (the servers that answer with how many characters
// sit in exactly the right place) and the layout search they share. Owner: plan/dnet/solve.js, whose table
// merges HANDLERS from here. Pure, 0 GB: nothing here calls ns. Copied to every dark net host (AGENT_LIBS), so
// it imports solve-data.js and solve-hint.js's push only.

import { FILLER, MODEL, clueCharsFirst } from "/plan/dnet/solve-data.js";
import { addGuess } from "/plan/dnet/solve-hint.js";

const HANDLERS = {};
// A one-probe-per-symbol scan stops when the counts reach the length, about A k / (k + 1) probes for k distinct
// symbols; the group test (mastermind only) costs about 4 k log2(A / k): cheaper from this many symbols on.
const GROUP_MIN_ALPHABET = 17;
const GROUP_ROOT = 4;
const COUNT_BATCH = 16;
const MAX_CANDIDATES = 16;
const MAX_NODES = 200000;
const MAX_ROUNDS = 8;

/**
 * The pepper server and the mastermind server.
 *
 * Both answer with how many characters sit in exactly the right place (the mastermind adds how many sit in the
 * wrong place). The attack:
 *
 *   1. count  - the multiset. One attempt per repeated character, or for a mastermind over a large alphabet the
 *               group test: a guess of distinct symbols answers exact + misplaced = how many of them are in the
 *               password (darknetAuthUtils getMisplacedCorrectCharsCount), and a guess may be longer than the
 *               password (authenticate takes up to 100 characters), so quarters of the alphabet, then halves of
 *               every quarter that holds something, find the k symbols in about 4 k log2(A / k) attempts. The
 *               counts follow, one repeated-character attempt each but the last.
 *   2. place  - layouts. Each probe is the multiset shuffled over the positions; its answer, how many positions
 *               hit, is a constraint. About 2 L layouts, one read, then every layout that satisfies every answer
 *               (search); those go as the next guesses, and a wrong one is one more constraint. A bit-plane probe
 *               (one symbol on half the positions) answers under one bit; a full layout answers about two.
 *   3. walk   - the search capped or the rounds spent (long password, many repeats): one character on one
 *               position at a time. Slower, but always finishes.
 *
 * The one-symbol-per-position answer sets the count phase's floor: a position's symbol is known only once it has
 * been tried there (or the other A - 1 have), one symbol a probe, so the last position settles after about
 * A L / (L + 1) probes whatever the order. The pepper pays that; the mastermind's misplaced count is what lets
 * the group test skip it.
 */
function exactCountAttack(readCount, readTotal) {
  return {
    step(attack) {
      const state = attack.solverState;
      if (attack.phase === "start") {
        state.counts = {};
        state.total = 0;
        state.pool = clueCharsFirst(attack.alphabet, state.chars).split("");
        state.rounds = 0;
        if (readTotal && attack.alphabet.length >= GROUP_MIN_ALPHABET) {
          attack.phase = "group";
        } else {
          attack.phase = "count";
        }
        if (attack.phase === "group") {
          state.groups = [];
          const groupSize = Math.ceil(attack.alphabet.length / GROUP_ROOT);
          for (let i = 0; i < attack.alphabet.length; i += groupSize) {
            const group = makeGroup(attack.alphabet.slice(i, i + groupSize), null, null);
            state.groups.push(group);
            ask(attack, group);
          }
          return;
        }
      }
      if (attack.phase === "group") {
        if (groupStep(attack)) {
          return;
        }
        attack.phase = "mult";
        // Every symbol of every group whose symbols are all in the password.
        let foundText = "";
        for (const group of state.groups) {
          if (group.matchTotal !== null && group.matchTotal === group.groupChars.length) {
            foundText += group.groupChars;
          }
        }
        const found = foundText.split("");
        state.found = found;
        // When the found symbols fill the password, each one appears once; otherwise its count is still open.
        let startCount = null;
        if (found.length === attack.answerLength) {
          startCount = 1;
        }
        for (const char of found) {
          state.counts[char] = startCount;
        }
        if (!found.length) {
          attack.failed = "no character of the alphabet is in the password";
          return;
        }
        for (const char of found.slice(0, -1)) {
          if (state.counts[char] === null) {
            addGuess(attack, char.repeat(attack.answerLength));
          }
        }
        if (attack.queue.length) {
          return;
        }
      }
      if (attack.phase === "mult") {
        const open = state.found.filter((char) => state.counts[char] === null);
        if (open.length > 1) {
          // Lost answers, asked again.
          for (const char of open.slice(0, -1)) {
            attack.queue.push(char.repeat(attack.answerLength));
          }
          return;
        }
        if (open.length === 1) {
          // The last open count is whatever the others leave of the length.
          let known = 0;
          for (const char of state.found) {
            const count = state.counts[char];
            if (count) {
              known += count;
            }
          }
          state.counts[open[0]] = attack.answerLength - known;
        }
        attack.phase = "place";
      }
      if (attack.phase === "count") {
        if (state.total >= attack.answerLength || !state.pool.length) {
          attack.phase = "place";
        } else {
          const nextChars = state.pool.splice(0, COUNT_BATCH);
          for (const char of nextChars) {
            addGuess(attack, char.repeat(attack.answerLength));
          }
          return;
        }
      }
      if (attack.phase === "place") {
        const chars = Object.keys(state.counts).filter((char) => state.counts[char] > 0);
        if (!chars.length) {
          attack.failed = "no character of the alphabet is in the password";
          return;
        }
        state.constraints = [];
        // A 32-bit hash of the characters seeds the layout shuffles (>>> 0 keeps it an unsigned 32-bit number).
        let hash = 0;
        for (const char of chars.join("").split("")) {
          hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
        }
        state.seed = attack.answerLength * 7919 + hash;
        attack.phase = "assemble";
        layouts(attack, Math.min(24, Math.max(6, Math.round(1.5 * attack.answerLength))));
        return;
      }
      if (attack.phase === "assemble") {
        const { found, truncated } = search(attack);
        state.rounds += 1;
        if (state.rounds <= MAX_ROUNDS && (found.length || truncated)) {
          for (const candidate of found) {
            addGuess(attack, candidate);
          }
          if (truncated || found.length >= MAX_CANDIDATES) {
            layouts(attack, 8);
          }
          if (attack.queue.length) {
            return;
          }
        }
        attack.phase = "walk";
      }
      if (attack.phase === "walk") {
        if (!state.slots) {
          state.slots = new Array(attack.answerLength).fill(null);
        }
        if (!state.left) {
          state.left = { ...state.counts };
        }
        walkPositions(attack);
        return;
      }
      attack.failed = "no candidates left";
    },
    observe(attack, answer) {
      const state = attack.solverState;
      const guess = String(answer.guess);
      if (attack.phase === "group") {
        let groups = state.groups;
        if (!groups) {
          groups = [];
        }
        const group = groups.find((one) => one.groupChars === guess);
        const total = readTotal(answer);
        if (group && group.matchTotal === null && Number.isFinite(total)) {
          group.matchTotal = total;
        }
        return;
      }
      const count = readCount(answer);
      if (!Number.isFinite(count)) {
        return;
      }
      if (attack.phase === "count" || attack.phase === "mult") {
        const char = guess[0];
        const countOpen = state.counts[char] === undefined || state.counts[char] === null;
        if (guess === char.repeat(attack.answerLength) && countOpen) {
          state.counts[char] = count;
          state.total += count;
        }
        return;
      }
      if (attack.phase === "assemble" && state.constraints && guess.length === attack.answerLength) {
        state.constraints.push({ guessText: guess, hitCount: count });
        return;
      }
      // The one real character of a walk probe (the rest is filler).
      let char = guess.split("").find((one) => one !== FILLER);
      if (!char) {
        char = "";
      }
      if (attack.phase === "walk" && state.slots && count === 1 && char) {
        const position = guess.indexOf(char);
        if (position >= 0 && state.slots[position] === null) {
          state.slots[position] = char;
          state.left[char] -= 1;
          // Position settled: the rest of this batch asks an answered question.
          attack.queue.length = 0;
        }
      }
    },
  };
}

/** A new group-test node: its symbols, its answer `t` (null until known), and its place in the split tree. */
function makeGroup(symbols, parent, sibling) {
  return {
    groupChars: symbols,
    matchTotal: null,
    parent: parent,
    siblingGroup: sibling,
    split: false,
    asked: 0,
  };
}

/** Send a group node's probe; a lost answer is asked again straight into the queue (push would refuse a repeat). */
function ask(attack, group) {
  group.asked += 1;
  if (group.asked === 1) {
    addGuess(attack, group.groupChars);
  } else {
    attack.queue.push(group.groupChars);
  }
}

/**
 * One round of the group test: a right half's count is its parent's less its sibling's, a node with some but not
 * all of its symbols in the password splits, and a node whose answer never came is asked again. True while a
 * probe is out.
 */
function groupStep(attack) {
  const groups = attack.solverState.groups;
  let moved = true;
  while (moved) {
    moved = false;
    for (const group of groups) {
      if (group.matchTotal === null && group.siblingGroup && group.siblingGroup.matchTotal !== null && group.parent.matchTotal !== null) {
        group.matchTotal = group.parent.matchTotal - group.siblingGroup.matchTotal;
        moved = true;
      }
      if (group.matchTotal !== null && group.matchTotal > 0 && group.matchTotal < group.groupChars.length && !group.split) {
        group.split = true;
        const half = Math.ceil(group.groupChars.length / 2);
        const left = makeGroup(group.groupChars.slice(0, half), group, null);
        const right = makeGroup(group.groupChars.slice(half), group, left);
        groups.push(left, right);
        ask(attack, left);
        moved = true;
      }
    }
  }
  if (attack.queue.length) {
    return true;
  }
  for (const group of groups) {
    if (group.matchTotal === null && !group.siblingGroup && group.asked < 4) {
      ask(attack, group);
    } else if (group.matchTotal === null && group.siblingGroup && group.siblingGroup.matchTotal === null && group.siblingGroup.asked > 0 && group.siblingGroup.asked < 4) {
      ask(attack, group.siblingGroup);
    }
  }
  return attack.queue.length > 0;
}

/** `count` fresh shuffles of the multiset over the positions, from the attack's own seeded generator. */
function layouts(attack, count) {
  const state = attack.solverState;
  const base = [];
  for (const [char, times] of Object.entries(state.counts)) {
    for (let i = 0; i < times; i++) {
      base.push(char);
    }
  }
  const random = makeRandom(state.seed);
  let made = 0;
  let tries = 0;
  while (made < count && tries < count * 4) {
    // Fisher-Yates shuffle of a copy of the multiset.
    const row = base.slice();
    for (let i = row.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      const swap = row[i];
      row[i] = row[j];
      row[j] = swap;
    }
    const text = row.join("");
    if (!attack.tried.has(text)) {
      addGuess(attack, text);
      made += 1;
    }
    tries++;
  }
  // Next seed, kept an unsigned 32-bit number.
  state.seed = (state.seed + 1) >>> 0;
}

/** mulberry32: the same layouts on every run, so a crack replays. The bit maths is the generator itself. */
function makeRandom(seed) {
  let current = seed >>> 0;
  return function nextRandom() {
    current = (current + 0x6d2b79f5) | 0;
    let mixed = current;
    mixed = Math.imul(mixed ^ (mixed >>> 15), mixed | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Every layout of the multiset that hits each probe on exactly as many positions as it answered, capped at
 * MAX_CANDIDATES. Positions fill left to right; a probe already over its answer, or one that the positions left
 * cannot bring up to it, cuts the branch. `truncated` when the node cap stopped the walk.
 */
function search(attack) {
  const state = attack.solverState;
  const counts = state.counts;
  const chars = Object.keys(counts).filter((char) => counts[char] > 0);
  const length = attack.answerLength;
  const cons = state.constraints;
  const left = { ...counts };
  const slots = new Array(length).fill(null);
  const hits = new Array(cons.length).fill(0);

  // A probe that hit nothing rules its symbol out at every position; the positions with the fewest symbols
  // left go first, so a dead branch dies young (a third of the layouts answer zero).
  const allowed = [];
  for (let i = 0; i < length; i++) {
    const list = [];
    for (const char of chars) {
      const ruledOut = cons.some((constraint) => constraint.hitCount === 0 && constraint.guessText[i] === char);
      if (!ruledOut) {
        list.push(char);
      }
    }
    allowed.push(list);
  }
  const order = [];
  for (let i = 0; i < length; i++) {
    order.push(i);
  }
  order.sort((first, second) => allowed[first].length - allowed[second].length);

  // Per probe, the open positions where its symbol is still allowed: what it can still hit.
  const okAt = [];
  for (const constraint of cons) {
    const row = [];
    for (let i = 0; i < allowed.length; i++) {
      row.push(allowed[i].includes(constraint.guessText[i]));
    }
    okAt.push(row);
  }
  const open = [];
  for (const row of okAt) {
    open.push(row.filter(Boolean).length);
  }

  const found = [];
  let nodes = 0;
  let truncated = false;

  function walk(depth) {
    if (found.length >= MAX_CANDIDATES) {
      return;
    }
    if (nodes > MAX_NODES) {
      truncated = true;
      return;
    }
    nodes += 1;
    if (depth === length) {
      for (let j = 0; j < cons.length; j++) {
        if (hits[j] !== cons[j].hitCount) {
          return;
        }
      }
      found.push(slots.join(""));
      return;
    }
    const index = order[depth];
    for (let j = 0; j < cons.length; j++) {
      if (okAt[j][index]) {
        open[j] -= 1;
      }
    }
    for (const char of allowed[index]) {
      if (left[char] <= 0) {
        continue;
      }
      let ok = true;
      for (let j = 0; j < cons.length; j++) {
        let hit = hits[j];
        if (cons[j].guessText[index] === char) {
          hit += 1;
        }
        if (hit > cons[j].hitCount || cons[j].hitCount - hit > open[j]) {
          ok = false;
          break;
        }
      }
      if (!ok) {
        continue;
      }
      for (let j = 0; j < cons.length; j++) {
        if (cons[j].guessText[index] === char) {
          hits[j] += 1;
        }
      }
      left[char] -= 1;
      slots[index] = char;
      walk(depth + 1);
      slots[index] = null;
      left[char] += 1;
      for (let j = 0; j < cons.length; j++) {
        if (cons[j].guessText[index] === char) {
          hits[j] -= 1;
        }
      }
    }
    for (let j = 0; j < cons.length; j++) {
      if (okAt[j][index]) {
        open[j] += 1;
      }
    }
  }

  walk(0);
  return { found, truncated };
}

/**
 * One attempt for one character on the first position that is still unknown.
 *
 * Once one character kind is left, it fills the rest with no attempt (which also covers a
 * password of one repeated character).
 */
function walkPositions(attack) {
  const slots = attack.solverState.slots;
  const left = attack.solverState.left;
  const chars = Object.keys(left).filter((char) => left[char] > 0);
  const position = slots.indexOf(null);
  if (position === -1) {
    attack.phase = "done";
    addGuess(attack, slots.join(""));
    return;
  }
  if (chars.length <= 1) {
    let fill = chars[0];
    if (!fill) {
      fill = FILLER;
    }
    for (let i = 0; i < slots.length; i++) {
      if (slots[i] === null) {
        slots[i] = fill;
      }
    }
    attack.phase = "done";
    addGuess(attack, slots.join(""));
    return;
  }
  for (const char of chars) {
    addGuess(attack, FILLER.repeat(position) + char + FILLER.repeat(attack.answerLength - position - 1));
  }
}

// Empty data is a missing answer, not zero. Read as zero, it drops a character that is in
// the password and the multiset stays wrong from then on.
function dataOf(answer) {
  if (answer.data === undefined || answer.data === null) {
    return "";
  }
  return String(answer.data);
}

HANDLERS[MODEL.SPICE] = exactCountAttack((answer) => {
  const data = dataOf(answer);
  if (!data) {
    return NaN;
  }
  const peppers = data.split("/")[0];
  if (peppers === "0") {
    return 0;
  }
  return peppers.split("\u{1F336}").length - 1;
}, null);

// "exact,misplaced" (authentication.ts MastermindHint); the sum is how many of a distinct-symbol guess's symbols
// the password holds.
HANDLERS[MODEL.MASTERMIND] = exactCountAttack(
  (answer) => {
    const data = dataOf(answer);
    if (!data) {
      return NaN;
    }
    return Number(data.split(",")[0]);
  },
  (answer) => {
    const data = dataOf(answer);
    if (!data.includes(",")) {
      return NaN;
    }
    const parts = data.split(",");
    return Number(parts[0]) + Number(parts[1]);
  },
);

export { HANDLERS };
