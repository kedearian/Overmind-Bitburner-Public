// lobe/screen/casino.js: the `doCasino` verb. Walk into Iker Molina, coin flip to a roulette
// bankroll, learn the wheel's seed, bet the predicted pocket until the counter clears the cap.
// Gotchas: every casino control checks isTrusted (dom-core click passes it). The counter is
// ctx.casinoWon() (screen.js owns the 1 GB read); this file names no ns function. Strict `>`
// cap, checked before a spin, so the crossing spin pays: park a dollar short, then one max
// bet lands near $10.36b. Read the pocket from the table's own h4, never a page-wide h4.
// A stop signal (err.stop) from ctx.sleep is logged and passed up; abort waits for the spin.

import {
  click,
  findButton,
  setInput,
  waitUntil,
  openPage,
  modalSaying,
  dismissModal,
  goToTerminal,
  leaveFocusedWork,
  flattenSpaces,
  outsideOurWindows,
} from "/lobe/screen/dom-core.js";
import {
  ROULETTE_MAX_BET, ROULETTE_MIN_BET, COIN_MAX_BET, SINGLE_PAYOUT, LEARN_NUMBER, LEARN_SPINS,
  wheelVerdict, predictAndAdvance, resyncAfterMiss, solveCoinState, nextCoinIsHeads, coinStep,
  casinoCapReached, rouletteWager,
} from "/plan/casino/rng.js";
import { formatNumber } from "/core/fmt.js";
import { errorText, valueOrIfMissing } from "/core/helpers.js";

const CASINO = "Iker Molina Casino"; // LocationName.AevumCasino
const BAN = /alright cheater|not allowed here anymore/i; // Game.ts reachedLimit
const BROKE = /do not have enough money/i; // Game.ts hasEnoughMoney
const POCKET = /^(0|[1-9]|[12]\d|3[0-6])(R|B)?$/; // Roulette.tsx currentNumber
const SPIN_MS = 1600; // Roulette.tsx setTimeout
const COIN_LOCK_MS = 250; // CoinFlip.tsx playLock

// ---- page reading: every look re-queries, nothing is held across a click
function theirs(element) {
  if (outsideOurWindows(element)) {
    return element;
  }
  return null;
}

function casinoLink(doc) {
  const mapLink = theirs(doc.querySelector(`[aria-label="${CASINO}"]`));
  if (mapLink) {
    return mapLink;
  }
  return findButton(doc, CASINO);
}

/** The City page is up: the casino or a Travel Agency (every city has one), map or list. */
function cityDrawn(doc) {
  const link = casinoLink(doc);
  if (link) {
    return link;
  }
  const agency = theirs(doc.querySelector('[aria-label="Travel Agency"]'));
  if (agency) {
    return agency;
  }
  return findButton(doc, "Travel Agency");
}

function inLobby(doc) {
  const play = findButton(doc, "Play roulette");
  if (play) {
    return play;
  }
  return findButton(doc, "Stop playing");
}

/** The roulette table, its holder (number h4, wager, status h4, table) and its parts. */
function rouletteHolder(doc) {
  const red = findButton(doc, "Red");
  if (!red) {
    return null;
  }
  const table = red.closest("table");
  if (!table) {
    return null;
  }
  return table.parentElement;
}

function wagerIn(holder) {
  if (!holder) {
    return null;
  }
  return holder.querySelector('input[type="number"]');
}

function betButton(doc, pocket) {
  const holder = rouletteHolder(doc);
  if (!holder) {
    return null;
  }
  const table = holder.querySelector("table");
  if (!table) {
    return null;
  }
  return findButton(table, String(pocket));
}

/** The table's h4 lines in order: [number, status]. Never a page-wide h4. */
function tableLines(holder) {
  if (!holder) {
    return [];
  }
  const headings = [...holder.children].filter((child) => child.tagName === "H4");
  return headings.map((heading) => flattenSpaces(heading.textContent));
}

function readPocket(doc) {
  for (const line of tableLines(rouletteHolder(doc))) {
    const match = line.match(POCKET);
    if (match) {
      return Number(match[1]);
    }
  }
  return null;
}

function spinning(doc) {
  return tableLines(rouletteHolder(doc)).some((line) => line === "playing");
}

/** The coin flip page: walk up from Head! to the block that holds "Stop playing". */
function coinHolder(doc) {
  let element = findButton(doc, "Head!");
  while (element && !findButton(element, "Stop playing")) {
    element = element.parentElement;
  }
  return element;
}

