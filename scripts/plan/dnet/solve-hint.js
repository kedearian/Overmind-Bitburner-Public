// plan/dnet/solve-hint.js: the handlers whose hint gives the answer away (decoders and word lists), and the
// two binary searches (Roman numeral range, number guess). Owner: plan/dnet/solve.js, whose table merges
// HANDLERS from here. `addGuess` lives here because every handler family queues guesses with it.
// Pure, 0 GB: nothing here calls ns.

import { MODEL, WORDS, evaluateExpression, guessRange, largestPrimeFactor, parseBaseN, romanRange, romanToInt } from "/plan/dnet/solve-data.js";

/** Add a guess, unless it was tried already or is longer than the game accepts. */
function addGuess(attack, guess) {
  if (guess === null || guess === undefined) {
    return;
  }
  const text = String(guess);
  if (text.length > 100) {
    return;
  }
  if (attack.tried.has(text)) {
    return;
  }
  attack.tried.add(text);
  attack.queue.push(text);
}

/** The answer's data as a string, with a missing or empty value read as "". */
function answerData(answer) {
  let data = answer.data;
  if (!data) {
    data = "";
  }
  return String(data);
}

/** The last word of a hint. */
function lastWord(hint) {
  const words = hint.trim().split(/\s+/);
  return words[words.length - 1];
}

// ---------------------------------------------------------------------------
// One handler for each model
// ---------------------------------------------------------------------------

/**
 * A model whose hint holds the whole answer.
 *
 * `derive` returns candidates best first. Once they're spent the model is done: a wrong
 * derivation is a transcription bug, and retrying won't fix it.
 */
function direct(derive) {
  return {
    step(attack) {
      if (attack.phase === "start") {
        attack.phase = "sent";
        let candidates = [];
        try {
          candidates = derive(attack);
          if (!candidates) {
            candidates = [];
          }
        } catch (err) {
          let reason;
          if (err && err.message) {
            reason = err.message;
          } else {
            reason = String(err);
          }
          attack.failed = `could not read the hint: ${reason}`;
          return;
        }
        for (const candidate of candidates) {
          addGuess(attack, candidate);
        }
        return;
      }
      attack.failed = "the hint did not give the password";
    },
  };
}

/**
 * A word list. Every entry is one attempt, and a character clue reorders the list. The details give
 * the exact length and format, so only the words that fit are sent (`attack.words`).
 */
const dictionary = direct((attack) => {
  const words = attack.words;
  let clues = attack.solverState.chars;
  if (!clues) {
    clues = [];
  }
  const hints = clues.filter((entry) => entry && entry.firstChar);
  if (!hints.length) {
    return words.slice();
  }
  const wanted = new Set();
  for (const hint of hints) {
    wanted.add(hint.firstChar);
    wanted.add(hint.secondChar);
  }
  // Score each word by how many of the clue's characters it holds, best first.
  const scored = [];
  for (const word of words) {
    let score = 0;
    for (const char of wanted) {
      if (word.includes(char)) {
        score += 1;
      }
    }
    scored.push({ word, score });
  }
  scored.sort((first, second) => second.score - first.score);
  const ordered = [];
  for (const entry of scored) {
    ordered.push(entry.word);
  }
  return ordered;
});

const HANDLERS = {};

HANDLERS.unknown = direct((attack) => {
  // Unknown model: try what a hint usually is, the data field and the hint's last word.
  return [attack.data, lastWord(attack.hint), ""];
});

HANDLERS[MODEL.NO_PASSWORD] = direct(() => [""]);

HANDLERS[MODEL.ECHO] = direct((attack) => {
  return [lastWord(attack.hint)];
});

HANDLERS[MODEL.CAPTCHA] = direct((attack) => {
  // Filler is punctuation and box drawing; the digits left are the password, in order.
  return [attack.data.replace(/[^0-9]/g, "")];
});

HANDLERS[MODEL.BINARY] = direct((attack) => {
  const bytes = attack.data.trim().split(/\s+/).filter(Boolean);
  let text = "";
  for (const byte of bytes) {
    text += String.fromCharCode(parseInt(byte, 2));
  }
  return [text];
});

