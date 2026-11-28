// plan/dnet/solve-data.js: the names, word lists, primes and small maths the dark net solvers share.
// Owner: plan/dnet/solve.js (the dispatcher re-exports the public half). Pure, 0 GB: nothing here calls ns.

// ---------------------------------------------------------------------------
// Names the game uses. src/DarkNet/Enums.ts at v3.0.1.
// ---------------------------------------------------------------------------

/** Model ids, as ns.dnet.getServerDetails reports them. */
export const MODEL = {
  ECHO: "DeskMemo_3.1",
  SORTED_ECHO: "PHP 5.4",
  NO_PASSWORD: "ZeroLogon",
  CAPTCHA: "CloudBlare(tm)",
  DEFAULT_PASSWORD: "FreshInstall_1.0",
  BUFFER_OVERFLOW: "Pr0verFl0",
  MASTERMIND: "DeepGreen",
  TIMING: "2G_cellular",
  PRIME_FACTOR: "PrimeTime 2",
  ROMAN: "BellaCuore",
  DOG_NAME: "Laika4",
  GUESS_NUMBER: "AccountsManager_4.2",
  COMMON_PASSWORD: "TopPass",
  EU_COUNTRY: "EuroZone Free",
  YESNT: "NIL",
  BINARY: "110100100",
  SPICE: "RateMyPix.Auth",
  BASE_N: "OctantVoxel",
  EXPRESSION: "MathML",
  DIVISIBILITY: "Factori-Os",
  TRIPLE_MODULO: "BigMo%od",
  KING_OF_THE_HILL: "KingOfTheHill",
  PACKET_SNIFFER: "OpenWebAccessPoint",
  XOR_MASK: "OrdoXenos",
  LABYRINTH: "(The Labyrinth)",
};

/** DarknetResponseCode. A darknet call answers with one of these instead of throwing. */
export const RESPONSE_CODE = {
  SUCCESS: 200,
  DIRECT_CONNECTION_REQUIRED: 351,
  AUTH_FAILURE: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  REQUEST_TIMEOUT: 408,
  NOT_ENOUGH_CHARISMA: 451,
  STASIS_LINK_LIMIT_REACHED: 453,
  NO_BLOCKED_RAM: 454,
  PHISHING_FAILED: 455,
  SERVICE_UNAVAILABLE: 503,
};

const DIGITS = "0123456789";
const LOWER = "abcdefghijklmnopqrstuvwxyz";
const UPPER = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
const LETTERS = LOWER + UPPER;
const BASE_DIGITS = DIGITS + UPPER;

/**
 * A character no password can hold.
 *
 * Three solvers need a filler that never matches, so one character in one position answers
 * one question. Passwords come from digits, letters or the four word lists; none holds a
 * tilde. (The captcha hint uses tildes as filler, but never the password.)
 */
const FILLER = "~";

/**
 * The four word lists, from src/DarkNet/models/dictionaryData.ts at v3.0.1. Inline, not in
 * scripts/data/: a generated file is one more thing to keep in step for 128 short strings.
 */
export const DICTIONARY = {
  default: ["admin", "password", "0000", "12345"],
  dog: ["fido", "spot", "rover", "max"],
  euCountries: [
    "Austria", "Belgium", "Bulgaria", "Croatia", "Republic of Cyprus", "Czech Republic", "Denmark", "Estonia",
    "Finland", "France", "Germany", "Greece", "Hungary", "Ireland", "Italy", "Latvia", "Lithuania", "Luxembourg",
    "Malta", "Netherlands", "Poland", "Portugal", "Romania", "Slovakia", "Slovenia", "Spain", "Sweden",
  ],
  common: [
    "123456", "password", "12345678", "qwerty", "123456789", "12345", "1234", "111111", "1234567", "dragon",
    "123123", "baseball", "abc123", "football", "monkey", "letmein", "696969", "shadow", "master", "666666",
    "qwertyuiop", "123321", "mustang", "1234567890", "michael", "654321", "superman", "1qaz2wsx", "7777777", "121212",
    "0", "qazwsx", "123qwe", "trustno1", "jordan", "jennifer", "zxcvbnm", "asdfgh", "hunter", "buster",
    "soccer", "harley", "batman", "andrew", "tigger", "sunshine", "iloveyou", "2000", "charlie", "robert",
    "thomas", "hockey", "ranger", "daniel", "starwars", "112233", "george", "computer", "michelle", "jessica",
    "pepper", "1111", "zxcvbn", "555555", "11111111", "131313", "freedom", "777777", "pass", "maggie",
    "159753", "aaaaaa", "ginger", "princess", "joshua", "cheese", "amanda", "summer", "love", "ashley",
    "6969", "nicole", "chelsea", "biteme", "matthew", "access", "yankees", "987654321", "dallas", "austin",
    "thunder", "taylor", "matrix",
  ],
};

