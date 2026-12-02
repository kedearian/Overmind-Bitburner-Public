// plan/infil/solve.js: the infiltration minigames solved on paper. Pure, 0 GB: no ns, no page.
// In: plain data the screen read (text lines, grid cells, a memo object the caller keeps per
// stage). Out: the keys to press, as KeyboardEventKey.ts names them. The models mutate synchronously, so a key burst lands whole.
// Gotchas: cheat code shows one arrow at a time and bribe one word, so both answer step by
// step; slash fires only on "Distracted!"; mines show only in the memory phase; a cut wire is
// a no-op. Names stay off ns leaves (solveBribe, never a bare `bribe`): the RAM walker bills them.

/** BribeModel.ts `positive`: the only words that pass. */
export const NICE_WORDS = new Set([
  "affectionate", "agreeable", "bright", "charming", "creative", "determined",
  "energetic", "friendly", "funny", "generous", "polite", "likable",
  "diplomatic", "helpful", "giving", "kind", "hardworking", "patient",
  "dynamic", "loyal", "straightforward",
]);
/** WireCuttingModel.ts colorNames, keyed by the hex colour and by the rgb() form the browser hands back. */
export const WIRE_COLORS = {
  "#d55e00": "RED",
  "rgb(213,94,0)": "RED",
  "#f0e442": "YELLOW",
  "rgb(240,228,66)": "YELLOW",
  "#0072b2": "BLUE",
  "rgb(0,114,178)": "BLUE",
  "#ffffff": "WHITE",
  "rgb(255,255,255)": "WHITE",
};
export const ARROW_KEY = {
  "↑": "ArrowUp",
  "↓": "ArrowDown",
  "←": "ArrowLeft",
  "→": "ArrowRight",
};
const CLOSER = {
  "(": ")",
  "[": "]",
  "{": "}",
  "<": ">",
};

// the text as a string with runs of white space made one space and the ends trimmed
function squash(text) {
  let value = text;
  if (value === undefined || value === null) {
    value = "";
  }
  return String(value).replace(/\s+/g, " ").trim();
}

/** A stage title as classifyStage compares it: lower case, trailing marks and dots gone. */
export function stageTitle(text) {
  let value = text;
  if (!value) {
    value = "";
  }
  return String(value).toLowerCase().replace(/[!.?…\s]+$/, "");
}

/** The minigame a title belongs to (Infiltration/ui/*.tsx h4s), or "unknown". */
export function classifyStage(title) {
  if (title.startsWith("infiltrating ")) {
    return "intro";
  }
  if (title === "get ready") {
    return "countdown";
  }
  if (title === "infiltration successful") {
    return "victory";
  }
  if (title === "type it" || title === "type it backward") {
    return "backward";
  }
  if (title === "close the brackets") {
    return "bracket";
  }
  if (title === "say something nice about the guard") {
    return "bribe";
  }
  if (title === "enter the code") {
    return "cheatcode";
  }
  if (title === "match the symbols") {
    return "cyberpunk";
  }
  if (title === "remember all the mines" || title === "mark all the mines") {
    return "minesweeper";
  }
  if (/^(guarding|distracted|alerted)/.test(title)) {
    return "slash";
  }
  if (title.startsWith("cut the wires")) {
    return "wirecutting";
  }
  return "unknown";
}

/** BackwardGame: the answer as drawn (mirrored by CSS only); onKey upper-cases each key. */
export function solveBackward(answer) {
  return [...squash(answer)];
}

/** BracketGame draws left+right as one string; the openers are `left`, close them in reverse. */
export function solveBracket(text) {
  const left = [...squash(text)].filter((mark) => CLOSER[mark]);
  return left.reverse().map((mark) => CLOSER[mark]);
}

/**
 * BribeGame shows one word. Nice: space. Otherwise one ArrowUp, then nothing until the word
 * on screen changes (a stale frame must never earn a second press past the nice word), or
 * `waitMs` passes. `memo` is the caller's per-stage memo; `now` its clock.
 */
