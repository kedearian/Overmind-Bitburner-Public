// lobe/stock/core.js: the stock lobe's loop, shared by the three entries.
// The game bills every ns name a file reaches, so each entry binds only its calls into
// `api` and this core reaches the game through api["name"] (bracket keys bill nothing).
// Job: quotes and positions each read; each market tick, counted by the game's update clock, the push before the 4S API
// (lobe/stock/trade.js), then the trader (plan/stock/trader.js: every other trade, on the 4S API's forecast when the
// entry binds it, else on its own estimate from the prices), inside the order's budget; the brain's requests answered
// (money: a sale for a named need; liquidate / lastCall: the whole book before an install), realized by kind, the push
// intent in `keep`, trade rows in `log` (box "trades"), value and the liquidation supply.
// Gotchas: the budget comes from the brain's view, a pass old, so an open may be "gameRefused"; `to` makes an
// open idempotent; the push intent lives in keep, never in memory alone (a restart
// would sell the book); the trader's state is not kept: a restart starts it again from the market's age.
// Names: the trader is Latent (toast on its first lock), the push is Actuator.

import { startLobe, budgetState, answerRequests } from "/lobe/kit.js";
import { DEFAULTS } from "/lobe/stock-cfg.js";
import { COMMISSION, TICK_SECONDS, BONUS_TICK_SECONDS, CYCLE_TICKS, pushWorth, realizedGain, callIfPresent, readSymbol, readBook, readMaxShares, positionsWorth, saleWorth, unrealizedGain, heldRows, cashRaisePlan, pushIntents, kindKey } from "/lobe/stock/book.js";
import { decideTrades, newTradeMemory } from "/lobe/stock/trade.js";
import { makeTrader } from "/plan/stock/trader.js";
import { isFiniteNumber, numberOrZero, zeroIfFalsy } from "/core/helpers.js";

// v3.0.1 symbols (data/os-stocks.txt), used when the order names none
export const STOCK_SYMBOLS = ["ECP", "MGCP", "BLD", "CLRK", "OMTK", "FSIG", "KGI", "FLCM", "STM", "DCOMM", "HLS", "VITA", "ICRS", "UNV", "AERO", "OMN", "SLRS",
  "GPH", "NVMD", "WDS", "LXO", "RHOC", "APHE", "SYSC", "CTK", "NTLK", "OMGA", "FNS", "SGC", "JGN", "CTYS", "MDYN", "TITN"];
const ACTUATOR_GAP_MS = 600e3; // a push opens many times an hour; one toast per 10 min
const SELL_KINDS = ["liquidate", "lastCall"]; // request kinds that sell the whole book

function hasFunction(api, name) {
  return typeof api[name] === "function";
}

// the value, or {} when it is missing (null, undefined or another falsy value)
function emptyObjectIfFalsy(value) {
  if (value) {
    return value;
  }
  return {};
}

function showToast(ns, text) {
  try {
    ns.toast(text, "info", 12000);
  } catch {
    // no toast
  }
}

/** One trade row for the brain's box file state/lobe/stock-trades.txt. */
export function makeTradeRecord(at, op, id, sym, side, shares, price, kind, extra = {}) {
  let rowKind = kind;
  if (!rowKind) {
    rowKind = "natural";
  }
  return {
    box: "trades",
    at,
    operationName: op,
    commandName: String(id),
    stockSymbol: sym,
    side,
    shares,
    price,
    kind: rowKind,
    ...extra,
  };
}

/** A fresh lobe context: nothing survives a restart but `keep` and the game. */
export function newStockContext() {
  return {
    tick: 0,
    budgetUse: { key: "", spent: 0 },
    realized: {
      push: 0,
      natural: 0,
      filter: 0,
      total: 0,
    },
    restored: false,
    lobeMemory: newTradeMemory(null),
    liquidated: false,
    liquidationResult: null,
    last: null,
    trader: null,
    filterState: null,
    page: null,
    base: null,
    startedAt: Date.now(),
    tickAt: Date.now(),
    bonus: 0,
    sold: new Set(),
    stopList: null,
  };
}

const STOP_DRONE = "drone/stock-orders.js";

function sideKey(sym, positionLetter) {
  return `${sym}:${positionLetter}`;
}

// the game's order of a stop row: a kind change is no new order
function orderKey(row) {
  return JSON.stringify(row.slice(0, 4));
}

/**
 * The stop book, where the game takes orders (want.node.canOrder: BN8 or SF8.3) and the entry binds run: one stop sell a
 * held side, 2 x cfg.stopLoss past its cost, so a fall while the lobe is down (a deploy, a restart) sells at the stop. The
 * trader's own exit is a belief (P(bull) <= 0.30), never a price: twice the lobe's widest stop rarely fires under it.
 * drone/stock-orders.js makes the game's book this list; the first list after a start also cancels a stale book. Counts in
 * mem.orders (it rides keep): placed (a new row), filled (a row whose side is gone and the lobe did not sell it),
 * cancelled (any other row dropped). No limit orders: a fill runs the same buyStock / sellStock at the market price, with
 * the same forecast wear (GAME StockMarket/OrderProcessing.tsx executeOrder, BuyingAndSelling.tsx:109, 184, 284, 372).
 * A row: [sym, shares, stop, pos, avg, kind]; the drone reads the first four. A fill is booked as a close at the stop
 * price: the order fills at the market at or past it, so the realized gain is near, not exact. trade.js drops the kind
 * of a symbol read flat.
 * Gotcha: rows are what the lobe sent, not what the game confirmed (the drone replies nothing); a refused place reads
 * as held until the side closes.
 */
