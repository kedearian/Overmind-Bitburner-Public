// lobe/stock/book.js: the stock lobe's maths and readers. Cost maths copy
// StockMarketHelpers.ts:15-108; the book readers go through `api` (the entry binds the names, so a
// bracket read here bills nothing); the plain raise order (a money request the trader could not serve) sells the push last.
// Pure, 0 GB: the lobe imports everything.

import { COMMISSION, saleGain } from "/plan/stock/no4s.js";
import { isFiniteNumber, numberOrZero, valueOrIfFalsy, valueOrIfMissing } from "/core/helpers.js";
export { COMMISSION, saleGain }; // owned by the plan file (the sale maths)
export const TICK_SECONDS = 6; // GAME StockMarket/data/Constants.ts msPerStockUpdate
export const BONUS_TICK_SECONDS = 4; // msPerStockUpdateMin: a tick's length while the game holds stored cycles (bonus time)
export const CYCLE_TICKS = 75; // TicksPerCycle

/** True when the api has a function under `name`. */
function hasFunction(api, name) {
  return typeof api[name] === "function";
}

// ---- cost maths ------------------------------------------------------------------------

/** Realized on a close: what came back minus the basis and the opening commission. */
export function realizedGain(shares, side, avg, quote) {
  return saleGain(
    shares,
    side,
    quote,
    avg,
  ) - shares * avg - COMMISSION;
}

/**
 * bid/ask from two 1-share getSaleGain reads (no getAskPrice/getBidPrice bill): long gives
 * bid - C; short gives 2 x avgShort - ask - C (avgShort 0 with no short held).
 */
export function quoteFromGains(gainLong1, gainShort1, avgShort = 0) {
  if (!isFiniteNumber(gainLong1) || !isFiniteNumber(gainShort1)) {
    return null;
  }
  const bid = gainLong1 + COMMISSION;
  const ask = 2 * valueOrIfFalsy(avgShort, 0) - gainShort1 - COMMISSION;
  return { bid, ask };
}

/** A push measure with no figures, for the reason `why`. */
function noMeasure(why) {
  return { moved: null, walk: null, why };
}

/**
 * The push's measured effect on intent `i`, in first-order forecast points a minute over its window i.measureStart = {at, forecastAtStart:
 * {sym: forecast}} (opened here the first tick the leg is live with a forecast to read):
 * moved = the pushed symbol's side-signed forecast change over the window / the window's minutes (its mean rate); walk =
 * the largest of the unpushed symbols' same mean rates, either way (their drift has no side, Stock.ts:174-239, so the size
 * is the figure). Measured = beyond every stock nobody pushes: with N unpushed symbols a stock like them passes about one
 * read in 2N, where their root mean square (one deviation) passed one in seven. It needs one unpushed symbol with a
 * forecast, else "forecast unread"; a window of no minutes has no rate and reads inside the walk.
 * why "" = measured, the move is beyond the walk; else the named reason it is not. fOf(sym) -> the forecast now, null unread.
 * No second-order figure exists to read (the game shows the forecast, never otlkMagForecast), so nothing sizes by one.
 * The window only grows (a push that stopped working reads measured until the walk catches up); age it if that bites
 */
export function measurePush(intent, live, forecastOf, symbols, pushed, now) {
  if (!(live > 0)) {
    delete intent.measureStart;
    return noMeasure("no live leg");
  }
  if (!isFiniteNumber(forecastOf(intent.stockSymbol))) {
    return noMeasure("forecast unread");
  }
  if (!intent.measureStart || !isFiniteNumber(intent.measureStart.forecastAtStart[intent.stockSymbol])) {
    const readable = [];
    for (const sym of symbols) {
      if (isFiniteNumber(forecastOf(sym))) {
        readable.push(sym);
      }
    }
    const entries = [];
    for (const sym of readable) {
      entries.push([sym, Math.round(forecastOf(sym) * 1e4) / 1e4]);
    }
    intent.measureStart = { at: now, forecastAtStart: Object.fromEntries(entries) };
  }
  const minutes = (now - intent.measureStart.at) / 60000;

  function ratePerMinute(sym) {
    if (minutes > 0) {
      return ((forecastOf(sym) - intent.measureStart.forecastAtStart[sym]) * 100) / minutes;
    }
    return 0;
  }

  const unpushed = [];
  for (const sym of Object.keys(intent.measureStart.forecastAtStart)) {
    if (!pushed.has(sym) && isFiniteNumber(forecastOf(sym))) {
      unpushed.push(sym);
    }
  }
  const others = [];
  for (const sym of unpushed) {
    others.push(ratePerMinute(sym));
  }
  if (!others.length) {
    return noMeasure("forecast unread");
  }
  const sizes = [];
  for (const rate of others) {
    sizes.push(Math.abs(rate));
  }
  const walk = Math.max(...sizes);
  let sign = 1;
  if (intent.side === "short") {
    sign = -1;
  }
  const moved = sign * ratePerMinute(intent.stockSymbol);
  let why = "move inside the walk";
  if (moved > walk) {
    why = "";
  }
  return { moved, walk, why };
}