export function solveBribe(word, memo, now, waitMs = 300) {
  const shownWord = squash(word).toLowerCase();
  if (!shownWord) {
    return [];
  }
  if (memo.pressedOn !== undefined) {
    if (shownWord === memo.pressedOn && now - memo.pressedAt < waitMs) {
      return [];
    }
    memo.pressedOn = undefined;
  }
  if (NICE_WORDS.has(shownWord)) {
    return [" "];
  }
  memo.pressedOn = shownWord;
  memo.pressedAt = now;
  return ["ArrowUp"];
}

/**
 * CheatCodeGame: arrows up to the current index, "?" after (all arrows with Trickery of
 * Hermes). `memo.sent` counts keys sent, never read back, so a stale frame resends nothing.
 */
export function solveCheatCode(symbols, memo) {
  if (memo.sent === undefined || memo.sent === null) {
    memo.sent = 0;
  }
  const keys = [];
  while (memo.sent < symbols.length) {
    const key = ARROW_KEY[squash(symbols[memo.sent])];
    if (!key) {
      break; // still "?"
    }
    keys.push(key);
    memo.sent += 1;
  }
  return keys;
}

/** Shortest moves on a wrapping axis from start to end (axisSize cells): [count, dir +1/-1]. */
function wrapMoves(start, end, axisSize) {
  const forward = (end - start + axisSize) % axisSize;
  if (forward <= axisSize - forward) {
    return [forward, 1];
  }
  return [axisSize - forward, -1];
}

function route(from, to, width, height) {
  const [stepsX, directionX] = wrapMoves(from.x, to.x, width);
  const [stepsY, directionY] = wrapMoves(from.y, to.y, height);
  let keyY = "ArrowUp";
  if (directionY > 0) {
    keyY = "ArrowDown";
  }
  let keyX = "ArrowLeft";
  if (directionX > 0) {
    keyX = "ArrowRight";
  }
  return [...Array(stepsY).fill(keyY), ...Array(stepsX).fill(keyX)];
}

// the side of a square grid holding this many cells (1 for an empty grid)
function gridSide(cellCount) {
  const side = Math.round(Math.sqrt(cellCount));
  if (!side) {
    return 1;
  }
  return side;
}

/**
 * Cyberpunk2077Game: a square grid of cells (row major) and the target list. Cursor starts at
 * (0,0); moves wrap; any cell with the right text counts, so take the nearest. One burst.
 */
export function solveCyberpunk(cells, targets) {
  const flat = cells.map(squash);
  const size = gridSide(flat.length);
  let at = { x: 0, y: 0 };
  const keys = [];
  for (const raw of targets) {
    const want = squash(raw);
    let best = null;
    flat.forEach((cellText, i) => {
      if (cellText !== want) {
        return;
      }
      const to = { x: i % size, y: Math.floor(i / size) };
      const path = route(
        at,
        to,
        size,
        size,
      );
      if (!best || path.length < best.path.length) {
        best = { to, path };
      }
    });
    if (!best) {
      return null; // a target not on the grid: send nothing rather than guess
    }
    keys.push(...best.path, " ");
    at = best.to;
  }
  return keys;
}

/**
 * MinesweeperGame: `flags` is one boolean per cell (an icon drawn), row major. In the memory
 * phase the icons are the mines: remember them. In the mark phase walk to each and press space.
 */
export function solveMinesweeper(phase, flags, memo) {
  const size = gridSide(flags.length);
  if (phase === "remember") {
    if (!memo.mines && flags.some(Boolean)) {
      const mines = [];
      flags.forEach((flag, i) => {
        if (flag) {
          mines.push({ x: i % size, y: Math.floor(i / size) });
        }
      });
      memo.mines = mines;
    }
    return [];
  }
  if (memo.done || !memo.mines) {
    return [];
  }
  memo.done = true;
  let at = { x: 0, y: 0 };
  const keys = [];
  for (const mine of memo.mines) {
    keys.push(...route(
      at,
      mine,
      size,
      size,
    ), " ");
    at = mine;
  }
  return keys;
}