function readCoin(doc) {
  const holder = coinHolder(doc);
  if (!holder) {
    return null;
  }
  const match = flattenSpaces(holder.textContent).match(/Result:\s*(Head|Tail)\b/);
  if (!match) {
    return null;
  }
  return match[1] === "Head";
}

// ---- moving about
/** From anywhere to a game of the lobby: City page, casino link, leave a stale game, pick. */
async function openGame(ctx, doc, label, ready) {
  if (ready()) {
    return true;
  }
  if (!inLobby(doc)) {
    if (!casinoLink(doc)) {
      const cityShown = await openPage(
        ctx.sleep,
        doc,
        "City",
        () => cityDrawn(doc)
      );
      if (!cityShown) {
        return false;
      }
    }
    const link = casinoLink(doc);
    if (!link) {
      return false;
    }
    click(link);
    if (!(await waitUntil(ctx.sleep, () => inLobby(doc)))) {
      return false;
    }
  }
  if (!findButton(doc, label)) {
    const stop = findButton(doc, "Stop playing");
    if (stop) {
      click(stop);
    }
    if (!(await waitUntil(ctx.sleep, () => findButton(doc, label)))) {
      return false;
    }
  }
  click(findButton(doc, label));
  const opened = await waitUntil(ctx.sleep, ready);
  return Boolean(opened);
}

// ---- the verb
export async function doCasino(ctx, data = {}) {
  const doc = ctx.pageDocument;
  let cfg = {};
  if (ctx.configuration && ctx.configuration.casino) {
    cfg = ctx.configuration.casino;
  }
  const stopAt = Number(valueOrIfMissing(data.stopAtWon, valueOrIfMissing(cfg.stopAtWon, 1e10)));
  const settings = {
    stopAt,
    betFraction: Number(valueOrIfMissing(data.betFraction, valueOrIfMissing(cfg.betFraction, 0.25))),
    rouletteMin: Number(valueOrIfMissing(cfg.rouletteMin, 25e3)),
    maxBet: Math.min(ROULETTE_MAX_BET, Number(valueOrIfMissing(cfg.maxBet, ROULETTE_MAX_BET))),
    relearnMax: Number(valueOrIfMissing(cfg.relearnMax, 3)),
    reseatMax: Number(valueOrIfMissing(cfg.reseatMax, 2)),
    endAt: ctx.now() + 1000 * Number(valueOrIfMissing(data.maxS, valueOrIfMissing(cfg.maxS, 900))),
  };
  const startedAt = ctx.now();
  function counter() {
    const value = ctx.casinoWon();
    if (value === null || value === undefined || !Number.isFinite(Number(value))) {
      return null;
    }
    return Number(value);
  }
  const tally = {
    wonStart: counter(),
    won: null,
    spins: 0,
    learnSpins: 0,
    relearns: 0,
    coinFlips: 0,
    result: "fault",
  };
  tally.won = tally.wonStart;

  function box(result) {
    tally.result = result;
    const wonNow = counter();
    if (wonNow !== null && wonNow !== undefined) {
      tally.won = wonNow;
    }
    ctx.log({
      box: "casino",
      at: startedAt,
      wonStart: tally.wonStart,
      won: tally.won,
      spins: tally.spins,
      learnSpins: tally.learnSpins,
      relearns: tally.relearns,
      result,
      ms: ctx.now() - startedAt,
    });
  }

  function refuse(why) {
    ctx.decide("casino.stop", "refuse", `why=${why} won=${formatNumber(tally.won)} stopAt=${formatNumber(stopAt)}`);
    return { ok: false, why, result: null };
  }

  function done(result, why) {
    box(result);
    let whyPart = "";
    if (why) {
      whyPart = ` why=${why.replace(/\s+/g, "_")}`;
    }
    ctx.decide("casino.stop", result, `won=${formatNumber(tally.won)} stopAt=${formatNumber(stopAt)} spins=${tally.spins}${whyPart}`);
    goToTerminal(doc);
    const ok = result === "capped" || result === "banned";
    let fullWhy = result;
    if (why) {
      fullWhy = `${result} ${why}`;
    }
    return { ok, why: fullWhy, result: tally };
  }

  if (casinoCapReached(tally.wonStart, stopAt)) {
    tally.result = "capped";
    ctx.decide("casino.stop", "capped", `won=${formatNumber(tally.won)} stopAt=${formatNumber(stopAt)} spins=0`);
    return { ok: true, why: "capped", result: tally };
  }
  try {
    ctx.step("open");
    leaveFocusedWork(doc);
    await dismissModal(ctx.sleep, doc); // a ban dialog from before the install is an echo
    const cityShown = await openPage(
      ctx.sleep,
      doc,
      "City",
      () => cityDrawn(doc)
    );
    if (!cityShown) {
      return done("lost-screen", "city page did not draw");
    }
    if (!casinoLink(doc)) {
      goToTerminal(doc);
      return refuse("wrongCity");
    }
    const result = await session(
      ctx,
      doc,
      tally,
      settings,
      counter
    );
    return done(result);
  } catch (err) {
    if (!err || !err.stop) {
      return done("fault", errorText(err).slice(0, 120));
    }
    if (err.stop === "aborted") {
      box("aborted");
    } else {
      box("short");
    }
    throw err; // screen.js's stop signal (deadline, abort): it words the why
  }
}