/** The side the trend wants: past `bar` either way, else `keep` (the dead band stops chatter). */
export function trendSide(edge, keep, bar) {
  if (!isFiniteNumber(edge)) {
    return keep;
  }
  if (edge > bar) {
    return "long";
  }
  if (edge < -bar) {
    return "short";
  }
  return keep;
}

/** The push's side at trend edge `e`: long on `pinLong` (the only earner) unless e < -shortEdge, else past flipEdge. */
export function choosePushSide(side, edge, options) {
  if (options.pinLong) {
    if (isFiniteNumber(edge) && edge < -options.shortEdge) {
      return "short";
    }
    return "long";
  }
  return trendSide(edge, side, options.flipEdge);
}

/** A short push re-arms when its equity, held x (2 avg - ask), buys (1 + rearm) x held shares at the bid. */
export function shortRearmDue(held, avg, quote, rearm) {
  if (!(held > 0) || !(avg > 0) || !quote || !(quote.bid > 0) || !(rearm > 0)) {
    return false;
  }
  const canBuy = Math.floor((held * (2 * avg - quote.ask) - COMMISSION) / quote.bid);
  return canBuy >= held * (1 + rearm);
}

/** The push intent we hold, as a list: one or none. */
export function pushIntents(mem) {
  if (mem.intent && mem.intent.stockSymbol) {
    return [mem.intent];
  }
  return [];
}

/**
 * What the held sides sell for now: longs at the bid, shorts at 2 x avg - ask. 0 with no quotes. With `move` ({sym: a
 * fraction}) each side is priced that move against it, and `fee` comes off each side's sale.
 */
export function positionsWorth(positions, quotes, move = {}, fee = 0) {
  if (!Array.isArray(positions) || !quotes) {
    return 0;
  }
  let sum = 0;
  for (const position of positions) {
    const quote = quotes[position.stockSymbol];
    const moveAgainst = valueOrIfFalsy(Number(move[position.stockSymbol]), 0);
    if (!quote) {
      continue;
    }
    if (position.long > 0 && quote.bid > 0) {
      sum += Math.max(0, position.long * quote.bid * (1 - moveAgainst) - fee);
    }
    if (position.short > 0 && position.shortAvg > 0 && quote.ask > 0) {
      sum += Math.max(0, position.short * (2 * position.shortAvg - quote.ask * (1 + moveAgainst)) - fee);
    }
  }
  return sum;
}

/** One tick's largest move on `sym`: the 4S volatility, else the middle of the start row's mv, else 0. */
function worstMoveOf(book, stocks, sym) {
  if (book.volatility) {
    return book.volatility[sym];
  }
  const stockInfo = valueOrIfFalsy(stocks[sym], {});
  if (Array.isArray(stockInfo.mv)) {
    return (stocks[sym].mv[0] + stocks[sym].mv[1]) / 200;
  }
  return 0;
}

/**
 * What the book `b` sells for a tick from now at the worst: each side one largest tick move against it (4S volatility,
 * else the middle of the start row's mv in `stocks`), less a commission a side.
 */
export function saleWorth(book, stocks = {}) {
  const entries = [];
  for (const sym of Object.keys(valueOrIfFalsy(book.quotes, {}))) {
    entries.push([sym, worstMoveOf(book, stocks, sym)]);
  }
  const moves = Object.fromEntries(entries);
  return positionsWorth(
    book.positions,
    book.quotes,
    moves,
    COMMISSION,
  );
}