/** The word-list models and their lists (getDictionaryAttackConfig picks one entry at random). */
const WORDS = {
  [MODEL.DEFAULT_PASSWORD]: DICTIONARY.default,
  [MODEL.DOG_NAME]: DICTIONARY.dog,
  [MODEL.EU_COUNTRY]: DICTIONARY.euCountries,
  [MODEL.COMMON_PASSWORD]: DICTIONARY.common,
};

/** The primes the game multiplies into a divisibility password. */
const SMALL_PRIMES = [2, 3, 5, 7, 11, 13, 17, 19, 23, 29, 31, 37, 41, 43, 47, 53, 59, 61, 67, 71, 73, 79, 83, 89, 97];
const LARGE_PRIMES = [
  1069, 1409, 1471, 1567, 1597, 1601, 1697, 1747, 1801, 1889, 1979, 1999, 2063, 2207, 2371, 2503, 2539, 2693,
  2741, 2753, 2801, 2819, 2837, 2909, 2939, 3169, 3389, 3571, 3761, 3881, 4217, 4289, 4547, 4729, 4789, 4877,
  4943, 4951, 4957, 5393, 5417, 5419, 5441, 5519, 5527, 5647, 5779, 5881, 6007, 6089, 6133, 6389, 6451, 6469,
  6547, 6661, 6719, 6841, 7103, 7549, 7559, 7573, 7691, 7753, 7867, 8053, 8081, 8221, 8329, 8599, 8677, 8761,
  8839, 8963, 9103, 9199, 9343, 9467, 9551, 9601, 9739, 9749, 9859,
];

// ---------------------------------------------------------------------------
// Small maths the models need. Each one is a transcription, not a guess.
// ---------------------------------------------------------------------------

/** src/DarkNet/controllers/ServerGenerator.ts romanNumeralDecoder. */
export function romanToInt(input) {
  let text = "";
  if (input !== null && input !== undefined) {
    text = String(input);
  }
  if (text.toLowerCase() === "nulla") {
    return 0;
  }
  const value = { I: 1, V: 5, X: 10, L: 50, C: 100, D: 500, M: 1000 };
  let total = 0;
  let previous = 0;
  const upper = text.toUpperCase();
  for (let i = upper.length - 1; i >= 0; i--) {
    const current = value[upper[i]];
    if (current === undefined) {
      continue;
    }
    if (current < previous) {
      total -= current;
    } else {
      total += current;
    }
    previous = current;
  }
  return total;
}

/**
 * The largest prime factor of a number.
 *
 * The game builds the target from one prime >= 1069 and up to six primes under 100, so
 * dividing out everything under 100 leaves the answer. The square-root loop is a fallback
 * for a target that doesn't fit that shape.
 */
export function largestPrimeFactor(input) {
  let rest = Math.round(Number(input));
  if (!Number.isFinite(rest) || rest < 2) {
    return 0;
  }
  let largest = 1;
  for (const prime of SMALL_PRIMES) {
    while (rest % prime === 0) {
      largest = prime;
      rest /= prime;
    }
  }
  for (let divisor = 101; divisor * divisor <= rest; divisor += 2) {
    while (rest % divisor === 0) {
      largest = divisor;
      rest /= divisor;
    }
  }
  if (rest > 1) {
    return rest;
  }
  return largest;
}