/** Coin flip if thin, then roulette seats until a result. Returns the result word. */
async function session(ctx, doc, tally, settings, counter) {
  const cash = ctx.cash();
  if (cash < settings.rouletteMin) {
    ctx.decide("casino.game", "coinflip", `cash=${formatNumber(cash)}<roulette.min=${formatNumber(settings.rouletteMin)}`);
    const coinResult = await coinFlip(
      ctx,
      doc,
      tally,
      settings,
      counter
    );
    if (coinResult !== "ok") {
      return coinResult;
    }
  }
  ctx.decide("casino.game", "roulette", `cash=${formatNumber(ctx.cash())}>=roulette.min=${formatNumber(settings.rouletteMin)}`);
  let lost = 0;
  for (;;) {
    const seatResult = await seat(
      ctx,
      doc,
      tally,
      settings,
      counter
    );
    if (seatResult === "relearn") {
      tally.relearns += 1;
      if (tally.relearns > settings.relearnMax) {
        return "fault";
      }
      ctx.decide("casino.seat", "reseat", `relearns=${tally.relearns} why=fresh_table_fresh_seed`);
      const stop = findButton(doc, "Stop playing"); // unmount: the next table seeds near now
      if (stop) {
        click(stop);
      }
      await waitUntil(ctx.sleep, () => findButton(doc, "Play roulette"));
      continue;
    }
    if (seatResult === "lost-table") {
      lost += 1;
      if (lost > settings.reseatMax) {
        return "lost-screen";
      }
      ctx.decide("casino.seat", "walk-back", `lost=${lost}`);
      continue;
    }
    return seatResult;
  }
}

/** Stop words checked before every bet. */
function stopWord(ctx, settings, won) {
  if (casinoCapReached(won, settings.stopAt)) {
    return "capped";
  }
  if (ctx.aborted()) {
    return "aborted";
  }
  if (ctx.now() > settings.endAt) {
    return "short";
  }
  return "";
}

/** A ban modal: real when the counter says so (or cannot), else an echo to clear. */
async function banVerdict(ctx, doc, counter) {
  const won = counter();
  if (won === null || casinoCapReached(won)) {
    return "banned";
  }
  await dismissModal(ctx.sleep, doc);
  return "";
}

/** After a stale ban dialog: the pocket when the bet still ran (the counter moved and the wheel stopped), else null. */
async function echoPocket(ctx, doc, moved) {
  const ran = await waitUntil(
    ctx.sleep,
    () => moved() && !spinning(doc),
    60,
    40
  );
  if (ran) {
    return readPocket(doc);
  }
  return null;
}