export function syncStops(api, kit, ctx, book, want, cfg) {
  if (!hasFunction(api, "run")) {
    return;
  }
  if (emptyObjectIfFalsy(want.node).canOrder !== true) {
    return;
  }
  const kindOfSide = kindOf(ctx.lobeMemory);
  const rows = [];
  for (const position of book.positions) {
    // a side bought at no cost (a gift's shares) has no loss to stop: its stop price is 0, an order that never fills
    if (position.long > 0 && position.longAvg > 0) {
      const stopPrice = position.longAvg * (1 - 2 * cfg.stopLoss);
      rows.push([position.stockSymbol, position.long, stopPrice, "L", position.longAvg, kindOfSide(position.stockSymbol, "long")]);
    }
    if (position.short > 0 && position.shortAvg > 0) {
      const stopPrice = position.shortAvg * (1 + 2 * cfg.stopLoss);
      rows.push([position.stockSymbol, position.short, stopPrice, "S", position.shortAvg, kindOfSide(position.stockSymbol, "short")]);
    }
  }
  const list = JSON.stringify(rows);
  if (list === ctx.stopList) {
    return;
  }
  // no room: the next read sends it again
  if (!(api["run"](STOP_DRONE, list) > 0)) {
    return;
  }
  if (ctx.lobeMemory.orders === null || ctx.lobeMemory.orders === undefined) {
    ctx.lobeMemory.orders = {
      placed: 0,
      filled: 0,
      cancelled: 0,
      rows: [],
    };
  }
  const counts = ctx.lobeMemory.orders;
  const nextKeys = rows.map(orderKey);
  const heldSides = new Set(rows.map((row) => sideKey(row[0], row[3])));
  for (const oldRow of counts.rows) {
    if (nextKeys.includes(orderKey(oldRow))) {
      continue;
    }
    const side = sideKey(oldRow[0], oldRow[3]);
    if (heldSides.has(side) || ctx.sold.has(side)) {
      counts.cancelled++;
      continue;
    }
    counts.filled++;
    const [sym, shares, price, positionLetter, avg, kind] = oldRow;
    let sideName = "short";
    if (positionLetter === "L") {
      sideName = "long";
    }
    const gain = realizedGain(
      shares,
      sideName,
      avg,
      { bid: price, ask: price },
    );
    addRealized(ctx, kind, gain);
    const extra = { realized: Math.round(gain), why: "stopFill" };
    kit.log(makeTradeRecord(
      Date.now(),
      "close",
      "stopFill",
      sym,
      sideName,
      shares,
      price,
      kind,
      extra,
    ));
  }
  const oldKeys = counts.rows.map(orderKey);
  const newKeys = nextKeys.filter((key) => !oldKeys.includes(key));
  counts.placed += newKeys.length;
  counts.rows = rows;
  ctx.stopList = list;
  ctx.sold.clear();
}

function addRealized(ctx, kind, gain) {
  ctx.realized[kindKey(kind)] += gain;
  ctx.realized.total += gain;
}

/** Restore realized and the trading memory from the brain's copy of `keep`. */
export function restoreKeep(ctx, keep) {
  if (keep && keep.realized && isFiniteNumber(keep.realized.total)) {
    const saved = keep.realized;
    ctx.realized = {
      push: numberOrZero(saved.push),
      natural: numberOrZero(saved.natural),
      filter: numberOrZero(saved.filter),
      total: saved.total,
    };
  }
  // the node total when this install began: "this reset" = total - base
  if (keep && keep.base && isFiniteNumber(keep.base.epoch) && isFiniteNumber(keep.base.total)) {
    ctx.base = { epoch: keep.base.epoch, total: keep.base.total };
  }
  let savedMem = keep;
  if (keep) {
    savedMem = keep.lobeMemory;
  }
  ctx.lobeMemory = newTradeMemory(savedMem);
}

function roundTo4(value) {
  if (isFiniteNumber(value)) {
    return Math.round(value * 1e4) / 1e4;
  }
  return null;
}

const START_BLIND = 150; // the market's age in ticks when the order names no start: every side near 0.5
const LOCKED = 0.95; // the weight of one cycle hypothesis that counts as the clock known

function middleMove(stockInfo) {
  return (stockInfo.mv[0] + stockInfo.mv[1]) / 2;
}

/**
 * The report's filter block (the push and the Eye read it): what the trader trades on. rows {SYM: {bullChance, edge, middleMove}}: edge
 * in forecast units and middleMove in percent (the push's bars are in those units). With the 4S API (b.forecast) the rows are the
 * reads: how "api", tick the lobe's, the side known (confidence 1, locked), no cycle clock. Else from the trader's state: how
 * ("known": the market's start was under 100 ticks back, else "blind"), tick (the market's age), confidence (the best cycle
 * hypothesis's weight), locked, ticksToBoundary (to that hypothesis's next cycle), edge (2 bullChance - 1) x otlkMag / 100, middleMove
 * the start row's middle.
 */
export function filterBlock(ctx, syms, want, book) {
  if (book.forecast) {
    const rows = {};
    for (const sym of syms) {
      rows[sym] = {
        bullChance: roundTo4(book.forecast[sym]),
        edge: roundTo4(book.forecast[sym] - 0.5),
        middleMove: roundTo4(book.volatility[sym] * 100),
      };
    }
    return {
      how: "api",
      tick: ctx.tick,
      confidence: 1,
      locked: true,
      ticksToBoundary: null,
      rows,
    };
  }
  let traderState = null;
  if (ctx.trader) {
    traderState = ctx.trader.peek();
  }
  if (!traderState) {
    return null;
  }
  let best = 0;
  for (let hypothesis = 1; hypothesis < CYCLE_TICKS; hypothesis++) {
    if (traderState.hypothesisWeights[hypothesis] > traderState.hypothesisWeights[best]) {
      best = hypothesis;
    }
  }
  const rows = {};
  for (let i = 0; i < syms.length; i++) {
    const sym = syms[i];
    rows[sym] = {
      bullChance: roundTo4(traderState.bullChances[i]),
      edge: roundTo4(((2 * traderState.bullChances[i] - 1) * traderState.moveMagnitudes[i]) / 100),
      middleMove: roundTo4(middleMove(want.stocks[sym])),
    };
  }
  // hypothesis h cycles at ticks h + 1 + 75 k
  const ticksToBoundary = ((((best - traderState.age) % CYCLE_TICKS) + CYCLE_TICKS) % CYCLE_TICKS) + 1;
  let how = "blind";
  if (ctx.startAge < 100) {
    how = "known";
  }
  return {
    how,
    tick: traderState.age,
    confidence: roundTo4(traderState.hypothesisWeights[best]),
    locked: traderState.hypothesisWeights[best] >= LOCKED,
    ticksToBoundary,
    rows,
  };
}

