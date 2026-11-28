// plan/dnet/solve-read.js: what the net says out loud (log lines, clue files, answers to a batch), and what
// a model costs before anything is known (attempts, time, the loose passwords that fit, held marks, threads).
// Owner: plan/dnet/solve.js (re-exported there). Pure, 0 GB: nothing here calls ns.

import { RESPONSE_CODE, LETTERS, MODEL, DIGITS, WORDS, alphabetFor, guessRange, moduliFor, romanRange } from "/plan/dnet/solve-data.js";

/** The value as a number, or `fallback` when that number is 0 or NaN. */
function nonZeroNumberOr(value, fallback) {
  const number = Number(value);
  if (!number) {
    return fallback;
  }
  return number;
}

/** The value as a string, with null and undefined read as "". */
function textOrEmptyIfMissing(value) {
  if (value === null || value === undefined) {
    return "";
  }
  return String(value);
}

/** Probes a binary search over [low, high] needs, plus the hit. */
function bisectCost(range) {
  const size = Math.max(2, range.high - range.low + 1);
  return Math.ceil(Math.log2(size)) + 1;
}

// ---------------------------------------------------------------------------
// Reading what the net says out loud
// ---------------------------------------------------------------------------

/**
 * Split the lines heartbleed returned into answers and free passwords.
 *
 * A line is either the JSON of one attempt or noise the server wrote itself. The noise is
 * the valuable half: getLogNoise in src/DarkNet/models/packetSniffing.ts prints passwords in
 * three shapes, so a server we own gives away its neighbors.
 *
 * `leaks` names the host. `loose` doesn't: that noise line prints the password of a random
 * server anywhere on the net. Still worth one attempt against each unopened server.
 *
 * `hosts` are the names we know. A hostname can hold ":" and "::" (connectors in
 * dictionaryData.ts) and an ASCII password can too, so neither the first nor the last colon is
 * safe: the longest known name that fits wins. An unknown name splits at the first colon, and
 * every later split goes to `loose`, so the password still reaches its server once we meet it.
 */
export function parseLogLines(lines, hosts = []) {
  const answers = [];
  const leaks = [];
  const loose = [];
  let hostList = [];
  if (Array.isArray(hosts)) {
    hostList = hosts;
  }
  const known = hostList.map(String).filter(Boolean);
  let lineList = [];
  if (Array.isArray(lines)) {
    lineList = lines;
  }
  for (const raw of lineList) {
    const text = textOrEmptyIfMissing(raw);
    if (!text) {
      continue;
    }
    if (text.startsWith("{")) {
      let parsed = null;
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = null;
      }
      if (parsed && typeof parsed === "object" && "passwordAttempted" in parsed) {
        let guess = "";
        if (parsed.passwordAttempted !== undefined) {
          guess = parsed.passwordAttempted;
        }
        let message = "";
        if (parsed.message !== undefined) {
          message = parsed.message;
        }
        let data = "";
        if (parsed.data !== undefined) {
          data = parsed.data;
        }
        answers.push({
          guess: String(guess),
          code: nonZeroNumberOr(parsed.code, 0),
          message: String(message),
          data: data,
        });
        continue;
      }
    }
    const connecting = text.match(/^Connecting to (.*:.*) \.\.\.$/);
    if (connecting) {
      const body = connecting[1];
      let host = "";
      for (const name of known) {
        if (name.length > host.length && body.startsWith(`${name}:`)) {
          host = name;
        }
      }
      if (!host) {
        host = body.slice(0, body.indexOf(":"));
        let colonAt = body.indexOf(":", host.length + 1);
        while (colonAt !== -1) {
          loose.push(body.slice(colonAt + 1));
          colonAt = body.indexOf(":", colonAt + 1);
        }
      }
      leaks.push({ host, password: body.slice(host.length + 1) });
      continue;
    }
    const passcode = text.match(/^Logging in with passcode: (.*) \.\.\.$/);
    if (passcode) {
      leaks.push({ host: "", password: passcode[1], self: true });
      continue;
    }
    const bare = text.match(/^--(.*)--$/);
    if (bare) {
      loose.push(bare[1]);
    }
  }
  return { answers, leaks, loose };
}

/**
 * Read a clue file left on a rooted server.
 *
 * addClue in src/DarkNet/effects/effects.ts writes four shapes. Two carry a whole password
 * (only one names its server). One gives two characters of a named server's password,
 * which reorders a word-list search. The fourth is lore.
 */
export function parseClue(text) {
  const result = { leaks: [], loose: [], chars: [] };
  const body = textOrEmptyIfMissing(text);
  if (!body) {
    return result;
  }
  const named = body.match(/Server: (\S+) Password: "(.*)"/);
  if (named) {
    result.leaks.push({ host: named[1], password: named[2] });
  }
  const remember = body.match(/Remember this password: (.*)$/m);
  if (remember) {
    result.loose.push(remember[1].trim());
  }
  const chars = body.match(/The password for (\S+) contains (.) and (.)/);
  if (chars) {
    result.chars.push({ host: chars[1], firstChar: chars[2], secondChar: chars[3] });
  }
  return result;
}

