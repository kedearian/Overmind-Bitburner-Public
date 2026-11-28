// lobe/screen/infil.js: the `infiltrate` verb. One run for one brain request ({kind: rep|money, faction?}):
// pick the company and cap (plan/infil/targets.js, the backoff in ctx.keep.infil), fly there (a trade inside
// the order's budget, a sell on its own pay), the Hospital when HP is one failed game or less, City -> company
// -> Infiltrate, read the intro's difficulty, Start, play each minigame
// (plan/infil/solve.js) through pressKey, then read the Trade/Sell figure and cash it in. 0 GB: page via
// ctx.pageDocument, the player through ctx.player (the lobe's read), no ns here.
// getInfiltration (15 GB) is never called here. The brain prices the run; this file picks and plays it.
// Gotchas: the key hook goes in BEFORE the Infiltrate click (InfiltrationRoot listens on mount);
// startedAt is stamped at Start (the game prices the reward there); a hospital alert is a loss;
// abort is honoured before Start only, a started run plays out; the stop signal from ctx.sleep
// passes through untouched after the run is cancelled.

import {
  chooseFromSelect,
  click,
  dismissModal,
  findButton,
  findButtonStarting,
  findByText,
  flattenSpaces,
  goToTerminal,
  modalSaying,
  outsideOurWindows,
  parseAmount,
  waitUntil,
} from "/lobe/screen/dom-core.js";
import { CITIES, TRAVEL_PRICE } from "/core/names.js";
import { decisionLine } from "/core/log.js";
import { installTrustedKeydown, pressKey } from "/lobe/screen/dom-keys.js";
import { doTravel } from "/lobe/screen/player.js";
import { INFIL_DEFAULTS, playerFacts, keepForEpoch, nextHistory, pickTarget, statSum, overCap, MAX_DIFFICULTY } from "/plan/infil/targets.js";
import { classifyStage, solveSlash, solveStage, stageTitle } from "/plan/infil/solve.js";
import { errorText, valueOrIfMissing } from "/core/helpers.js";

const HOSPITAL = /hospitali[sz]ed/i;
const CANCEL_RUN = "Cancel Infiltration";
const STALL_MS = 250; // a poll gap longer than the Brutal slash window: a stall the run can die in
const STALLS_KEPT = 3; // the worst gaps a run keeps on its log row

/** Every element under `root` matching `selector` that is not ours. */
function findAll(root, selector) {
  return [...root.querySelectorAll(selector)].filter(outsideOurWindows);
}

/** The city the City page names (LocationCity's first Typography), or "". */
export function readCity(doc) {
  const texts = findAll(doc, ".MuiTypography-root").map((element) => flattenSpaces(element.textContent));
  const city = texts.find((text) => CITIES.includes(text));
  if (city) {
    return city;
  }
  return "";
}

/** The stage on screen: first h4 that is not the ✓/✗ progress row. Null when none. */
export function readStageInfo(doc) {
  const headings = findAll(doc, "h4").map((element) => ({ headingElement: element, text: flattenSpaces(element.textContent) }));
  const stageHeading = headings.find((heading) => {
    if (!heading.text) {
      return false;
    }
    return !/^[✓✗]+$/.test(heading.text);
  });
  if (!stageHeading) {
    return null;
  }
  const title = stageTitle(stageHeading.text);
  const levelTexts = findAll(doc, "h5").map((element) => element.textContent);
  let levelText = levelTexts.find((text) => /^Level \d+ \/ \d+$/.test(flattenSpaces(text)));
  if (!levelText) {
    levelText = "";
  }
  const level = flattenSpaces(levelText).match(/(\d+) \/ (\d+)/);
  const kind = classifyStage(title);
  let container = stageHeading.headingElement.closest(".MuiPaper-root");
  if (!container) {
    container = doc;
  }
  let levelNumber = 0;
  let maxLevel = 0;
  if (level) {
    levelNumber = Number(level[1]);
    maxLevel = Number(level[2]);
  }
  return {
    title,
    kind,
    container,
    level: levelNumber,
    maxLevel,
  };
}