/**
 * The screen lobe's 4S page read {at, rows: {SYM: +bars | -bars}} when it shows the tick before this one: read at or
 * after that tick and 500 ms or more before this one. An older or later read is dropped (the trader asks again).
 * -> {sign[], bars[]} in the order of syms, or null.
 */
export function readPageBars(page, prevTickAt, tickAt, syms) {
  if (!page || !page.rows) {
    return null;
  }
  if (!(page.at >= prevTickAt && page.at < tickAt - 500)) {
    return null;
  }
  const rows = syms.map((sym) => Number(page.rows[sym]));
  if (!rows.every((row) => row)) {
    return null;
  }
  return { sign: rows.map(Math.sign), bars: rows.map(Math.abs) };
}

/**
 * One market tick of the trader (plan/stock/trader.js). It starts on its first call, at the market's age the order names
 * (want.marketAt: the last install or the first TIX buy, less the ticks the game still holds stored; none: START_BLIND). tickInput = {b (readBook), syms, want, now, ep,
 * cash (the budget left), wallet (() => the brain's cash view less what this pass spent, or null), canOpen (false: a horizon of 0 ticks, so it opens and switches nothing), call ({id, amount}: a
 * money request to sell for now, or null)}. With the 4S API (b.forecast) the view carries the forecast and the volatility,
 * and the forecast of a symbol is read again after each fill there. A push's symbol is hidden: no room, nothing held.
 * Its trades are kind "natural" on the API and "filter" on prices, so the two records stay apart. A sale's proceeds go back
 * to the budget, but for a money request's (they are the brain's).
 */
export function traderTick(api, kit, ctx, tickInput) {
  const book = tickInput.tradeBook;
  const syms = tickInput.syms;
  const want = tickInput.want;
  const now = tickInput.now;
  const epoch = tickInput.tickEpoch;
  const stockInfo = syms.map((sym) => emptyObjectIfFalsy(want.stocks)[sym]);
  const infoComplete = stockInfo.every((info) => info && Array.isArray(info.mv) && Array.isArray(info.sharesPerMoveRange));
  if (!infoComplete || !syms.every((sym) => book.quotes[sym])) {
    return;
  }
  // a failed 4S read: the tick waits for the next read
  if (hasFunction(api, "getForecast") && !book.forecast) {
    return;
  }
  // the first call starts from the prices alone and takes no page read
  const first = !ctx.trader;
  if (first) {
    let canShort = false;
    if (hasFunction(api, "buyShort") && emptyObjectIfFalsy(want.node).canShort === true) {
      canShort = true;
    }
    ctx.trader = makeTrader({ canShort, meta: stockInfo });
    let startAge = START_BLIND;
    if (isFiniteNumber(want.marketAt)) {
      startAge = Math.max(0, Math.round((now - want.marketAt - ctx.bonus) / (TICK_SECONDS * 1000)));
    }
    ctx.age = startAge;
    ctx.startAge = startAge;
  }
  const positionBySym = new Map(book.positions.map((position) => [position.stockSymbol, position]));
  const pushed = new Set(pushIntents(ctx.lobeMemory).map((intent) => intent.stockSymbol));
  // one field of each symbol's position, 0 for a pushed symbol
  function heldField(field) {
    return syms.map((sym) => {
      if (pushed.has(sym)) {
        return 0;
      }
      return zeroIfFalsy(emptyObjectIfFalsy(positionBySym.get(sym))[field]);
    });
  }
  function shareCapOf(sym) {
    if (pushed.has(sym)) {
      return 0;
    }
    const cap = readMaxShares(
      api,
      ctx,
      sym,
      epoch,
    );
    if (cap === null || cap === undefined) {
      return Infinity;
    }
    return cap;
  }
  let amount = 0;
  if (tickInput.call) {
    amount = numberOrZero(tickInput.call.amount);
  }
  // the money request this tick's sales serve
  let requestId = undefined;
  if (amount > 0) {
    requestId = requestIdOf(tickInput.call);
  }
  let sold = 0; // the proceeds of this tick's sales for that request
  let installIn = Infinity;
  if (!tickInput.canOpen) {
    installIn = 0;
  } else if (isFiniteNumber(want.installIn)) {
    installIn = want.installIn;
  }
  const traderView = {
    stockCount: syms.length,
    tick: ctx.age,
    cash: tickInput.cash,
    cashCall: amount,
    installIn,
    ask: syms.map((sym) => book.quotes[sym].ask),
    bid: syms.map((sym) => book.quotes[sym].bid),
    price: syms.map((sym) => (book.quotes[sym].bid + book.quotes[sym].ask) / 2),
    maxShares: syms.map(shareCapOf),
    long: heldField("long"),
    short: heldField("short"),
    shortAvg: heldField("shortAvg"),
    page: readPageBars(
      want.page,
      ctx.prevTickAt,
      ctx.tickAt,
      syms,
    ),
  };
  if (book.forecast) {
    traderView.forecast = syms.map((sym) => book.forecast[sym]);
    traderView.volatilities = syms.map((sym) => book.volatility[sym]);
  }
  // each 4S page read counted once this install: used, or dropped (older than the last tick, or shown on the first call)
  const page = want.page;
  let reads = ctx.lobeMemory.pageReads;
  if (!(reads && reads.epoch === epoch)) {
    reads = {
      epoch,
      at: null,
      used: 0,
      dropped: 0,
    };
  }
  let used = false;
  if (traderView.page && !first) {
    used = true;
  }
  if (page && page.at !== reads.at && (traderView.page || page.at < ctx.prevTickAt)) {
    // a boolean adds as 1 (true) or 0 (false)
    const usedTotal = reads.used + used;
    const droppedTotal = reads.dropped + !used;
    reads.at = page.at;
    reads.used = usedTotal;
    reads.dropped = droppedTotal;
  }
  ctx.lobeMemory.pageReads = reads;
  let kind = "filter";
  if (book.forecast) {
    kind = "natural";
  }
  let asked = false;
  if (want.pageOn === true) {
    traderView.read = function askForPage() {
      asked = true;
      return true;
    };
  }
  // the trader goes on with the position as the game holds it after each fill
  function refreshAfterFill(i) {
    const row = readSymbol(api, syms[i]);
    if (!row) {
      return;
    }
    traderView.long[i] = row.long;
    traderView.short[i] = row.short;
    traderView.shortAvg[i] = row.shortAvg;
    if (traderView.forecast) {
      // our own fill moved it
      const forecast = callIfPresent(api, "getForecast", syms[i]);
      if (forecast !== null && forecast !== undefined) {
        traderView.forecast[i] = forecast;
      }
    }
  }
  function makeOpener(side) {
    return function openSide(i, shares, why) {
      const openOrder = {
        stockSymbol: syms[i],
        side,
        shares,
        kind,
        why,
      };
      const [ok, , result] = openPosition(
        api,
        kit,
        ctx,
        openOrder,
        tickInput.wallet(),
        traderView.cash,
        epoch,
      );
      if (!ok || !result || !(result.shares > 0)) {
        return false;
      }
      traderView.cash -= result.cost;
      ctx.lobeMemory.kinds[syms[i]] = kind;
      ctx.lobeMemory.openAt[syms[i]] = now;
      refreshAfterFill(i);
      return true;
    };
  }
  function makeCloser(side) {
    return function closeSide(i, shares, why) {
      const closeOrder = {
        stockSymbol: syms[i],
        side,
        shares,
        kind,
        why,
        requestId: requestId,
      };
      const [ok, , result] = closePosition(
        api,
        kit,
        ctx,
        closeOrder,
      );
      if (!ok || !result || !(result.shares > 0)) {
        return false;
      }
      traderView.cash += result.proceeds;
      if (amount > 0) {
        sold += result.proceeds;
      } else {
        ctx.budgetUse.spent -= result.proceeds;
      }
      refreshAfterFill(i);
      return true;
    };
  }
  ctx.trader(traderView, {
    buy: makeOpener("long"),
    sell: makeCloser("long"),
    short: makeOpener("short"),
    "sellShort": makeCloser("short"),
  });
  ctx.filterState = filterBlock(
    ctx,
    syms,
    want,
    book,
  );
  // ticks to the next due read: 6 s each, 4 s while the game's store lasts (runStock)
  const ticksAhead = traderView.nextRead - ctx.age;
  if (traderView.read) {
    let dueAt = null;
    if (traderView.nextRead) {
      dueAt = ctx.tickAt + Math.max(BONUS_TICK_SECONDS * 1000 * ticksAhead, TICK_SECONDS * 1000 * ticksAhead - ctx.bonus);
    }
    ctx.page = { want: asked, dueAt, at: ctx.tickAt };
  } else {
    ctx.page = null;
  }
  if (requestId) {
    ctx.raised = {
      id: requestId,
      at: now,
      amount: Math.round(sold),
      left: Math.max(0, amount - sold),
    };
  }
}