/**
 * Pair a batch of guesses with the answers the log gave back.
 *
 * Match by attempted password: the log is newest first with noise mixed in. No fallback to send
 * order: a whole-log read holds stale answers from other pids, and the one model that rewrites
 * the attempted password (buffer overflow) reads no answer at all.
 */
export function matchAnswers(batch, answers) {
  let pool = [];
  if (Array.isArray(answers)) {
    pool = answers.slice();
  }
  const matched = [];
  for (const guess of batch) {
    const index = pool.findIndex((answer) => answer.guess === guess);
    if (index === -1) {
      matched.push(null);
    } else {
      const answer = pool.splice(index, 1)[0];
      matched.push({ ...answer, guess });
    }
  }
  // An answer that never came back is marked `missing`, not invented. The log can lose one
  // when another script heartbleeds the same server (the read removes the lines). Taken as
  // real, a blank reads as "that character isn't in the password" and corrupts the
  // multiset. `feedBatch` skips marked entries.
  const result = [];
  for (let i = 0; i < matched.length; i++) {
    if (matched[i]) {
      result.push(matched[i]);
    } else {
      result.push({
        guess: batch[i],
        code: RESPONSE_CODE.AUTH_FAILURE,
        message: "",
        data: "",
        missing: true,
      });
    }
  }
  return result;
}

/**
 * What a model costs, in authentication attempts, before anything is known.
 *
 * Worst cases, not averages. The caller
 * skips a server it can't afford. The three the crack-time cap leans on hardest (divisibility, timing,
 * sniffer) are priced from the oracle table instead (tools/test-dnet-oracle.mjs --table): the measured
 * mean plus a margin, never under the mean.
 */
export function attackEstimate(details) {
  let modelId = details.modelId;
  if (!modelId) {
    modelId = "";
  }
  const model = String(modelId);
  const length = Math.max(0, nonZeroNumberOr(details.passwordLength, 0));
  let size = alphabetFor(details.passwordFormat).length;
  if (!size) {
    size = 10;
  }
  switch (model) {
    case MODEL.NO_PASSWORD:
    case MODEL.ECHO:
    case MODEL.CAPTCHA:
    case MODEL.BINARY:
    case MODEL.XOR_MASK:
    case MODEL.PRIME_FACTOR:
    case MODEL.BASE_N:
    case MODEL.EXPRESSION:
    case MODEL.BUFFER_OVERFLOW:
      return 2;
    case MODEL.ROMAN: {
      let data = details.data;
      if (!data) {
        data = "";
      }
      if (String(data).includes(",")) {
        return bisectCost(romanRange(details.data, details.difficulty));
      }
      return 1;
    }
    case MODEL.DEFAULT_PASSWORD:
    case MODEL.DOG_NAME:
    case MODEL.EU_COUNTRY:
    case MODEL.COMMON_PASSWORD:
      return Math.max(1, fitLoosePasswords(WORDS[model], details).length);
    case MODEL.PACKET_SNIFFER:
      // 2 to 3 attempts, 5 at most.
      return 6;
    case MODEL.GUESS_NUMBER:
      return bisectCost(guessRange(details.passwordHint, length, details.difficulty));
    case MODEL.TRIPLE_MODULO:
      return moduliFor(length).length + 1;
    case MODEL.SORTED_ECHO:
      if (length >= 5) {
        return length + 2;
      }
      return 26;
    case MODEL.YESNT:
      return size + 2;
    case MODEL.SPICE:
    case MODEL.MASTERMIND: {
      // The count round (every symbol; a mastermind over a large alphabet group-tests at about 5 L + 4), then
      // the layouts and the candidates they leave (solve-place.js). Not the walk that never fails: it ran on
      // none of 1,200 oracle servers, and priced here it would rank a 90-attempt pepper behind a 240-attempt
      // divisibility.
      let count = size;
      if (model === MODEL.MASTERMIND && size > 16) {
        count = Math.min(size, 5 * length + 4);
      }
      return count + 2 * length + 16;
    }
    case MODEL.TIMING:
      // The full walk is size x length. A server takes 0.53 to 0.62 of it by password shape (0.89 at most),
      // and the extra log reads lift the cost to 0.72 of the walk: 0.75 covers both.
      return Math.ceil(0.75 * size * length) + 2;
    case MODEL.KING_OF_THE_HILL:
      // Two far samples, the pair and its mirror, two hops, three seek rounds of four, six candidates
      // (solve-hill.js). The grid and second seek behind a lost first one, and the one-width sweep behind
      // those (90 samples a decade, none of 800 oracle servers), are not priced: they would rank every king of
      // the hill behind a mastermind that takes four times as long.
      if (length <= 1) {
        return 10;
      }
      return 24;
    case MODEL.DIVISIBILITY: {
      // The key gains one large prime past difficulty 12 and a second past 24 (getPasswordMadeUpOfPrimesProduct).
      // Mean attempts a tier: 30, 65, 104 (most 37, 119, 142). Priced at the mean plus about 30%.
      const difficulty = Number(details.difficulty);
      if (difficulty > 24) {
        return 135;
      }
      if (difficulty > 12) {
        return 90;
      }
      return 40;
    }
    default:
      return 4;
  }
}