/** The last game's mark in the ✓/✗ progress row, or "" (the row shows the last 15 only, so a run counts as it goes). */
function lastMark(doc) {
  const texts = findAll(doc, "h4").map((element) => flattenSpaces(element.textContent));
  let marks = texts.find((text) => /^[✓✗]+$/.test(text));
  if (!marks) {
    marks = "";
  }
  return marks.slice(-1);
}

/** A wire line's colour as the page styles it, or "". */
function lineColor(paragraph) {
  if (paragraph.style && paragraph.style.color) {
    return paragraph.style.color;
  }
  return "";
}

/** An element's textContent, or undefined when there is no element. */
function textOrUndefinedIfMissing(element) {
  if (element === null || element === undefined) {
    return undefined;
  }
  return element.textContent;
}

/** A difficulty with three decimals, or undefined when it was not read. */
function difficultyText(difficulty) {
  if (difficulty === null || difficulty === undefined) {
    return undefined;
  }
  return difficulty.toFixed(3);
}

/** The plain data solve.js wants for this stage, read off the container. */
export function readStage(info) {
  const container = info.container;
  function paragraphs() {
    return [...container.querySelectorAll("p")];
  }
  switch (info.kind) {
    case "backward":
    case "bracket":
      return { text: flattenSpaces(textOrUndefinedIfMissing(paragraphs()[0])) };
    case "bribe":
      return { word: flattenSpaces(textOrUndefinedIfMissing([...container.querySelectorAll("h5")][1])) };
    case "cheatcode": {
      const secondHeading = [...container.querySelectorAll("h4")][1];
      let spans = [];
      if (secondHeading) {
        spans = [...secondHeading.querySelectorAll("span")];
      }
      return { symbols: spans.map((span) => flattenSpaces(span.textContent)) };
    }
    case "cyberpunk": {
      const cells = paragraphs().map((paragraph) => flattenSpaces(paragraph.textContent));
      const targets = [...container.querySelectorAll("h5 span")].map((span) => flattenSpaces(span.textContent));
      return { cells, targets };
    }
    case "minesweeper":
      return { title: info.title, flags: paragraphs().map((paragraph) => Boolean(paragraph.querySelector("svg"))) };
    case "slash":
      return { title: info.title };
    case "wirecutting":
      return { lines: paragraphs().map((paragraph) => ({ text: flattenSpaces(paragraph.textContent), color: lineColor(paragraph) })) };
    default:
      return {};
  }
}

/** Intro screen: {difficulty, maxLevel, blocked}; difficulty null when not drawn. */
export function readIntro(info) {
  const text = flattenSpaces(info.container.textContent);
  const difficultyMatch = text.match(/Difficulty:\s*([\d.,]+)\s*\/\s*100/i);
  const levelMatch = text.match(/Maximum clearance level:\s*(\d+)/i);
  let difficulty = null;
  if (difficultyMatch) {
    difficulty = (Number(difficultyMatch[1].replace(/,/g, "")) * MAX_DIFFICULTY) / 100;
  }
  let maxLevel = 0;
  if (levelMatch) {
    maxLevel = Number(levelMatch[1]);
  }
  return {
    difficulty,
    maxLevel,
    blocked: /cannot infiltrate/i.test(text),
  };
}

/**
 * Presses Space from a MutationObserver on the run's container the moment this slash stage shows "Distracted!",
 * between polls. It shares the poll's mem, so the stage gets one press from whichever path sees it first.
 */
function watchSlash(doc, firstInfo, key, mem) {
  const container = firstInfo.container;
  let box;
  if (container.closest !== null && container.closest !== undefined) {
    box = container.closest(".MuiContainer-root");
  }
  if (!box) {
    box = doc.body;
  }
  const watch = new doc.defaultView.MutationObserver(() => {
    if (mem.done) {
      return;
    }
    const info = readStageInfo(box);
    if (info && `${info.level}:${info.kind}` === key) {
      for (const keyName of solveSlash(info.title, mem)) {
        pressKey(doc, keyName);
      }
    }
  });
  watch.observe(box, { childList: true, subtree: true, characterData: true });
  return watch;
}

/** The amount on a Trade/Sell button, with its words cut off; NaN when there is no button. */
function figure(button, head, tail) {
  if (!button) {
    return NaN;
  }
  return parseAmount(flattenSpaces(button.textContent).replace(head, "").replace(tail, ""));
}