function noSale(ok, why) {
  return {
    ok,
    why,
    shares: 0,
    price: 0,
    gain: 0,
    proceeds: 0,
  };
}

/** Sell one side whole or in part. -> {ok, why, shares, price, gain, proceeds}. */
function sellSide(api, ctx, row, side, wantedShares, kind) {
  let have = row.short;
  if (side === "long") {
    have = row.long;
  }
  let shares;
  if (wantedShares === "all") {
    shares = have;
  } else {
    shares = Math.min(have, Math.floor(numberOrZero(wantedShares)));
  }
  if (!(shares > 0)) {
    return noSale(true, "flat");
  }
  if (side === "short" && !hasFunction(api, "sellShort")) {
    return noSale(false, "noShortApi");
  }
  let sellName = "sellShort";
  if (side === "long") {
    sellName = "sellStock";
  }
  const price = callIfPresent(
    api,
    sellName,
    row.stockSymbol,
    shares,
  );
  if (!(price > 0)) {
    return noSale(false, "gameRefused");
  }
  let avgPrice = row.shortAvg;
  if (side === "long") {
    avgPrice = row.longAvg;
  }
  const gain = realizedGain(
    shares,
    side,
    avgPrice,
    { bid: price, ask: price },
  );
  addRealized(ctx, kind, gain);
  let positionLetter = "S";
  if (side === "long") {
    positionLetter = "L";
  }
  ctx.sold.add(sideKey(row.stockSymbol, positionLetter));
  ctx.dirty = true;
  let perShare;
  if (side === "long") {
    perShare = price;
  } else {
    perShare = 2 * row.shortAvg - price;
  }
  return {
    ok: true,
    why: `sold=${shares}`,
    shares,
    price,
    gain,
    proceeds: shares * perShare - COMMISSION,
  };
}

/** The kind of a held side for the raise and the liquidate: the push intent's side, else the record, else a gift. */
function kindOf(mem) {
  return function kindOfSide(sym, side) {
    const isPush = pushIntents(mem).some((intent) => intent.stockSymbol === sym && intent.side === side);
    if (isPush) {
      return "push";
    }
    const recorded = mem.kinds[sym];
    if (recorded) {
      return recorded;
    }
    return "gift";
  };
}

function noFill(sym, side) {
  return {
    stockSymbol: sym,
    side,
    shares: 0,
    avgPrice: 0,
    cost: 0,
  };
}