/** src/DarkNet/controllers/ServerGenerator.ts parseBaseNNumberString. The base can be fractional. */
export function parseBaseN(numberString, base) {
  const text = String(numberString);
  let result = 0;
  let index = 0;
  let digit = text.split(".")[0].length - 1;
  while (index < text.length) {
    const current = text[index];
    if (current === ".") {
      index += 1;
      continue;
    }
    result += BASE_DIGITS.indexOf(current) * Number(base) ** digit;
    index += 1;
    digit -= 1;
  }
  return result;
}

/**
 * src/DarkNet/controllers/ServerGenerator.ts cleanArithmeticExpression.
 *
 * Harder servers append real code (`ns.exit()`) to punish a script that evals the
 * expression. We never eval, and strip the injection anyway, exactly as the game does
 * before computing the password.
 */
export function cleanExpression(expression) {
  let fixed = String(expression);
  fixed = fixed.replaceAll("ҳ", "*");
  fixed = fixed.replaceAll("÷", "/");
  fixed = fixed.replaceAll("➕", "+");
  fixed = fixed.replaceAll("➖", "-");
  fixed = fixed.replaceAll("ns.exit(),", "");
  return fixed.split(",")[0];
}

/** src/DarkNet/controllers/ServerGenerator.ts parseSimpleArithmeticExpression. */
export function evaluateExpression(expression) {
  const tokens = cleanExpression(expression).split("");
  let currentDepth = 0;
  const depth = tokens.map((token) => {
    if (token === "(") {
      currentDepth += 1;
    } else if (token === ")") {
      currentDepth -= 1;
      return currentDepth + 1;
    }
    return currentDepth;
  });
  const depth1Start = depth.indexOf(1);
  const firstZeroAfter = depth.indexOf(0, depth1Start);
  let depth1End;
  if (firstZeroAfter === -1) {
    depth1End = depth.length - 1;
  } else {
    depth1End = firstZeroAfter - 1;
  }
  if (depth1Start !== -1) {
    const sub = tokens.slice(depth1Start + 1, depth1End).join("");
    const result = evaluateExpression(sub);
    tokens.splice(depth1Start, depth1End - depth1Start + 1, result.toString());
    return evaluateExpression(tokens.join(""));
  }
  let remaining = tokens.join("");
  const mulDiv = /(-?\d*\.?\d+) *([*/]) *(-?\d*\.?\d+)/;
  let match = remaining.match(mulDiv);
  while (match) {
    const [, left, operator, right] = match;
    let result;
    if (operator === "*") {
      result = parseFloat(left) * parseFloat(right);
    } else {
      result = parseFloat(left) / parseFloat(right);
    }
    let text;
    if (Math.abs(result) < 0.000001) {
      text = result.toFixed(20);
    } else {
      text = result.toString();
    }
    remaining = remaining.replace(match[0], text);
    match = remaining.match(mulDiv);
  }
  const addSub = /(-?\d*\.?\d+) *([+-]) *(-?\d*\.?\d+)/;
  match = remaining.match(addSub);
  while (match) {
    const [, left, operator, right] = match;
    let result;
    if (operator === "+") {
      result = parseFloat(left) + parseFloat(right);
    } else {
      result = parseFloat(left) - parseFloat(right);
    }
    remaining = remaining.replace(match[0], result.toString());
    match = remaining.match(addSub);
  }
  const leftover = remaining.match(/(-?\d*\.?\d+)/);
  let leftoverText = "";
  if (leftover) {
    leftoverText = leftover[1];
  }
  return parseFloat(leftoverText);
}

/**
 * The number guess's range from its generator (getGuessNumberConfig): the password is
 * floor(random * 10 (difficulty + 3) / 3), printed without leading zeros, so it has `length` digits and
 * stops under 10 (d + 3) / 3. The hint's "between 0 and 10^length" is the loose version; this halves the
 * range or better, and every probe of a binary search pays a log read.
 */
