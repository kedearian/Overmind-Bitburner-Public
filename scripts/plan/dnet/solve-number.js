// plan/dnet/solve-number.js: the handlers that read a number back (triple modulo, divisibility, packet
// sniffer) and the maths they need (Chinese remainder, common substrings). King of the hill, the fourth
// number reader, has its own file (solve-hill.js). Owner: plan/dnet/solve.js, whose table merges HANDLERS
// from here. Pure, 0 GB: nothing here calls ns.

import { FILLER, LARGE_PRIMES, MODEL, SMALL_PRIMES, moduliFor } from "/plan/dnet/solve-data.js";
import { fitLoosePasswords } from "/plan/dnet/solve-read.js";
import { addGuess } from "/plan/dnet/solve-hint.js";

const HANDLERS = {};

/** The value as text, or "" when the value is empty. */
function textOrEmptyIfFalsy(value) {
  if (value) {
    return String(value);
  }
  return "";
}

/**
 * The triple modulo server.
 *
 * The answer is password mod n, then mod (n - 1) wrapped into 1..32. Pick every n above
 * the largest possible password and the first mod is a no-op, leaving password mod any
 * m in 1..32. Coprime moduli whose product passes the length pin it by the Chinese remainder theorem.
 */
HANDLERS[MODEL.TRIPLE_MODULO] = {
  step(attack) {
    if (attack.phase === "start") {
      attack.solverState.moduli = moduliFor(attack.answerLength);
      attack.solverState.bound = 10 ** Math.max(1, attack.answerLength);
      attack.solverState.residues = {};
      attack.phase = "probe";
      for (const modulus of attack.solverState.moduli) {
        let guess = Math.ceil(attack.solverState.bound / 32) * 32 + modulus;
        if (guess <= attack.solverState.bound) {
          guess += 32;
        }
        addGuess(attack, String(guess));
      }
      return;
    }
    if (attack.phase === "probe") {
      const pairs = [];
      for (const modulus of attack.solverState.moduli) {
        const residue = attack.solverState.residues[modulus];
        if (Number.isFinite(residue)) {
          pairs.push({ pairModulus: modulus, pairResidue: residue });
        }
      }
      const solution = chineseRemainder(pairs);
      if (!solution) {
        attack.failed = "the residues did not combine";
        return;
      }
      attack.phase = "done";
      for (let value = solution.value; value < attack.solverState.bound; value += solution.modulus) {
        addGuess(attack, String(value));
        if (attack.queue.length > 24) {
          break;
        }
      }
      return;
    }
    attack.failed = "no candidates left";
  },
  observe(attack, answer) {
    if (attack.phase !== "probe") {
      return;
    }
    const sentNumber = Number(answer.guess);
    const value = Number(textOrEmptyIfFalsy(answer.data));
    if (Number.isFinite(sentNumber) && Number.isFinite(value)) {
      attack.solverState.residues[((sentNumber - 1) % 32) + 1] = value;
    }
  },
};

/**
 * The divisibility server.
 *
 * The password is a product of primes and the answer says whether a guess divides it
 * (getPasswordMadeUpOfPrimesProduct: factors under 100, then one large prime above difficulty
 * 12 and a second above 24). The details give its digit count, so it sits in
 * [10^(len-1), 10^len) and no probe that can't fit under that, beside the large primes still
 * to come, is sent:
 *   1. small  - each prime under 100.
 *   2. powers - p^2, p^3, ... of each that divides, while it fits beside the others found.
 *   3. large  - one large prime: the digit count leaves a few, sent as whole passwords. Two:
 *               probe each that fits beside the smallest; one found means it is squared.
 * BigInt throughout: above difficulty 24 the password can pass 2^53, where String(float)
 * prints the shortest round-trip digits (...930), not the integer the game compares (...928).
 */