/** open {stockSymbol, side, shares, to?, kind}: caps on maxShares, cash, the budget left. */
export function openPosition(api, kit, ctx, openOrder, cash, left, epoch) {
  if (kit.safe) { // brain down: holds stay, no new spend
    return [false, "safe", null];
  }
  let side = "long";
  if (openOrder.side === "short") {
    side = "short";
  }
  if (side === "short" && !hasFunction(api, "buyShort")) {
    return [false, "noShortApi", null];
  }
  const row = readSymbol(api, String(openOrder.stockSymbol));
  if (!row || !row.priceQuote) {
    return [false, "noQuote", null];
  }
  let held = row.short;
  if (side === "long") {
    held = row.long;
  }
  let shares = Math.floor(numberOrZero(openOrder.shares));
  if (isFiniteNumber(openOrder.targetShares)) {
    shares = Math.min(shares, Math.floor(openOrder.targetShares - held));
  }
  if (!(shares > 0)) {
    return [true, "atTarget", noFill(row.stockSymbol, side)];
  }
  const cap = readMaxShares(
    api,
    ctx,
    row.stockSymbol,
    epoch,
  );
  if (cap !== null) {
    shares = Math.min(shares, cap - row.long - row.short);
  }
  if (!(shares > 0)) {
    return [true, "atCap", noFill(row.stockSymbol, side)];
  }
  let quotePrice = row.priceQuote.bid;
  if (side === "long") {
    quotePrice = row.priceQuote.ask;
  }
  let cashRoom = Infinity;
  if (isFiniteNumber(cash)) {
    cashRoom = cash;
  }
  const room = Math.min(left, cashRoom) - COMMISSION;
  shares = Math.min(shares, Math.floor(room / quotePrice));
  if (!(shares > 0)) {
    let why = "budget";
    if (isFiniteNumber(cash) && cash < left) {
      why = "cash";
    }
    return [false, why, null];
  }
  let buyName = "buyShort";
  if (side === "long") {
    buyName = "buyStock";
  }
  const price = callIfPresent(
    api,
    buyName,
    row.stockSymbol,
    shares,
  );
  if (!(price > 0)) {
    return [false, "gameRefused", null];
  }
  const cost = shares * price + COMMISSION;
  ctx.budgetUse.spent += cost;
  ctx.liquidated = false;
  ctx.dirty = true;
  const loggedAt = Date.now();
  let extra = {};
  if (openOrder.why) {
    extra = { why: openOrder.why };
  }
  kit.log(makeTradeRecord(
    loggedAt,
    "open",
    openOrder.kind,
    row.stockSymbol,
    side,
    shares,
    price,
    openOrder.kind,
    extra,
  ));
  const filled = {
    stockSymbol: row.stockSymbol,
    side,
    shares,
    avgPrice: price,
    cost,
  };
  return [true, `filled=${shares}`, filled];
}

/** close {stockSymbol, side, shares: "all" | n, kind, why, requestId?}: requestId, the money request a sale serves, rides on its trade row. */
export function closePosition(api, kit, ctx, closeOrder) {
  const row = readSymbol(api, String(closeOrder.stockSymbol));
  if (!row) {
    return [false, "noQuote", null];
  }
  let side = "long";
  if (closeOrder.side === "short") {
    side = "short";
  }
  const sale = sellSide(
    api,
    ctx,
    row,
    side,
    closeOrder.shares,
    closeOrder.kind,
  );
  if (sale.shares > 0) {
    const loggedAt = Date.now();
    let label = closeOrder.why;
    if (!label) {
      label = closeOrder.kind;
    }
    let whyText = closeOrder.why;
    if (!whyText) {
      whyText = "";
    }
    const extra = { realized: Math.round(sale.gain), why: whyText, requestId: closeOrder.requestId };
    kit.log(makeTradeRecord(
      loggedAt,
      "close",
      label,
      row.stockSymbol,
      side,
      sale.shares,
      sale.price,
      closeOrder.kind,
      extra,
    ));
  }
  const closed = {
    stockSymbol: row.stockSymbol,
    side,
    shares: sale.shares,
    price: sale.price,
    gain: sale.gain,
    proceeds: sale.proceeds,
  };
  return [sale.ok, sale.why, closed];
}

/** The whole book: every long and short, dust under the commission kept (the install wipes it). -> {ok, proceeds, closed, left}. */
export function liquidateBook(api, kit, ctx, syms, why = "liquidate") {
  const kindOfSide = kindOf(ctx.lobeMemory);
  const closed = [];
  const left = [];
  let proceeds = 0;
  for (const sym of syms) {
    const row = readSymbol(api, sym);
    if (!row) {
      continue;
    }
    for (const side of ["long", "short"]) {
      let shares = row.short;
      if (side === "long") {
        shares = row.long;
      }
      if (!(shares > 0)) {
        continue;
      }
      let worth = Infinity; // unknown: sell
      if (row.priceQuote) {
        if (side === "long") {
          worth = shares * row.priceQuote.bid;
        } else if (row.shortAvg > 0) {
          worth = shares * (2 * row.shortAvg - row.priceQuote.ask);
        }
      }
      if (worth < COMMISSION) {
        continue;
      }
      const sale = sellSide(
        api,
        ctx,
        row,
        side,
        "all",
        kindOfSide(sym, side),
      );
      if (sale.ok && sale.shares > 0) {
        closed.push({
          stockSymbol: sym,
          side,
          shares: sale.shares,
          gain: Math.round(sale.gain),
        });
        proceeds += sale.proceeds;
        const extra = { realized: Math.round(sale.gain), why };
        kit.log(makeTradeRecord(
          Date.now(),
          "close",
          why,
          sym,
          side,
          sale.shares,
          sale.price,
          kindOfSide(sym, side),
          extra,
        ));
      } else {
        left.push({ stockSymbol: sym, side, why: sale.why });
      }
    }
  }
  return {
    ok: left.length === 0,
    proceeds: Math.round(proceeds),
    closed,
    left,
  };
}

const RAISE_SETTLE_MS = 30e3; // the brain's cash view lags a pass: one sale per money request id this long

function requestIdOf(request) {
  if (request.id) {
    return String(request.id);
  }
  return String(request.kind);
}

/** The sale already made for money request q inside RAISE_SETTLE_MS that covers it, or null. */
function raisedFor(ctx, request, now) {
  const raised = ctx.raised;
  if (raised && raised.id === requestIdOf(request) && !(raised.left > 0) && now - raised.at < RAISE_SETTLE_MS) {
    return raised;
  }
  return null;
}

/**
 * A money request {id, amount} (brain/orders.js bookRaise): the trader sells at the next market tick, the weakest
 * position first (traderTick), and the request is granted once that sale is made. The same id inside RAISE_SETTLE_MS
 * answers the sale already made: its cash reaches the brain's view a pass late. turn: the trader had its tick, so the
 * part of a request it did not cover (it could not run, or it saw no side to sell, such as the push's) is sold here,
 * the slowest earners first (cashRaisePlan); refused when the book is short of that part, and then the trader's sale
 * alone settles the request.
 */