/** Victory: read both figures FIRST, then pick the faction and trade, else sell. */
async function cashIn(ctx, doc, nap, data, tune) {
  const ready = await waitUntil(nap, () => findButtonStarting(doc, "Sell for"), tune.navTries);
  if (!ready) {
    return null;
  }
  const rep = figure(findButtonStarting(doc, "Trade for"), /^Trade for/i, /reputation$/i);
  const money = figure(findButtonStarting(doc, "Sell for"), /^Sell for/i, "");
  if (data.reward === "trade" && data.faction) {
    const combo = findAll(doc, '[role="combobox"]')[0];
    let picked = false;
    if (combo) {
      if (flattenSpaces(combo.textContent) === data.faction) {
        picked = true;
      } else {
        picked = await chooseFromSelect(
          nap,
          doc,
          combo,
          data.faction,
          tune.navTries
        );
      }
    }
    let trade = null;
    if (picked) {
      trade = await waitUntil(nap, () => {
        const tradeButton = findButtonStarting(doc, "Trade for");
        if (tradeButton && !tradeButton.disabled) {
          return tradeButton;
        }
        return null;
      }, tune.navTries);
    }
    if (trade) {
      click(trade);
      // the press: the brain adds it only onto an older read
      return {
        reward: "trade",
        rep,
        money: 0,
        sellMoney: money,
        paidAt: ctx.now(),
      };
    }
    ctx.decide("infil", "sell", `faction=${data.faction} picked=${Boolean(picked)} combo=${Boolean(combo)}`);
  }
  const sell = findButtonStarting(doc, "Sell for");
  if (!sell) {
    return null;
  }
  click(sell);
  // the trade figure: the brain prices a donation by it (jobs.js giftOf)
  return {
    reward: "sell",
    rep: 0,
    money,
    tradeRep: rep,
  };
}

/**
 * Full HP at the city's Hospital (HospitalLocation.tsx): its spot, the treatment button, then the bill's dialog. The bill is
 * (max - current) x $100k, at most 10% of cash. Returns the HP read again, or null when a step is missing.
 */
async function heal(ctx, doc, nap, tune) {
  const side = await waitUntil(nap, () => findByText(doc, "City"), tune.navTries);
  if (!side) {
    return null;
  }
  click(side);
  const spot = await waitUntil(nap, () => findAll(doc, '[aria-label="Hospital"]')[0], tune.navTries);
  if (!spot) {
    return null;
  }
  click(spot);
  const treat = await waitUntil(nap, () => findButtonStarting(doc, "Get treatment for wounds"), tune.navTries);
  if (!treat) {
    return null;
  }
  click(treat);
  await dismissModal(nap, doc);
  const me = ctx.player();
  if (me && me.hp) {
    return me.hp;
  }
  return null;
}

/** The first two stack lines under the message, joined, or "". */
function stackFrames(err) {
  let stack = "";
  if (err && err.stack) {
    stack = err.stack;
  }
  const lines = String(stack).split("\n").slice(1, 3);
  const trimmed = lines.map((line) => line.trim()).filter(Boolean);
  return trimmed.join(" | ");
}

/**
 * The verb. data = {request: {id, kind: "rep"|"money", faction?, hoursSaved}}. The target, cap and
 * trip are ours; the backoff lives in ctx.keep.infil and moves on win/loss/crash only (refused is no loss).
 */