/** One roulette table: open, learn, bet. Result word, or "relearn" / "lost-table". */
async function seat(ctx, doc, tally, settings, counter) {
  ctx.step("table");
  const tableOpen = await openGame(
    ctx,
    doc,
    "Play roulette",
    () => wagerIn(rouletteHolder(doc))
  );
  if (!tableOpen) {
    return "lost-table";
  }
  const mountedAt = ctx.now(); // Roulette.tsx seeds WHRNG with the mount time

  ctx.step("learn");
  const seen = [];
  let model = null;
  let echoes = 0;
  for (let i = 0; i < LEARN_SPINS && !model; i += 1) {
    const stop = stopWord(ctx, settings, counter());
    if (stop) {
      return stop;
    }
    let spin = await spinOnce(
      ctx,
      doc,
      LEARN_NUMBER,
      ROULETTE_MIN_BET,
      counter
    );
    let isEcho = false;
    if (spin.kind === "banned") {
      const echoesBefore = echoes;
      echoes += 1;
      if (echoesBefore < 2 && !(await banVerdict(ctx, doc, counter))) {
        isEcho = true;
      }
    }
    if (isEcho) {
      const pocket = await echoPocket(ctx, doc, spin.moved);
      if (pocket === null) {
        i -= 1;
        continue;
      }
      spin = { kind: "spun", pocket: pocket };
    }
    if (spin.kind !== "spun") {
      return spinStop(spin.kind);
    }
    tally.spins += 1;
    tally.learnSpins += 1;
    seen.push(spin.pocket);
    const verdict = wheelVerdict(seen, mountedAt);
    if (verdict.done && !verdict.model) {
      return "relearn";
    }
    if (verdict.done) {
      model = verdict.model;
    }
  }
  if (!model) {
    return "relearn";
  }
  ctx.decide("casino.wheel", "locked", `spins=${seen.length} seed=${model.seed} skip=${model.skip}`);

  ctx.step("spin");
  let payout = SINGLE_PAYOUT; // learnt off the counter on the first win; 36 undershoots safely
  // after a predicted win the model is proven: bet all but the roulette floor (to the table max). Never sure: the
  // house re-rolls 10% of wins off Math.random() (Roulette.tsx), so a lost all-in leaves the floor and play goes on
  let proven = false;
  for (;;) {
    const won = counter();
    const stop = stopWord(ctx, settings, won);
    if (stop) {
      return stop;
    }
    const cash = ctx.cash();
    let betFraction = settings.betFraction;
    if (proven && cash > settings.rouletteMin) {
      betFraction = Math.max(settings.betFraction, 1 - settings.rouletteMin / cash);
    }
    const { wager, parked } = rouletteWager({
      cash,
      won: valueOrIfMissing(won, 0),
      payout,
      betFraction,
      stopAtWon: settings.stopAt,
      maxBet: settings.maxBet,
    });
    if (!wager) {
      ctx.decide("casino.bet", "stop", `cash=${formatNumber(ctx.cash())}<min.bet=${formatNumber(ROULETTE_MIN_BET)}`);
      return "short";
    }
    if (parked) {
      ctx.decide("casino.bet", "park", `won=${formatNumber(won)} bet=${formatNumber(wager)} payout=${payout}`);
    }
    const guess = predictAndAdvance(model);
    let spin = await spinOnce(
      ctx,
      doc,
      guess,
      wager,
      counter
    );
    if (spin.kind === "banned") {
      const echoesBefore = echoes;
      echoes += 1;
      if (echoesBefore >= 2) {
        return "banned";
      }
      if (await banVerdict(ctx, doc, counter)) {
        return "banned";
      }
      const pocket = await echoPocket(ctx, doc, spin.moved);
      if (pocket === null) {
        // the bet never ran: the wheel did not turn
        model.state = model.wheelBefore;
        continue;
      }
      spin = { kind: "spun", pocket: pocket };
    }
    if (spin.kind !== "spun") {
      return spinStop(spin.kind);
    }
    tally.spins += 1;
    if (spin.pocket === guess) {
      proven = true;
      let seenPay = NaN;
      if (won !== null) {
        seenPay = Math.round((counter() - won) / wager);
      }
      if (seenPay >= 30 && seenPay <= 40) {
        payout = seenPay;
      }
    } else if (!resyncAfterMiss(model, spin.pocket)) {
      ctx.decide("casino.wheel", "lost", `predicted=${guess} got=${spin.pocket}`);
      return "relearn";
    }
  }
}

function spinStop(kind) {
  if (kind === "broke") {
    return "short";
  }
  if (kind === "banned") {
    return "banned";
  }
  if (kind === "dead") {
    return "fault";
  }
  return "lost-table";
}

/**
 * One spin: wager, press the pocket, wait out the wheel. Landed = the counter moved (the cash
 * when the counter is unreadable). {kind: spun|banned|broke|lost-table|dead, n}.
 */