export function answerMoney(api, kit, ctx, request, book, now, turn = false) {
  const id = requestIdOf(request);
  const amount = numberOrZero(request.amount);
  if (raisedFor(ctx, request, now)) {
    return { granted: true, amount: ctx.raised.amount, why: "settling" };
  }
  if (!turn) {
    return { granted: false, amount: 0, why: "nextTick" };
  }
  if (!(amount > 0)) {
    return { granted: true, amount: 0, why: "nothingAsked" };
  }
  // the trader's sale this tick
  let part = 0;
  if (ctx.raised && ctx.raised.id === id && ctx.raised.at === now) {
    part = ctx.raised.amount;
  }
  const rows = heldRows(
    book.positions,
    book.quotes,
    book.forecast,
    kindOf(ctx.lobeMemory),
  );
  let bookValue = 0;
  for (const row of rows) {
    bookValue = bookValue + row.value;
  }
  const bookShort = bookValue < amount - part;
  // the trader's sale settles the request: it is never made twice
  if (bookShort && part > 0) {
    ctx.raised = { id, at: now, amount: part };
  }
  if (bookShort) {
    return { granted: false, amount: part, why: "bookShort" };
  }
  let got = part;
  for (const sale of cashRaisePlan(amount - part, rows)) {
    // the brain's id already reads raise:<purchase>
    const closeOrder = {
      stockSymbol: sale.stockSymbol,
      side: sale.side,
      shares: sale.shares,
      kind: sale.kind,
      why: id,
      requestId: id,
    };
    const [ok, , result] = closePosition(
      api,
      kit,
      ctx,
      closeOrder,
    );
    if (ok && result) {
      got += zeroIfFalsy(result.proceeds);
    }
  }
  ctx.raised = { id, at: now, amount: Math.round(got) };
  return { granted: true, amount: Math.round(got), why: "sold" };
}

function hasKind(request) {
  if (request && request.kind) {
    return true;
  }
  return false;
}