export function guessRange(hint, length, difficulty) {
  let hintText = hint;
  if (!hintText) {
    hintText = "";
  }
  const statedMatch = String(hintText).match(/between 0 and (\d+)/);
  let statedText = undefined;
  if (statedMatch) {
    statedText = statedMatch[1];
  }
  const stated = Number(statedText);

  let digits = Number(length);
  if (!digits) {
    digits = 1;
  }
  digits = Math.max(1, digits);
  const difficultyNumber = Number(difficulty);

  // The hint's own top end, or 10^digits when the hint has none.
  let statedHigh;
  if (Number.isFinite(stated) && stated > 0) {
    statedHigh = stated;
  } else {
    statedHigh = 10 ** digits;
  }

  let high = statedHigh;
  high = Math.min(high, 10 ** digits - 1);
  if (Number.isFinite(difficultyNumber) && difficultyNumber >= 0) {
    high = Math.min(high, Math.ceil((10 * (difficultyNumber + 3)) / 3) - 1);
  }
  let low = 0;
  if (digits >= 2) {
    low = 10 ** (digits - 1);
  }
  if (low > high) {
    return { low: 0, high: statedHigh };
  }
  return { low, high };
}

/**
 * The Roman numeral's range from its generator (getRomanNumeralConfig, difficulty 8 up): the hint's low
 * end is 0 or floor(password * r) with r in [0.6, 0.8), its high end password + floor(random * (10 d + 10)).
 * So the password sits in (low / 0.8, (low + 1) / 0.6) when low > 0, and within 10 d + 9 under the high end.
 */
export function romanRange(data, difficulty) {
  let dataText = data;
  if (!dataText) {
    dataText = "";
  }
  const [minText, maxText] = String(dataText).split(",");
  const hintLow = romanToInt(minText);
  const hintHigh = romanToInt(maxText);
  const difficultyNumber = Number(difficulty);
  let low = hintLow;
  let high = hintHigh;
  if (hintLow > 0) {
    low = Math.max(low, Math.floor(hintLow / 0.8) + 1);
    high = Math.min(high, Math.ceil((hintLow + 1) / 0.6) - 1);
  }
  if (Number.isFinite(difficultyNumber) && difficultyNumber > 0) {
    low = Math.max(low, hintHigh - 10 * difficultyNumber - 9);
  }
  if (low > high) {
    return { low: hintLow, high: hintHigh };
  }
  return { low, high };
}

/**
 * The moduli a triple-modulo crack needs for a password of this many digits: pairwise coprime, all under
 * 32 (the server's second modulus), largest first, and only as many as make the product pass 10^length,
 * since the Chinese remainder then leaves one candidate. Five pin seven digits, and each probe
 * costs an attempt.
 */
export function moduliFor(length) {
  let digits = Number(length);
  if (!digits) {
    digits = 1;
  }
  const bound = 10 ** Math.max(1, digits);
  const moduli = [];
  let product = 1;
  for (const modulus of [32, 27, 25, 31, 29, 23, 19, 17, 13, 11, 7]) {
    if (product > bound) {
      break;
    }
    moduli.push(modulus);
    product *= modulus;
  }
  return moduli;
}

/** The alphabet with a clue's characters first ("The password for h contains a and b", parseClue). */
export function clueCharsFirst(alphabet, chars) {
  const first = [];
  let clues = [];
  if (Array.isArray(chars)) {
    clues = chars;
  }
  for (const clue of clues) {
    // A missing clue gives itself instead of its characters; the string check below drops it.
    let charA = clue;
    let charB = clue;
    if (clue) {
      charA = clue.firstChar;
      charB = clue.secondChar;
    }
    for (const char of [charA, charB]) {
      if (typeof char === "string" && alphabet.includes(char) && !first.includes(char)) {
        first.push(char);
      }
    }
  }
  const rest = alphabet.split("").filter((char) => !first.includes(char));
  return first.join("") + rest.join("");
}

/** Which characters a password of this format can hold. Empty when the format is not one we brute force. */
export function alphabetFor(format) {
  if (format === "numeric") {
    return DIGITS;
  }
  if (format === "alphabetic") {
    return LETTERS;
  }
  if (format === "alphanumeric") {
    return DIGITS + LETTERS;
  }
  return "";
}

// Shared with the solver families; solve.js re-exports only the public names.
export { DIGITS, LETTERS, FILLER, WORDS, SMALL_PRIMES, LARGE_PRIMES };