HANDLERS[MODEL.XOR_MASK] = direct((attack) => {
  // Data: masked password, ";", then one 8-bit mask per character.
  const [masked, maskText] = attack.data.split(";");
  let maskList = maskText;
  if (!maskList) {
    maskList = "";
  }
  const masks = String(maskList).trim().split(/\s+/).filter(Boolean);
  let maskedText = masked;
  if (!maskedText) {
    maskedText = "";
  }
  const text = String(maskedText);
  let password = "";
  for (let i = 0; i < text.length; i++) {
    // XOR each character code with its mask to undo the encryption.
    password += String.fromCharCode(text.charCodeAt(i) ^ parseInt(masks[i], 2));
  }
  return [password];
});

HANDLERS[MODEL.PRIME_FACTOR] = direct((attack) => {
  let target = Number(attack.data);
  if (!target) {
    const numberMatch = attack.hint.match(/(\d+)\s*$/);
    let numberText = undefined;
    if (numberMatch) {
      numberText = numberMatch[1];
    }
    target = Number(numberText);
  }
  return [String(largestPrimeFactor(target))];
});

HANDLERS[MODEL.BASE_N] = direct((attack) => {
  const commaAt = attack.data.indexOf(",");
  const base = Number(attack.data.slice(0, commaAt));
  const value = parseBaseN(attack.data.slice(commaAt + 1), base);
  return [String(Math.round(value)), String(value)];
});

HANDLERS[MODEL.EXPRESSION] = direct((attack) => {
  const value = evaluateExpression(attack.data);
  // The server accepts within 0.5%, so the exact float first, the rounded value second.
  return [String(value), String(Math.round(value))];
});

HANDLERS[MODEL.BUFFER_OVERFLOW] = direct((attack) => {
  // The check compares the attempt's first half with its second, so any password-length
  // string written twice gets in. Classic smash the stack; the password never matters.
  const length = attack.answerLength;
  if (length < 1) {
    return [""];
  }
  return ["0".repeat(length * 2), "a".repeat(length * 2)];
});

for (const model of Object.keys(WORDS)) {
  HANDLERS[model] = dictionary;
}

/**
 * The Roman numeral server.
 *
 * Under difficulty 8 the hint is the number itself. Above, it's a range and the answer says
 * only "too high" (ALTUS) or not, so binary search over the range the generator leaves (romanRange).
 */
HANDLERS[MODEL.ROMAN] = {
  step(attack) {
    if (attack.phase === "start") {
      if (!attack.data.includes(",")) {
        attack.phase = "sent";
        addGuess(attack, String(romanToInt(attack.data)));
        return;
      }
      const range = romanRange(attack.data, attack.difficulty);
      attack.solverState.low = range.low;
      attack.solverState.high = range.high;
      attack.phase = "search";
    }
    if (attack.phase === "search") {
      if (attack.solverState.low > attack.solverState.high) {
        attack.failed = "the range closed with no answer";
        return;
      }
      addGuess(attack, String(Math.floor((attack.solverState.low + attack.solverState.high) / 2)));
      return;
    }
    attack.failed = "the numeral did not decode to the password";
  },
  observe(attack, answer) {
    const guess = Number(answer.guess);
    if (answerData(answer).includes("ALTUS")) {
      attack.solverState.high = guess - 1;
    } else {
      attack.solverState.low = guess + 1;
    }
  },
};

/** The number guess. The answer says higher or lower, so the generator's range (guessRange) halves each attempt. */
HANDLERS[MODEL.GUESS_NUMBER] = {
  step(attack) {
    if (attack.phase === "start") {
      const range = guessRange(attack.hint, attack.answerLength, attack.difficulty);
      attack.solverState.low = range.low;
      attack.solverState.high = range.high;
      attack.phase = "search";
    }
    if (attack.phase === "search") {
      if (attack.solverState.low > attack.solverState.high) {
        attack.failed = "the range closed with no answer";
        return;
      }
      addGuess(attack, String(Math.floor((attack.solverState.low + attack.solverState.high) / 2)));
      return;
    }
    attack.failed = "no candidates left";
  },
  observe(attack, answer) {
    const guess = Number(answer.guess);
    if (answerData(answer) === "Lower") {
      attack.solverState.high = guess - 1;
    } else {
      attack.solverState.low = guess + 1;
    }
  },
};

export { HANDLERS, addGuess };