/** The open sides' gain over what they cost (longs at the bid, shorts at the ask), before the sale's commission. */
export function unrealizedGain(positions, quotes) {
  let sum = 0;
  let list = [];
  if (Array.isArray(positions) && quotes) {
    list = positions;
  }
  for (const position of list) {
    const quote = quotes[position.stockSymbol];
    if (!quote) {
      continue;
    }
    if (position.long > 0 && quote.bid > 0 && position.longAvg > 0) {
      sum += position.long * (quote.bid - position.longAvg);
    }
    if (position.short > 0 && quote.ask > 0 && position.shortAvg > 0) {
      sum += position.short * (position.shortAvg - quote.ask);
    }
  }
  return sum;
}

/** What a push position sells for (saleGain, the law of readBook's book), never under 0: a push row's value, held at minOpen or more. */
export function pushWorth(shares, side, quote, shortAvg) {
  if (!quote) {
    return 0;
  }
  const gain = saleGain(
    shares,
    side,
    quote,
    shortAvg,
    0,
  );
  return Math.max(0, gain);
}

/** The held sides as raise rows: [{sym, side, kind, value, price, perTick}]. price = what one share sells for (saleGain, the law of readBook's book). */
export function heldRows(positions, quotes, forecast, kindOf) {
  const rows = [];
  for (const position of valueOrIfFalsy(positions, [])) {
    if (!quotes) {
      continue;
    }
    const quote = quotes[position.stockSymbol];
    if (!quote) {
      continue;
    }
    for (const side of ["long", "short"]) {
      const shares = numberOrZero(position[side]);
      let sidePrice = quote.ask;
      if (side === "long") {
        sidePrice = quote.bid;
      }
      if (!(shares > 0) || !(sidePrice > 0)) {
        continue;
      }
      const oneShare = saleGain(
        1,
        side,
        quote,
        position.shortAvg,
        0,
      );
      const price = Math.max(0, oneShare);
      let forecastNow = forecast;
      if (forecast) {
        forecastNow = Number(forecast[position.stockSymbol]);
      }
      const kind = kindOf(position.stockSymbol, side);
      let perTick = 0;
      if (isFiniteNumber(forecastNow)) {
        perTick = Math.abs(forecastNow - 0.5);
      }
      rows.push({
        stockSymbol: position.stockSymbol,
        side,
        kind,
        value: shares * price,
        price,
        perTick,
      });
    }
  }
  return rows;
}

/** Sort order for a raise: non-push rows before the push, then the slowest earners first. */
function pushLastThenSlowest(first, second) {
  const pushOrder = Number(first.kind === "push") - Number(second.kind === "push");
  if (pushOrder) {
    return pushOrder;
  }
  return valueOrIfFalsy(first.perTick, 0) - valueOrIfFalsy(second.perTick, 0);
}

/**
 * Sell for a cash gap, for a money request the trader could not serve (core.js answerMoney): the push last, slowest earners first.
 * Each sale nets its value less the commission, so it sells the gap plus the fee. A position worth no more than the fee costs cash to sell and stays.
 */
export function cashRaisePlan(gap, positions) {
  let left = Math.max(0, numberOrZero(gap));
  const sellOrder = [...positions];
  sellOrder.sort(pushLastThenSlowest);
  const sales = [];
  for (const position of sellOrder) {
    if (!(left > 0)) {
      break;
    }
    if (!(position.value > COMMISSION)) {
      continue;
    }
    const need = (left + COMMISSION) * 1.02;
    let whole = false;
    if (position.value <= need || !(position.price > 0)) {
      whole = true;
    }
    let shares = "all";
    if (!whole) {
      shares = Math.ceil(need / position.price);
    }
    sales.push({
      stockSymbol: position.stockSymbol,
      side: position.side,
      shares,
      kind: position.kind,
    });
    let soldFor = position.value;
    if (!whole) {
      soldFor = shares * position.price;
    }
    left -= soldFor - COMMISSION;
  }
  return sales;
}

/** The measure key of a held side's kind: push, filter, or natural (a gift counts as natural). */
export function kindKey(kind) {
  if (kind === "push" || kind === "filter") {
    return kind;
  }
  return "natural";
}