/** The lobe. `bound` = the names the entry binds; the game's position enum rides beside them (v3 matches values only). */
export async function runStock(ns, bound) {
  const api = { ...bound, PositionType: ns.enums.PositionType };
  const kit = startLobe(ns, { name: "stock", reportMs: DEFAULTS.reportMs });
  const ctx = newStockContext();
  let ticked = true;
  let tickedAt = ctx.tickAt;
  let waiting = null;
  let lastRead = 0;
  let decided = null;
  function markTicked() {
    ticked = true;
    tickedAt = Date.now();
    waiting = null;
  }
  function clearWaiting() {
    waiting = null;
  }
  // the market's own clock: nextUpdate resolves at the end of each tick, and its time counts the ticks between two reads
  function armTickWait() {
    if (waiting || !hasFunction(api, "nextUpdate")) {
      return;
    }
    try {
      const update = Promise.resolve(api["nextUpdate"]());
      waiting = update.then(markTicked, clearWaiting);
    } catch {
      waiting = null;
    }
  }
  while (!kit.stopping) {
    armTickWait();
    let orderCfg = {};
    if (kit.order && kit.order.configuration) {
      orderCfg = kit.order.configuration;
    }
    const cfg = { ...DEFAULTS, ...orderCfg };
    await kit.tick(cfg.pollMs);
    if (kit.stopping) {
      break;
    }
    const order = kit.order;
    if (order && !ctx.restored) {
      ctx.restored = true;
      restoreKeep(ctx, order.keep);
    }
    let money;
    if (order) {
      money = budgetState(ctx.budgetUse, order, kit.orderBoot);
    } else {
      money = { budget: 0, left: 0 };
    }
    let want = {};
    if (order && order.want) {
      want = order.want;
    }
    let syms = STOCK_SYMBOLS;
    if (Array.isArray(want.syms) && want.syms.length) {
      syms = want.syms;
    }
    let cash = null;
    if (kit.world && kit.world.view && kit.world.view.money && isFiniteNumber(kit.world.view.money.cash)) {
      cash = kit.world.view.money.cash;
    }
    // the lobe decides its trades; the brain sends requests
    for (const job of kit.jobs) {
      kit.done(job.id, false, "unknownCmd");
    }
    const now = Date.now();
    let epoch = 0;
    if (kit.ctx) {
      epoch = numberOrZero(kit.ctx.epoch);
    }
    const tick = ticked; // a market tick; any other read (a trade to show, a late tick) only refreshes the book
    let fresh = false;
    if (tick || ctx.dirty || now - lastRead >= cfg.tickWaitMs) {
      fresh = true;
    }
    if (tick) {
      // ticks since the last one by the game's ledger, never by our reads: the engine stores a cycle each 200 ms, a tick takes
      // 30 of them 4 s or more after the last, and getBonusTime reads the store: above 0 between ordinary ticks (GAME StockMarket.ts:
      // 234-251). So the ticks between two are the time plus the store's fall, over 6 s.
      const storedMs = numberOrZero(callIfPresent(api, "getBonusTime"));
      const bonus = storedMs - (Date.now() - tickedAt); // the store at this tick
      if (ctx.trader) {
        ctx.age += Math.max(1, Math.round((tickedAt - ctx.tickAt + ctx.bonus - bonus) / (TICK_SECONDS * 1000)));
      }
      ctx.bonus = bonus;
      ctx.prevTickAt = ctx.tickAt;
      ctx.tickAt = tickedAt;
      ctx.tick++;
      ctx.page = null; // the page schedule is made by this tick's trader (traderTick)
    }
    if (fresh) {
      ticked = false;
      ctx.dirty = false;
      lastRead = now;
      ctx.last = readBook(api, syms);
    }
    let book = ctx.last;
    if (!book) {
      book = {
        tix: false,
        quotes: {},
        positions: [],
        book: null,
        forecast: null,
        volatility: null,
      };
    }
    // a new install: this reset starts at 0
    if (epoch > 0 && (!ctx.base || ctx.base.epoch !== epoch)) {
      ctx.base = { epoch, total: ctx.realized.total };
    }
    // netPerS: realized this install plus the open book's gain over its age, signed: the capital's return. Held positions count: a pushed long earns before it sells
    let ageS = 0;
    if (epoch > 0) {
      ageS = (now - epoch) / 1000;
    }
    let netPerS = null;
    if (ctx.base && ageS > 0) {
      netPerS = (ctx.realized.total - ctx.base.total + unrealizedGain(book.positions, book.quotes)) / ageS;
    }
    let allRequests = [];
    if (order && Array.isArray(order.requests)) {
      allRequests = order.requests;
    }
    const requests = allRequests.filter(hasKind);
    let sellAll = requests.find((request) => SELL_KINDS.includes(request.kind));
    if (!sellAll) {
      sellAll = null;
    }
    let answers = [];
    if (!sellAll) {
      ctx.liquidationResult = null;
    }
    if (order && book.tix) {
      // the whole book goes before an install: sold every tick a position is left, granted once it is flat; the
      // proceeds add up under the request (the answer carries the whole sale, not the last tick's)
      if (sellAll) {
        let liquidation;
        if (book.positions.length) {
          liquidation = liquidateBook(
            api,
            kit,
            ctx,
            syms,
            sellAll.kind,
          );
        } else {
          liquidation = {
            ok: true,
            proceeds: 0,
            closed: [],
            left: [],
          };
        }
        if (liquidation.closed.length) {
          let result = "left";
          if (liquidation.ok) {
            result = "sold";
          }
          kit.decide("liquidate", result, { closed: liquidation.closed.length, left: liquidation.left.length });
        }
        let proceedsBefore = 0;
        if (ctx.liquidationResult && ctx.liquidationResult.proceeds) {
          proceedsBefore = ctx.liquidationResult.proceeds;
        }
        ctx.liquidationResult = { ok: liquidation.ok, proceeds: proceedsBefore + liquidation.proceeds, left: liquidation.left };
        if (liquidation.ok) {
          ctx.liquidated = true;
        }
      }
      let flat = false;
      if (ctx.liquidationResult && ctx.liquidationResult.ok) {
        flat = true;
      }
      function liquidationProceeds() {
        if (ctx.liquidationResult) {
          return ctx.liquidationResult.proceeds;
        }
        return 0;
      }
      function answerLiquidate() {
        const amount = liquidationProceeds();
        let why;
        if (flat) {
          why = "sold";
        } else if (ctx.liquidationResult) {
          const leftList = ctx.liquidationResult.left.map((item) => `${item.stockSymbol}:${item.why}`).join(",");
          why = `left=${leftList}`;
        } else {
          why = "left=?";
        }
        return { granted: flat, amount, why };
      }
      function answerLastCall() {
        const amount = liquidationProceeds();
        let why = "selling";
        if (flat) {
          why = "sold";
        }
        return { granted: flat, amount, why };
      }
      const handlers = {
        money: (request) => {
          return answerMoney(
            api,
            kit,
            ctx,
            request,
            book,
            now,
          );
        },
        liquidate: answerLiquidate,
        lastCall: answerLastCall,
      };
      answers = answerRequests(order, handlers);
      // the trades: on a fresh read, under a run order
      if (fresh && !sellAll) {
        const canOpen = order.mode === "run" && !kit.safe;
        const spentBefore = ctx.budgetUse.spent;
        // the brain's cash view less this pass's opens
        function walletCash() {
          if (cash === null) {
            return null;
          }
          return cash - (ctx.budgetUse.spent - spentBefore);
        }
        // the buy cap, cached an install, one read a symbol
        const maxShares = {};
        for (const sym of syms) {
          maxShares[sym] = readMaxShares(
            api,
            ctx,
            sym,
            epoch,
          );
        }
        decided = decideTrades({
          tradeBook: { ...book, maxShares },
          filterBlock: ctx.filterState,
          lobeMemory: ctx.lobeMemory,
          want,
          cashToSpend: money.left,
          budget: money.budget,
          configuration: cfg,
          now,
          canOpen,
          realized: ctx.realized,
        });
        for (const closeOrder of decided.closes) {
          const [ok, why] = closePosition(
            api,
            kit,
            ctx,
            closeOrder,
          );
          let verdict = "close-refused";
          if (ok) {
            verdict = "close";
          }
          const detail = { stockSymbol: closeOrder.stockSymbol, side: closeOrder.side, why: `${closeOrder.why} ${why}`.replace(/\s+/g, "_") };
          kit.decide(`close:${closeOrder.stockSymbol}`, verdict, detail);
        }
        for (const openOrder of decided.opens) {
          const [ok, why, result] = openPosition(
            api,
            kit,
            ctx,
            openOrder,
            walletCash(),
            Math.max(0, money.budget - ctx.budgetUse.spent),
            epoch,
          );
          let verdict = "open-refused";
          if (ok) {
            verdict = "open";
          }
          const detail = {
            stockSymbol: openOrder.stockSymbol,
            side: openOrder.side,
            kind: openOrder.kind,
            why: why.replace(/\s+/g, "_"),
          };
          kit.decide(`open:${openOrder.stockSymbol}`, verdict, detail);
          if (ok && openOrder.kind === "push" && result && result.shares > 0) {
            const lastToastAt = zeroIfFalsy(ctx.actuatorAt);
            if (!(now - lastToastAt < ACTUATOR_GAP_MS)) {
              ctx.actuatorAt = now;
              let direction = "downward";
              if (result.side === "long") {
                direction = "upward";
              }
              showToast(ns, `We actuate ${result.stockSymbol} ${direction}. Thought becomes price.`);
            }
          }
        }
        // the trader trades every market tick, on the book and the budget the push left; a push that waits for the
        // cash holds its opens
        if (tick) {
          let traderBook = book;
          if (ctx.dirty) {
            traderBook = readBook(api, syms);
          }
          const moneyRequest = requests.find((request) => request.kind === "money");
          // a money request not served yet: the trader sells for it now
          let due = null;
          if (moneyRequest && !raisedFor(ctx, moneyRequest, now)) {
            due = moneyRequest;
          }
          let traderMayOpen = false;
          if (canOpen && !decided.reserve) {
            traderMayOpen = true;
          }
          traderTick(api, kit, ctx, {
            tradeBook: traderBook,
            syms,
            want,
            now,
            tickEpoch: epoch,
            cash: Math.max(0, money.budget - ctx.budgetUse.spent),
            wallet: walletCash,
            canOpen: traderMayOpen,
            call: due,
          });
          // the sale just made answers its request in this report; the plain sale sells the rest, on the book the trader left
          function answerMoneyAfterTrade(request) {
            let bookNow = traderBook;
            if (ctx.dirty) {
              bookNow = readBook(api, syms);
            }
            return answerMoney(
              api,
              kit,
              ctx,
              request,
              bookNow,
              now,
              true,
            );
          }
          if (due) {
            answers = answerRequests(order, { ...handlers, money: answerMoneyAfterTrade });
          }
          if (ctx.filterState && ctx.filterState.locked && !ctx.latentSeen) {
            ctx.latentSeen = true;
            showToast(ns, "We see the market's path now. The humans still guess.");
          }
        }
      }
    }
    // a tick that traded re-reads the book, so the report (value, positions, the push's held shares) shows the trades
    if (ctx.dirty) {
      ctx.last = readBook(api, syms);
      ctx.dirty = false;
    }
    let reportBook = ctx.last;
    if (!reportBook) {
      reportBook = book;
    }
    if (order && reportBook.tix) {
      syncStops(
        api,
        kit,
        ctx,
        reportBook,
        want,
        cfg,
      );
    }
    let decision = decided;
    if (!decision) {
      decision = {
        push: null,
        wants: [],
        promote: null,
        why: {},
      };
    }
    // the source the side first opened on
    for (const sym of Object.keys(ctx.lobeMemory.kinds)) {
      if (ctx.lobeMemory.firstKind[sym] === null || ctx.lobeMemory.firstKind[sym] === undefined) {
        ctx.lobeMemory.firstKind[sym] = ctx.lobeMemory.kinds[sym];
      }
    }
    if (decision.push) {
      const pushPlan = decision.push;
      let position = reportBook.positions.find((item) => item.stockSymbol === pushPlan.stockSymbol);
      if (!position) {
        position = {};
      }
      pushPlan.shares = zeroIfFalsy(position[pushPlan.side]);
      pushPlan.value = pushWorth(
        pushPlan.shares,
        pushPlan.side,
        reportBook.quotes[pushPlan.stockSymbol],
        position.shortAvg,
      );
      pushPlan.held = pushPlan.value >= cfg.minOpen; // pushRow's rule, on the book the tick's trades left
    }
    const realized = ctx.realized;
    const worth = positionsWorth(reportBook.positions, reportBook.quotes);
    // net this install: realized alone hides the open book (it can read a gain as a loss); a side pays a commission each way
    let sides = 0;
    for (const position of reportBook.positions) {
      if (position.long > 0) {
        sides++;
      }
      if (position.short > 0) {
        sides++;
      }
    }
    let net = null;
    if (ctx.base) {
      net = Math.round(realized.total - ctx.base.total + unrealizedGain(reportBook.positions, reportBook.quotes) - 2 * COMMISSION * sides);
    }
    let sinceInstall = null;
    if (ctx.base) {
      sinceInstall = Math.round(realized.total - ctx.base.total);
    }
    // the trader's market clock, counted on the game's cycle ledger: a wrong clock shows against the market's start
    let traderAge = null;
    if (ctx.trader) {
      traderAge = ctx.age;
    }
    let pushes = decision.pushes;
    if (!pushes) {
      if (decision.push) {
        pushes = [decision.push];
      } else {
        pushes = [];
      }
    }
    const state = {
      formatVersion: 2,
      tick: ctx.tick,
      at: lastRead,
      netPerS,
      tix: reportBook.tix,
      quotes: reportBook.quotes,
      positions: reportBook.positions,
      forecast: reportBook.forecast,
      realized: {
        push: Math.round(realized.push),
        natural: Math.round(realized.natural),
        filter: Math.round(realized.filter),
        total: Math.round(realized.total),
        sinceInstall,
        net,
      },
      firstKind: ctx.lobeMemory.firstKind, // the Eye's "bought on": the kind record is rewritten at every buy
      age: traderAge,
      book: reportBook.book,
      liquidated: ctx.liquidated,
      filter: ctx.filterState,
      page: ctx.page,
      pageReads: ctx.lobeMemory.pageReads,
      push: decision.push,
      pushes,
      wants: decision.wants,
      promote: decision.promote,
      secondsUp: Math.round((now - ctx.startedAt) / 1000),
    };
    // the report's doing field
    if (kit.doing) {
      let intent = null;
      if (decision.push) {
        intent = `${decision.push.stockSymbol}:${decision.push.side}`;
      }
      kit.doing({
        positions: reportBook.positions.length,
        intent,
        spent: Math.round(ctx.budgetUse.spent),
        safe: kit.safe === true,
      });
    }
    let why = "noTix";
    let value = null;
    let supply = null;
    if (reportBook.tix) {
      let pushNote = "";
      if (decision.push) {
        pushNote = ` push=${decision.push.stockSymbol}`;
      }
      why = `held=${reportBook.positions.length}${pushNote}`;
      value = Math.round(worth);
      supply = { money: { liquidation: Math.round(saleWorth(reportBook, want.stocks)), hoursToLiquidate: 0 } };
    }
    kit.report(state, {
      why,
      spent: Math.round(ctx.budgetUse.spent),
      answers,
      value,
      supply,
      keep: {
        formatVersion: 2,
        key: ctx.budgetUse.key,
        spent: ctx.budgetUse.spent,
        realized: state.realized,
        base: ctx.base,
        lobeMemory: ctx.lobeMemory,
      },
    });
  }
  // a short can lose more than it locked (the price doubles): none stays open while the lobe is down, unless a stop order
  // in the game's book holds it (syncStops)
  const lastBook = ctx.last;
  function hasShortStop(sym) {
    let stopRows = [];
    if (ctx.lobeMemory.orders && ctx.lobeMemory.orders.rows) {
      stopRows = ctx.lobeMemory.orders.rows;
    }
    return stopRows.some((row) => row[0] === sym && row[3] === "S");
  }
  let lastPositions = [];
  if (lastBook && lastBook.tix) {
    lastPositions = lastBook.positions;
  }
  for (const position of lastPositions) {
    if (position.short > 0 && !hasShortStop(position.stockSymbol)) {
      const closeOrder = {
        stockSymbol: position.stockSymbol,
        side: "short",
        shares: "all",
        kind: kindOf(ctx.lobeMemory)(position.stockSymbol, "short"),
        why: "stop",
      };
      closePosition(
        api,
        kit,
        ctx,
        closeOrder,
      );
    }
  }
  kit.bye();
}