async function spinOnce(ctx, doc, pocket, wager, counter) {
  const input = wagerIn(rouletteHolder(doc));
  if (!input) {
    return { kind: "lost-table" };
  }
  const before = counter();
  const cashBefore = ctx.cash();
  // a yield, not a 40 ms nap: the game mounts with ReactDOM.render (index.tsx), so the input event's setInvestment
  // renders before dispatchEvent returns; the yield is a margin for any scheduled render (a stale wager reads as broke)
  setInput(doc, input, Math.floor(wager));
  await ctx.sleep(0);
  const pocketButton = betButton(doc, pocket);
  if (!pocketButton) {
    return { kind: "lost-table" };
  }
  click(pocketButton);
  await ctx.sleep(120);
  function moved() {
    if (before === null) {
      return ctx.cash() !== cashBefore;
    }
    return counter() !== before;
  }
  if (modalSaying(doc, BAN)) {
    return { kind: "banned", moved };
  }
  if (modalSaying(doc, BROKE)) {
    await dismissModal(ctx.sleep, doc);
    return { kind: "broke" };
  }
  // the wheel turns SPIN_MS (Roulette.tsx 1600 ms); poll its landing from just before (a fixed 1.75 s
  // wait with 80 ms steps costs ~0.35 s a spin, ~13 s a session)
  await ctx.sleep(SPIN_MS - 100);
  const landed = await waitUntil(
    ctx.sleep,
    () => moved() && !spinning(doc),
    120,
    40
  );
  if (!landed) {
    if (rouletteHolder(doc)) {
      return { kind: "dead" };
    }
    return { kind: "lost-table" };
  }
  const landedOn = readPocket(doc);
  if (landedOn === null) {
    return { kind: "lost-table" };
  }
  return { kind: "spun", pocket: landedOn };
}

/** Coin flip until the roulette bankroll is there: $1 learning flips, then sure bets. */
async function coinFlip(ctx, doc, tally, settings, counter) {
  ctx.step("coinflip");
  const gameOpen = await openGame(
    ctx,
    doc,
    "Play coin flip",
    () => coinHolder(doc)
  );
  if (!gameOpen) {
    return "lost-screen";
  }
  let seen = [];
  let state = null;
  let drifts = 0;
  while (ctx.cash() < settings.rouletteMin) {
    const before = counter();
    const stop = stopWord(ctx, settings, before);
    if (stop) {
      return stop;
    }
    const cashBefore = ctx.cash();
    let wager = 1;
    if (state !== null) {
      wager = Math.min(COIN_MAX_BET, Math.floor(cashBefore));
    }
    if (wager < 1) {
      return "short";
    }
    const holder = coinHolder(doc);
    let input = null;
    if (holder) {
      input = holder.querySelector('input[type="number"]');
    }
    if (!input) {
      return "lost-screen";
    }
    setInput(doc, input, wager);
    await ctx.sleep(40);
    let heads = true;
    if (state !== null) {
      heads = nextCoinIsHeads(state);
    }
    let buttonsIn = coinHolder(doc);
    if (!buttonsIn) {
      buttonsIn = doc;
    }
    let side = "Tail!";
    if (heads) {
      side = "Head!";
    }
    const sideButton = findButton(buttonsIn, side);
    if (!sideButton) {
      return "lost-screen";
    }
    click(sideButton);
    const clickAt = ctx.now();
    await ctx.sleep(30);
    if (modalSaying(doc, BAN)) {
      if (await banVerdict(ctx, doc, counter)) {
        return "banned";
      }
      continue; // an echo: the flip never happened
    }
    if (modalSaying(doc, BROKE)) {
      await dismissModal(ctx.sleep, doc);
      return "short";
    }
    const landed = await waitUntil(ctx.sleep, () => {
      if (before === null) {
        return ctx.cash() !== cashBefore;
      }
      return counter() !== before;
    }, 20, 30);
    let got = null;
    if (landed) {
      got = readCoin(doc);
    }
    if (got === null) {
      return "fault";
    }
    tally.coinFlips += 1;
    if (state === null) {
      seen.push(got);
      state = solveCoinState(seen);
      if (state !== null) {
        ctx.decide("casino.coin", "locked", `flips=${seen.length}`);
      }
      else if (seen.length >= 32) {
        return "fault";
      }
    } else if (got !== heads) {
      drifts += 1; // something else drew from the shared BadRNG: learn again
      if (drifts > 2) {
        return "fault";
      }
      ctx.decide("casino.coin", "relearn", `drifts=${drifts}`);
      seen = [];
      state = null;
    } else {
      state = coinStep(state);
    }
    // playLock starts in play() at the click (CoinFlip.tsx:53-55) and disables the buttons and the
    // wager input; wait only what is left of it, not a fixed lock after the nap and the poll
    await ctx.sleep(Math.max(0, COIN_LOCK_MS + 10 - (ctx.now() - clickAt)));
  }
  return "ok";
}