/** Each kind's return a dollar-hour {push, filter, natural}: realized plus open gain over the dollar-hours `held`; null under minDh. */
export function kindReturns(realized, held, positions, quotes, kindOf, minDh) {
  const gain = { push: 0, filter: 0, natural: 0 };
  for (const position of valueOrIfFalsy(positions, [])) {
    if (!quotes) {
      continue;
    }
    const quote = quotes[position.stockSymbol];
    if (!quote) {
      continue;
    }
    if (position.long > 0 && position.longAvg > 0 && quote.bid > 0) {
      const key = kindKey(kindOf(position.stockSymbol, "long"));
      gain[key] += position.long * (quote.bid - position.longAvg);
    }
    if (position.short > 0 && position.shortAvg > 0 && quote.ask > 0) {
      const key = kindKey(kindOf(position.stockSymbol, "short"));
      gain[key] += position.short * (position.shortAvg - quote.ask);
    }
  }
  const realizedByKind = valueOrIfFalsy(realized, {});
  const heldByKind = valueOrIfFalsy(held, {});
  const returns = {};
  for (const key of Object.keys(gain)) {
    let rate = null;
    if (heldByKind[key] > 0 && heldByKind[key] >= minDh) {
      rate = (numberOrZero(realizedByKind[key]) + gain[key]) / heldByKind[key];
    }
    returns[key] = rate;
  }
  return returns;
}

/**
 * The dark net promote target. Promote multiplies the move size, and a bigger move pays only on a
 * known direction: with 4S (`forecast`) every holding, a push too, ranks by value x |forecast - 0.5| x its base mv
 * (`stocks` {sym: {mv}}, the metadata mid: 4S volatility carries the promote's own lift); else the biggest by value, a
 * push like any holding (the book's pick, kindReturns, decides how much of it the push holds). The lift builds over cycles
 * (x0.4 decay a cycle), so a target `prev` {stockSymbol, at} still held stands PROMOTE_HOLD_MS unless the best holds twice its
 * value; nothing under `minOpen`.
 */
export const PROMOTE_HOLD_MS = 2 * CYCLE_TICKS * TICK_SECONDS * 1000;
export function pickPromoteTarget(held, forecast = null, prev = null, now = 0, minOpen = 0, stocks = null) {
  function edgeOf(holding) {
    if (forecast && isFiniteNumber(forecast[holding.stockSymbol])) {
      return Math.abs(forecast[holding.stockSymbol] - 0.5);
    }
    return null;
  }

  function baseMoveOf(holding) {
    if (!stocks || !stocks[holding.stockSymbol]) {
      return 1;
    }
    const range = stocks[holding.stockSymbol].mv;
    if (Array.isArray(range) && isFiniteNumber(range[0] + range[range.length - 1])) {
      return (range[0] + range[range.length - 1]) / 2;
    }
    return 1;
  }

  function scoreOf(holding) {
    if (!forecast) {
      return holding.value;
    }
    const edge = valueOrIfMissing(edgeOf(holding), 0);
    return holding.value * edge * baseMoveOf(holding);
  }

  const live = [];
  for (const holding of held) {
    if (holding.value > 0 && holding.value >= minOpen) {
      live.push(holding);
    }
  }
  let kept = null;
  if (prev && now - prev.at < PROMOTE_HOLD_MS) {
    kept = live.find((holding) => holding.stockSymbol === prev.stockSymbol);
  }
  let best = null;
  for (const holding of live) {
    if (!best) {
      best = holding;
    } else if (scoreOf(holding) > scoreOf(best)) {
      best = holding;
    } else if (scoreOf(holding) === scoreOf(best) && holding.value > best.value) {
      best = holding;
    }
  }
  if (best && kept && kept.value * 2 >= best.value) {
    best = kept;
  }
  if (!best) {
    return null;
  }
  const why = { value: Math.round(best.value), kind: best.kind };
  if (forecast) {
    why.edge = edgeOf(best);
  }
  return { stockSymbol: best.stockSymbol, why };
}

/**
 * 4S volatility includes the dark net mult (NetscriptFunctions/StockMarket.ts:234), so the lift is the current
 * 4S volatility over the one read when this target was chosen. null unknown (no 4S or another target).
 */