HANDLERS[MODEL.DIVISIBILITY] = {
  step(attack) {
    const hi = 10n ** BigInt(Math.max(1, attack.answerLength));
    const lo = hi / 10n;
    // how many large primes the password holds
    let larges = 0;
    if (attack.difficulty > 24) {
      larges = 2;
    }
    else if (attack.difficulty > 12) {
      larges = 1;
    }
    const room = hi / BigInt(LARGE_PRIMES[0]) ** BigInt(larges); // what the small part may reach
    function divides(value) {
      return attack.solverState.divides[String(value)] === true;
    }
    if (attack.phase === "start") {
      attack.solverState.divides = {};
      attack.phase = "small";
      for (const prime of SMALL_PRIMES) {
        if (BigInt(prime) < room) {
          addGuess(attack, String(prime));
        }
      }
      return;
    }
    if (attack.phase === "small") {
      attack.phase = "powers";
      const found = SMALL_PRIMES.filter(divides).map(BigInt);
      let base = 1n;
      for (const prime of found) {
        base = base * prime;
      }
      for (const prime of found) {
        for (let power = prime * prime; (power * base) / prime < room; power *= prime) {
          addGuess(attack, String(power));
        }
      }
      if (attack.queue.length) {
        return;
      }
    }
    if (attack.phase === "powers") {
      let small = 1n;
      for (const prime of SMALL_PRIMES.map(BigInt)) {
        for (let power = prime; divides(power); power *= prime) {
          small *= prime;
        }
      }
      attack.solverState.small = small;
      if (larges === 2) {
        attack.phase = "large";
      }
      else {
        attack.phase = "done";
      }
      if (larges === 0) {
        addGuess(attack, String(small));
      }
      const smallestLarge = BigInt(LARGE_PRIMES[0]);
      const biggestLarge = BigInt(LARGE_PRIMES[LARGE_PRIMES.length - 1]);
      for (const large of LARGE_PRIMES.map(BigInt)) {
        const product = small * large;
        if (larges === 1 && product >= lo && product < hi) {
          addGuess(attack, String(product));
        }
        if (larges === 2 && product * smallestLarge < hi && product * biggestLarge >= lo) {
          addGuess(attack, String(large));
        }
      }
      if (attack.queue.length) {
        return;
      }
      attack.failed = "no product of the factors fits the password's length";
      return;
    }
    if (attack.phase === "large") {
      attack.phase = "done";
      const found = LARGE_PRIMES.filter(divides).map(BigInt);
      // one large prime found means it is squared
      let pair = found;
      if (found.length === 1) {
        pair = [found[0], found[0]];
      }
      let password = attack.solverState.small;
      for (const large of pair) {
        password = password * large;
      }
      addGuess(attack, String(password));
      return;
    }
    attack.failed = "the factorization did not give the password";
  },
  observe(attack, answer) {
    const yes = textOrEmptyIfFalsy(answer.data) === "true";
    attack.solverState.divides[String(answer.guess)] = yes;
    // Both large primes found: the probes left ask an answered question.
    if (attack.phase === "large" && yes) {
      let bigs = attack.solverState.bigGuessCount;
      if (!bigs) {
        bigs = 0;
      }
      attack.solverState.bigGuessCount = bigs + 1;
      if (attack.solverState.bigGuessCount >= 2) {
        attack.queue.length = 0;
      }
    }
  },
};

/**
 * The packet sniffer.
 *
 * The answer is a traffic capture hiding the password (capturePackets in packetSniffing.ts).
 * Under difficulty 17 it shows ` host:password `, so one capture does it: every such pair
 * whose password fits the length and format. Above, the password sits unmarked in 124+
 * random alphanumerics, so keep the strings in every capture: two leave a false match about
 * once in twelve at three characters, and a third capture comes only when nothing fits.
 */
HANDLERS[MODEL.PACKET_SNIFFER] = {
  step(attack) {
    if (attack.phase === "start") {
      attack.solverState.captures = [];
      attack.phase = "capture";
      let count = 1;
      if (attack.difficulty > 16) {
        count = 2;
      }
      for (let i = 0; i < count; i++) {
        addGuess(attack, FILLER.repeat(i + 1));
      }
      return;
    }
    if (attack.phase === "capture") {
      const captures = attack.solverState.captures;
      if (!captures.length) {
        attack.failed = "the server sent no capture";
        return;
      }
      const fit = { passwordLength: attack.answerLength, passwordFormat: attack.format };
      const pairs = [];
      for (const capture of captures) {
        for (const match of capture.matchAll(/\s\S+:(\S+)(?=\s)/g)) {
          pairs.push(match[1]);
        }
      }
      let found = fitLoosePasswords(pairs, fit);
      if (captures.length > 1) {
        found = found.concat(commonSubstrings(captures, attack.answerLength));
      }
      if (!found.length && captures.length < 6) {
        addGuess(attack, FILLER.repeat(captures.length + 1));
        return;
      }
      attack.phase = "done";
      for (const candidate of found) {
        addGuess(attack, candidate);
      }
      return;
    }
    attack.failed = "the capture did not hold the password";
  },
  observe(attack, answer) {
    if (attack.phase !== "capture") {
      return;
    }
    const capture = textOrEmptyIfFalsy(answer.data);
    if (capture) {
      attack.solverState.captures.push(capture);
    }
  },
};

/** Combine residues into one value and one modulus. Returns null when a pair disagrees. */
export function chineseRemainder(pairs) {
  let value = 0;
  let modulus = 1;
  for (const pair of pairs) {
    const mod = Math.round(Number(pair.pairModulus));
    if (!Number.isFinite(mod) || mod < 1) {
      continue;
    }
    const residue = ((Math.round(Number(pair.pairResidue)) % mod) + mod) % mod;
    let next = value;
    let steps = 0;
    while (next % mod !== residue) {
      next += modulus;
      steps += 1;
      if (steps > mod) {
        return null;
      }
    }
    value = next;
    modulus = (modulus * mod) / gcd(modulus, mod);
    if (!Number.isFinite(modulus) || modulus > Number.MAX_SAFE_INTEGER) {
      return null;
    }
  }
  return { value, modulus };
}

function gcd(left, right) {
  let first = Math.abs(left);
  let second = Math.abs(right);
  while (second) {
    const rest = first % second;
    first = second;
    second = rest;
  }
  if (first) {
    return first;
  }
  return 1;
}

/** Every string of the given length that appears in all of the captures. */
export function commonSubstrings(captures, length) {
  if (!captures.length || length < 1) {
    return [];
  }
  function piecesOf(text) {
    const pieces = new Set();
    for (let i = 0; i + length <= text.length; i++) {
      pieces.add(text.slice(i, i + length));
    }
    return pieces;
  }
  let common = piecesOf(captures[0]);
  for (let i = 1; i < captures.length; i++) {
    const next = piecesOf(captures[i]);
    common = new Set([...common].filter((piece) => next.has(piece)));
    if (!common.size) {
      return [];
    }
  }
  return [...common].slice(0, 24);
}

export { HANDLERS };
