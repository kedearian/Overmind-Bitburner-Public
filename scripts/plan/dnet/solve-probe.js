// plan/dnet/solve-probe.js: the handlers that probe one character at a time (timing, yes and yesn't). The exact
// count family (pepper, mastermind) is in solve-place.js. Owner: plan/dnet/solve.js, whose table merges HANDLERS
// from here. Pure, 0 GB: nothing here calls ns.

import { MODEL, clueCharsFirst } from "/plan/dnet/solve-data.js";
import { addGuess } from "/plan/dnet/solve-hint.js";

const HANDLERS = {};

/**
 * The timing attack.
 *
 * The failure names the first mismatched index, so the password grows from the front: every guess carries the
 * prefix found so far and one candidate for the next position, and the index says whether the candidate held.
 * A clue's two characters go first at every position: each is in the password, and a position costs half the
 * alphabet on average otherwise.
 *
 * The answer speaks of one position a probe, so a position costs about A / 2 attempts whatever the design; the
 * two levers are the span and the tail. A span of w candidates a read costs w / 2 wasted attempts past the
 * hit plus 1.5 (A / w) reads: w = sqrt(3 A) (5 of 10 digits, 14 of 62 symbols) beats sending the whole alphabet
 * (11.5 against 9.75 a digit position). The tail behind the candidate is not filler but the alphabet rotated
 * (guess j holds symbol j + q at position p + q), so the guess that hits at p reads on into the tail for free:
 * one more position in 1 / A of hits, two in 1 / A^2, and the mismatch index says how far it got.
 */
HANDLERS[MODEL.TIMING] = {
  step(attack) {
    const state = attack.solverState;
    if (attack.phase === "start") {
      state.prefix = "";
      state.order = clueCharsFirst(attack.alphabet, state.chars);
      state.cursor = 0;
      attack.phase = "walk";
    }
    if (attack.phase !== "walk") {
      attack.failed = "no candidates left";
      return;
    }
    const prefix = state.prefix;
    const size = state.order.length;
    if (prefix.length >= attack.answerLength) {
      addGuess(attack, prefix);
      attack.phase = "done";
      return;
    }
    if (state.cursor >= size) {
      attack.failed = `no character fits position ${prefix.length}`;
      return;
    }
    // `span`, never `window`: that bare name bills 25 GB (the RAM walk reads it as the DOM global).
    const span = Math.min(24, Math.max(5, Math.round(Math.sqrt(3 * size))));
    const tail = attack.answerLength - prefix.length - 1;
    const end = Math.min(state.cursor + span, size);
    for (let j = state.cursor; j < end; j++) {
      let guess = prefix + state.order[j];
      for (let shift = 1; shift <= tail; shift++) {
        guess += state.order[(j + shift) % size];
      }
      addGuess(attack, guess);
    }
    state.cursor += span;
  },
  observe(attack, answer) {
    if (attack.phase !== "walk") {
      return;
    }
    let message = answer.message;
    if (!message) {
      message = "";
    }
    const indexMatch = String(message).match(/\((-?\d+)\)/);
    let indexText = undefined;
    if (indexMatch) {
      indexText = indexMatch[1];
    }
    const mismatchAt = Number(indexText);
    let prefix = attack.solverState.prefix;
    if (!prefix) {
      prefix = "";
    }
    if (!Number.isFinite(mismatchAt)) {
      return;
    }
    // The mismatch sits past the character under test: everything before it is right, the tail included.
    if (mismatchAt > prefix.length) {
      attack.solverState.prefix = String(answer.guess).slice(0, mismatchAt);
      attack.solverState.cursor = 0;
      attack.queue.length = 0;
    }
  },
};

/**
 * The yes and yesn't server.
 *
 * The answer marks each position right or wrong, so one attempt of a repeated character finds every position
 * holding it. Cost is the alphabet size: a position's symbol is known only once it has been tried there, one
 * symbol a position a probe, so the last position settles after about A L / (L + 1) probes whatever the design.
 * Twelve a read: the last read's waste (w / 2) against the reads (1.5 A / w) balances at sqrt(3 A).
 */
HANDLERS[MODEL.YESNT] = {
  step(attack) {
    const state = attack.solverState;
    if (attack.phase === "start") {
      state.found = new Array(attack.answerLength).fill(null);
      state.pool = clueCharsFirst(attack.alphabet, state.chars).split("");
      attack.phase = "probe";
    }
    if (attack.phase === "probe") {
      const allFound = state.found.every((char) => char !== null);
      if (allFound) {
        attack.phase = "guess";
      } else if (state.pool.length) {
        const nextChars = state.pool.splice(0, 12);
        for (const char of nextChars) {
          addGuess(attack, char.repeat(attack.answerLength));
        }
        return;
      } else {
        attack.failed = "the alphabet did not cover every position";
        return;
      }
    }
    if (attack.phase === "guess") {
      addGuess(attack, state.found.join(""));
      attack.phase = "done";
      return;
    }
    attack.failed = "no candidates left";
  },
  observe(attack, answer) {
    if (attack.phase !== "probe") {
      return;
    }
    let data = answer.data;
    if (!data) {
      data = "";
    }
    const marks = String(data).split(",");
    const char = String(answer.guess)[0];
    for (let i = 0; i < marks.length && i < attack.solverState.found.length; i++) {
      if (marks[i] === "yes") {
        attack.solverState.found[i] = char;
      }
    }
  },
};

export { HANDLERS };