export async function infiltrate(ctx, verbData) {
  const doc = ctx.pageDocument;
  // the pick's INFIL_DEFAULTS under the screen-cfg.js infil* keys (host.js mergeCfg)
  const tune = { ...INFIL_DEFAULTS, ...ctx.configuration.infil };
  const begunAt = ctx.now();
  let step = "start";
  let stopping;
  let running = false;
  function at(name) {
    step = name;
    ctx.step(name);
  }
  async function nap(ms) {
    try {
      await ctx.sleep(ms);
    } catch (err) {
      stopping = err;
      throw err;
    }
  }
  let req = {};
  if (verbData && verbData.request) {
    req = verbData.request;
  }
  let reward = "trade";
  if (req.kind === "money") {
    reward = "sell";
  }
  let wantedFaction = null;
  if (req.kind === "rep" && req.faction) {
    wantedFaction = req.faction;
  }
  const data = {
    company: null,
    city: null,
    reward,
    faction: wantedFaction,
    maxDifficulty: MAX_DIFFICULTY,
  };
  const keep = keepForEpoch(ctx.keep.infil, ctx.epoch()); // a backoff from before the install starts fresh
  ctx.keep.infil = keep;
  let requestId = null;
  if (req.id) {
    requestId = req.id;
  }
  const res = {
    class: "refused",
    reward: null,
    rep: 0,
    money: 0,
    faction: wantedFaction,
    difficulty: null,
    startedAt: null,
    levels: 0,
    request: requestId,
  };
  // at the run's start: a loss is read against the HP and defense it began with
  let me = ctx.player();
  if (!me) {
    me = {};
  }
  // read again after a hospital visit
  let hp = me.hp;
  if (!hp) {
    hp = {};
  }
  let fails = 0; // games failed this run
  let game = null; // the last game on screen
  const failKinds = []; // the kind of each failed game
  let gapMs = 0; // the longest wait between two polls inside one game, and the game it came in
  let gapGame = null;
  // the run's stalls: every poll gap over STALL_MS across stage changes, slash stages left out; the worst few with the stage they fell in and
  // when (ISO, to line up with the autosave, the brain pass and deploys), and the count and total of all of them
  const stalls = [];
  let stallN = 0;
  let stallMs = 0;
  let watch = null; // the slash stage's observer while one is on screen

  function end(ok, why, cls) {
    res.class = cls;
    const endAt = valueOrIfMissing(res.startedAt, begunAt);
    keep.hist = nextHistory(
      keep.hist,
      cls,
      endAt,
      tune
    );
    keep.value = { rep: keep.value.rep + res.rep, money: keep.value.money + res.money };
    let skills = me.skills;
    if (!skills) {
      skills = {};
    }
    ctx.log({
      box: "infil",
      at: endAt,
      company: data.company,
      class: cls,
      reward: res.reward,
      faction: res.faction,
      rep: res.rep,
      money: res.money,
      difficulty: res.difficulty,
      cap: tune.cap,
      fails,
      failKinds,
      gapMs,
      gapGame,
      hpStart: hp.current,
      hpMax: hp.max,
      def: skills.defense,
      stalls,
      stallCount: stallN,
      stallMs,
      ms: ctx.now() - endAt,
    });
    // the haul in the node log, one line a win: its size and what set it
    if (cls === "win") {
      const facts = playerFacts(ctx.player());
      let stats = null;
      if (facts) {
        stats = statSum(facts.skills);
      }
      const haul = {
        company: data.company,
        securityRating: data.security,
        clearance: res.levels,
        stats,
        difficulty: res.difficulty,
        rep: Math.round(res.rep),
        money: Math.round(res.money),
        faction: res.faction,
      };
      ctx.log({ box: "decisions", line: decisionLine("infiltrator", res.reward, haul) });
    }
    goToTerminal(doc);
    return { ok, why, result: { ...res } };
  }

  function cancelRun() {
    let cancelButton = findButton(doc, CANCEL_RUN);
    if (!cancelButton) {
      cancelButton = findButton(doc, "Cancel");
    }
    if (cancelButton) {
      click(cancelButton);
    }
  }

  try {
    // ---- the pick: the best target for the request under the cap, a trip when it pays
    at("pick");
    const pick = pickTarget(
      req,
      playerFacts(ctx.player()),
      ctx.want,
      keep.hist,
      ctx.now(),
      ctx.left(),
      tune
    );
    const target = pick.target;
    if (!target) {
      return end(false, pick.why, "refused");
    }
    Object.assign(data, {
      company: target.name,
      city: target.city,
      security: target.security,
      maxDifficulty: tune.cap,
    });
    ctx.doing({
      company: target.name,
      city: target.city,
      difficulty: Math.round(target.difficulty * 1000) / 1000,
      minigame: null,
    });
    if (target.away) {
      at("travel");
      const trip = await doTravel(ctx, { city: target.city });
      if (!trip.ok) {
        return end(false, `travel ${trip.why}`, "refused");
      }
      if (trip.why !== "here") {
        ctx.spend(TRAVEL_PRICE);
      }
    }
    // HP one failed game takes (Infiltration.ts onFailure: security x3, x0.5 with WKS). HP refills only at the hospital, on
    // death or at an install, so a run that starts this low goes to the Hospital first
    let wksFactor = 1;
    if (ctx.want && ctx.want.hasWksHarmonizer) {
      wksFactor = 0.5;
    }
    const hit = Number(target.security) * 3 * wksFactor;
    if (hp.current <= hit && hp.current < hp.max && hp.max > hit) {
      at("hospital");
      const healed = await heal(
        ctx,
        doc,
        nap,
        tune
      );
      ctx.decide("infil", "heal", `hp=${hp.current}/${hp.max} hit=${hit.toFixed(2)} ok=${Boolean(healed)}`);
      if (healed) {
        hp = healed;
      }
    }
    // ---- the walk in: City page, the company's spot, its Infiltrate button
    at("city");
    const side = await waitUntil(nap, () => findByText(doc, "City"), tune.navTries);
    if (!side) {
      return end(false, "noCityLink", "refused");
    }
    click(side);
    const city = await waitUntil(nap, () => readCity(doc), tune.navTries);
    if (city) {
      ctx.readings.city = city;
    }
    if (data.city && city && city !== data.city) {
      return end(false, `wrongCity city=${city} want=${data.city}`, "refused");
    }
    if (ctx.aborted()) {
      return end(false, "aborted step=city", "interrupted");
    }

    at("company");
    const spot = await waitUntil(nap, () => {
      const mapSpot = findAll(doc, `[aria-label="${data.company}"]`)[0];
      if (mapSpot) {
        return mapSpot;
      }
      return findButton(doc, data.company);
    }, tune.navTries);
    if (!spot) {
      return end(false, `noLocation company=${data.company}`, "refused");
    }
    click(spot);
    const door = await waitUntil(nap, () => findButton(doc, "Infiltrate Company"), tune.navTries);
    if (!door) {
      return end(false, `noInfiltrateButton company=${data.company}`, "refused");
    }
    // The hook must wrap InfiltrationRoot's listener, which it adds on mount: in before the click.
    if (installTrustedKeydown(doc)) {
      ctx.decide("infil", "keyHook", "first=true");
    }
    click(door);

    // ---- the intro: difficulty check, then Start
    at("intro");
    const intro = await waitUntil(nap, () => {
      const info = readStageInfo(doc);
      if (info && info.kind === "intro") {
        return info;
      }
      return null;
    }, tune.introTries);
    if (!intro) {
      return end(false, "noIntro", "refused");
    }
    const seen = readIntro(intro);
    res.difficulty = seen.difficulty;
    res.levels = seen.maxLevel;
    const cap = Number(valueOrIfMissing(data.maxDifficulty, MAX_DIFFICULTY));
    if (seen.blocked || (seen.difficulty !== null && overCap(seen.difficulty, cap))) {
      ctx.decide("infil", "refuse", `difficulty=${difficultyText(seen.difficulty)} max=${cap}`);
      // the model read it under the cap and the game over it: off the pick until our stats pass this sum
      const facts = playerFacts(ctx.player());
      if (facts) {
        let tooHardBefore = keep.hist.tooHard;
        if (!tooHardBefore) {
          tooHardBefore = {};
        }
        keep.hist = { ...keep.hist, tooHard: { ...tooHardBefore, [data.company]: statSum(facts.skills) } };
      }
      cancelRun();
      return end(false, `tooHard difficulty=${difficultyText(seen.difficulty)} max=${cap}`, "refused");
    }
    if (seen.difficulty === null) {
      ctx.decide("infil", "start", "difficulty=unread");
    }
    if (ctx.aborted()) {
      cancelRun();
      return end(false, "aborted step=intro", "interrupted");
    }
    const start = findButton(doc, "Start");
    if (!start) {
      return end(false, "noStart", "refused");
    }
    res.startedAt = ctx.now();
    click(start);
    running = true;

    // ---- the run: read, solve, press, until victory or the page goes
    at("run");
    let memKey = "";
    let mem = {};
    let lastPoll = 0;
    for (;;) {
      const polledAt = ctx.now();
      // none while the slash observer is on
      if (lastPoll && polledAt - lastPoll > STALL_MS && !watch) {
        stallN += 1;
        stallMs += polledAt - lastPoll;
        stalls.push({ ms: polledAt - lastPoll, in: memKey, at: new Date(lastPoll).toISOString() });
        stalls.sort((first, second) => second.ms - first.ms);
        stalls.length = Math.min(stalls.length, STALLS_KEPT);
      }
      const info = readStageInfo(doc);
      let onRun = false;
      if (info) {
        if (info.kind !== "unknown") {
          onRun = true;
        } else if (findButton(doc, CANCEL_RUN)) {
          onRun = true;
        }
      }
      if (!onRun) {
        running = false;
        const hurt = await waitUntil(nap, () => modalSaying(doc, HOSPITAL), tune.hospitalTries);
        if (hurt) {
          await dismissModal(nap, doc);
          // ours when the run's own damage explains it: a game on screen, or HP left that one failed game takes (a stall can
          // hide a whole game behind the countdown). Else the damage came from outside the run (a failed Bladeburner action,
          // say), no loss of ours
          let onGame = false;
          if (memKey && !memKey.endsWith(":countdown")) {
            onGame = true;
          }
          if (!onGame && !(memKey && hp.current - fails * hit <= hit)) {
            return end(false, "hospitalized", "interrupted");
          }
          fails += 1; // the fatal game has no countdown after it
          if (onGame) {
            failKinds.push(game);
          } else {
            failKinds.push("unseen");
          }
          return end(false, "hospitalized", "loss");
        }
        return end(false, "leftPage", "interrupted");
      }
      if (info.maxLevel) {
        res.levels = info.maxLevel;
      }
      if (info.kind === "victory") {
        break;
      }
      const key = `${info.level}:${info.kind}`;
      if (key === memKey && polledAt - lastPoll > gapMs) {
        gapMs = polledAt - lastPoll;
        gapGame = info.kind;
      }
      lastPoll = polledAt;
      if (key !== memKey) {
        memKey = key;
        mem = {};
        ctx.doing({ minigame: info.kind });
        if (watch) {
          watch.disconnect();
        }
        if (info.kind === "slash") {
          watch = watchSlash(
            doc,
            info,
            key,
            mem
          );
        } else {
          watch = null;
        }
        // each countdown follows one game's result
        if (info.kind === "countdown" && lastMark(doc) === "✗") {
          fails += 1;
          failKinds.push(game);
        }
        if (info.kind !== "countdown") {
          game = info.kind;
        }
      }
      for (const keyName of solveStage(
        info.kind,
        readStage(info),
        mem,
        ctx.now()
      )) {
        pressKey(doc, keyName);
      }
      if (ctx.now() - res.startedAt > tune.runMaxMs) {
        cancelRun();
        running = false;
        return end(false, `stuck stage=${info.kind}`, "interrupted");
      }
      await nap(tune.pollMs);
    }

    // ---- victory: figures first, then the faction, then the press
    at("victory");
    running = false;
    const paid = await cashIn(
      ctx,
      doc,
      nap,
      data,
      tune
    );
    if (!paid) {
      return end(false, "victoryGone", "interrupted");
    }
    let paidFaction = null;
    if (paid.reward === "trade") {
      paidFaction = data.faction;
    }
    Object.assign(res, paid, { faction: paidFaction });
    let why;
    if (paid.reward === "trade") {
      why = `trade rep=${Math.round(paid.rep)} faction=${data.faction}`;
    } else {
      why = `sell money=${Math.round(paid.money)}`;
    }
    return end(true, why, "win");
  } catch (err) {
    if (running) {
      try {
        cancelRun();
      } catch {
        // the page is gone already
      }
    }
    if (stopping !== undefined && err === stopping) {
      throw err;
    }
    const frames = stackFrames(err);
    const message = errorText(err);
    let where = "";
    if (frames) {
      where = ` at=${frames}`;
    }
    return end(false, `crash step=${step} err=${message}${where}`, "crash");
  } finally {
    if (watch) {
      watch.disconnect();
    }
  }
}