/** SlashGame: space only while "Distracted!"; any other space fails the stage. */
export function solveSlash(title, memo) {
  if (memo.done || !/^distracted/.test(stageTitle(title))) {
    return [];
  }
  memo.done = true;
  return [" "];
}

/**
 * WireCuttingGame paragraphs in order: rule sentences, wire numbers 1..n, then rows of wire
 * segments (`color` is the element's style colour). Rows 0 and 1 cycle each wire's colours,
 * so they carry the full set. Returns the wire numbers to cut (repeats are harmless).
 */
export function solveWireCutting(lines) {
  const rule = /^cut (?:wire number (\d+)|all wires colored (\w+))\.$/i;
  let i = 0;
  const rules = [];
  while (i < lines.length) {
    const match = squash(lines[i].text).match(rule);
    if (!match) {
      break;
    }
    rules.push(match);
    i += 1;
  }
  let wires = 0;
  while (i < lines.length && squash(lines[i].text) === String(wires + 1)) {
    wires += 1;
    i += 1;
  }
  if (!rules.length || !wires) {
    return [];
  }
  const colors = Array.from({ length: wires }, () => new Set());
  for (let row = 0; row < 2; row += 1) {
    for (let wire = 0; wire < wires; wire += 1) {
      const cell = lines[i + row * wires + wire];
      let colorName = cell;
      if (cell) {
        let colorText = cell.color;
        if (!colorText) {
          colorText = "";
        }
        colorName = WIRE_COLORS[String(colorText).replace(/\s+/g, "").toLowerCase()];
      }
      if (colorName) {
        colors[wire].add(colorName);
      }
    }
  }
  const cut = new Set();
  for (const match of rules) {
    if (match[1]) {
      cut.add(Number(match[1]));
    } else {
      colors.forEach((wireColors, wire) => {
        if (wireColors.has(match[2].toUpperCase())) {
          cut.add(wire + 1);
        }
      });
    }
  }
  const inRange = [...cut].filter((number) => number >= 1 && number <= wires);
  return inRange.map(String);
}

/**
 * One tick of a stage: `readPage` is the plain data the screen drew for `kind` (see each solver),
 * `memo` the per-stage memo. Returns the keys to press now ([] = wait a tick).
 */
export function solveStage(kind, readPage, memo, now = 0) {
  switch (kind) {
    case "backward":
      return once(memo, () => solveBackward(readPage.text));
    case "bracket":
      return once(memo, () => solveBracket(readPage.text));
    case "bribe":
      return solveBribe(readPage.word, memo, now);
    case "cheatcode":
      return solveCheatCode(readPage.symbols, memo);
    case "cyberpunk":
      return once(memo, () => cyberpunkKeys(readPage));
    case "minesweeper": {
      let phase = "mark";
      if (/^remember/.test(readPage.title)) {
        phase = "remember";
      }
      return solveMinesweeper(phase, readPage.flags, memo);
    }
    case "slash":
      return solveSlash(readPage.title, memo);
    case "wirecutting":
      return solveWireCutting(readPage.lines);
    default:
      return []; // countdown, intro, an unknown title: never jam a wrong key
  }
}

// the cyberpunk keys, or none when a target is not on the grid
function cyberpunkKeys(readPage) {
  const keys = solveCyberpunk(readPage.cells, readPage.targets);
  if (!keys) {
    return [];
  }
  return keys;
}

function once(memo, makeKeys) {
  if (memo.done) {
    return [];
  }
  const keys = makeKeys();
  if (keys.length) {
    memo.done = true;
  }
  return keys;
}