/**
 * Milliseconds for one authentication attempt, from calculateAuthenticationTime in
 * src/DarkNet/effects/effects.ts.
 *
 * Left out: the backdoor slowdown and the factor core/formulas.js authTimeFactor gives (The
 * B00ts of Perseus and SF15.3 make the call shorter, intelligence makes it longer). Each scales
 * every server alike, so the ranking holds, and nothing here backdoors.
 */
export function authTimeMs(details, charisma, threads = 1) {
  const need = Math.max(0, nonZeroNumberOr(details.requiredCharismaSkill, 0));
  const difficulty = Math.max(0, nonZeroNumberOr(details.difficulty, 0));
  const depth = nonZeroNumberOr(details.depth, 0);
  const have = Math.max(0, nonZeroNumberOr(charisma, 0));
  const skill = (5 * need + 100 * (difficulty + 1)) / (have + 150);
  let under = 1;
  if (have <= need && depth > 1) {
    under = 1.5 + (need + 50) / (have + 50);
  }
  const split = 1 / (1 + 0.2 * (Math.max(1, nonZeroNumberOr(threads, 1)) - 1));
  return 850 * skill * under * split;
}

/**
 * The format name the game gives a password, from getPasswordType in
 * src/DarkNet/controllers/ServerGenerator.ts.
 */
export function passwordType(text) {
  const chars = String(text).split("");
  if (chars.every((char) => DIGITS.includes(char))) {
    return "numeric";
  }
  if (chars.every((char) => LETTERS.includes(char))) {
    return "alphabetic";
  }
  if (chars.every((char) => DIGITS.includes(char) || LETTERS.includes(char))) {
    return "alphanumeric";
  }
  if (chars.every((char) => char.charCodeAt(0) < 128)) {
    return "ASCII";
  }
  return "unicode";
}

/**
 * Keep only the loose passwords that can be this server's password.
 *
 * `getServerDetails` gives the exact length and format, so anything else is a wasted attempt.
 */
export function fitLoosePasswords(loose, details) {
  const length = Number(details.passwordLength);
  let formatText = details.passwordFormat;
  if (!formatText) {
    formatText = "";
  }
  const format = String(formatText);
  const fitting = [];
  let candidates = [];
  if (Array.isArray(loose)) {
    candidates = loose;
  }
  for (const candidate of candidates) {
    const text = String(candidate);
    if (Number.isFinite(length) && length >= 0 && text.length !== length) {
      continue;
    }
    if (format && passwordType(text) !== format) {
      continue;
    }
    if (!fitting.includes(text)) {
      fitting.push(text);
    }
  }
  return fitting;
}

/**
 * Whether a scout skips a server that the book marks as held.
 *
 * A mark means the server won't open for a reason that holds within one pass: the logs need
 * more charisma, the crack beats the time cap, or the solver failed. Skip until the retry
 * delay ends, or sooner: when our charisma reaches the mark's `cha`, or after the mark's own
 * shorter `retry` (for a refusal likely to pass).
 */
export function shouldSkipHeld(entry, charisma, now, retryMs) {
  if (!entry || typeof entry !== "object") {
    return false;
  }
  let wait = Math.max(0, nonZeroNumberOr(retryMs, 0));
  const own = nonZeroNumberOr(entry.retry, 0);
  if (own > 0) {
    wait = Math.min(wait, own);
  }
  if (now - nonZeroNumberOr(entry.at, 0) >= wait) {
    return false;
  }
  const need = nonZeroNumberOr(entry.charismaNeeded, 0);
  if (need > 0 && Number(charisma) >= need) {
    return false;
  }
  return true;
}

/**
 * How many threads one agent may take on a server of this size.
 *
 * `base` is the floor from os-config.txt, `top` the ceiling; between them, one thread per
 * `gbPer` of max RAM. Auth and heartbleed time divide by 1 + 0.2 per extra thread, so a big
 * server held to the small-server cap wastes its room.
 */
export function threadCap(maxRam, base, top, gbPer) {
  const floor = Math.max(1, Math.floor(nonZeroNumberOr(base, 1)));
  const ceiling = Math.max(floor, Math.floor(nonZeroNumberOr(top, floor)));
  const per = Math.max(1, nonZeroNumberOr(gbPer, 8));
  const byRam = Math.floor(nonZeroNumberOr(maxRam, 0) / per);
  return Math.min(ceiling, Math.max(floor, byRam));
}