export function promoteBoost(sym, volatility, base) {
  let current = volatility;
  if (volatility) {
    current = volatility[sym];
  }
  if (isFiniteNumber(current) && base && base.stockSymbol === sym && base.volatilityAtStart > 0) {
    return Math.round((current / base.volatilityAtStart) * 100) / 100;
  }
  return null;
}

// ---- readers (through the entry's api) --------------------------------------------------

/** api[name](...a), undefined when the shim lacks it or the game throws (no TIX, no 4S). */
export function callIfPresent(api, name, ...args) {
  if (!hasFunction(api, name)) {
    return undefined;
  }
  try {
    return api[name](...args);
  } catch {
    return undefined;
  }
}

/** One symbol: position and quote, or null without TIX. A side goes as api.PositionType's value (ns.enums, set by runStock). */
export function readSymbol(api, sym) {
  const position = callIfPresent(api, "getPosition", sym);
  if (!Array.isArray(position)) {
    return null;
  }
  const positionType = api.PositionType;
  const longGain = callIfPresent(
    api,
    "getSaleGain",
    sym,
    1,
    positionType.Long,
  );
  const shortGain = callIfPresent(
    api,
    "getSaleGain",
    sym,
    1,
    positionType.Short,
  );
  const quote = quoteFromGains(longGain, shortGain, position[3]);
  return {
    stockSymbol: sym,
    long: position[0],
    longAvg: position[1],
    short: position[2],
    shortAvg: position[3],
    priceQuote: quote,
  };
}

/** The whole book: quotes, held positions, book value, 4S readings (null without the 4S shim). */
export function readBook(api, syms) {
  const quotes = {};
  const positions = [];
  let bookValue = 0;
  let tix = false;
  for (const sym of syms) {
    const reading = readSymbol(api, sym);
    if (!reading) {
      continue;
    }
    tix = true;
    if (reading.priceQuote) {
      quotes[sym] = { bid: reading.priceQuote.bid, ask: reading.priceQuote.ask };
    }
    if (reading.long > 0 || reading.short > 0) {
      positions.push({
        stockSymbol: sym,
        long: reading.long,
        longAvg: reading.longAvg,
        short: reading.short,
        shortAvg: reading.shortAvg,
      });
      if (reading.priceQuote && reading.long > 0) {
        bookValue += saleGain(reading.long, "long", reading.priceQuote);
      }
      if (reading.priceQuote && reading.short > 0) {
        bookValue += saleGain(
          reading.short,
          "short",
          reading.priceQuote,
          reading.shortAvg,
        );
      }
    }
  }
  let forecast = null;
  let volatility = null;
  if (tix && hasFunction(api, "getForecast")) {
    forecast = {};
    volatility = {};
    for (const sym of Object.keys(quotes)) {
      const forecastNow = callIfPresent(api, "getForecast", sym);
      const volatilityNow = callIfPresent(api, "getVolatility", sym);
      if (!isFiniteNumber(forecastNow) || !isFiniteNumber(volatilityNow)) {
        forecast = null;
        volatility = null;
        break;
      }
      forecast[sym] = forecastNow;
      volatility[sym] = volatilityNow;
    }
  }
  let book = null;
  if (tix) {
    book = Math.round(bookValue);
  }
  return {
    tix,
    quotes,
    positions,
    book,
    forecast,
    volatility,
  };
}

/**
 * The game's buy cap: long + short + n <= maxShares or the whole buy is refused (BuyingAndSelling.tsx:84).
 * maxShares rides the install's random initPrice (Stock.ts), so it is read once an install, per symbol.
 * null: unknown (no shim), the open goes uncapped.
 */
export function readMaxShares(api, ctx, sym, epoch) {
  if (!ctx.caps || ctx.caps.epoch !== epoch) {
    ctx.caps = { epoch, by: {} };
  }
  if (!(sym in ctx.caps.by)) {
    const maxShares = callIfPresent(api, "getMaxShares", sym);
    let cap = null;
    if (isFiniteNumber(maxShares) && maxShares > 0) {
      cap = maxShares;
    }
    ctx.caps.by[sym] = cap;
  }
  return ctx.caps.by[sym];
}
