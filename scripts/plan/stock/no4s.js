// plan/stock/no4s.js: the sale maths, and the stop, rest and gate rules of the push before the 4S API
// (lobe/stock/trade.js). The trader is plan/stock/trader.js and reads nothing here.
// A stop shuts the side for one cycle; a push opens only when the trader's estimate backs its side.
// The stop: ticks of adverse move on the stock's mv. Pure, 0 GB.
// Sides are "long" / "short" ("L" / "S" also accepted on the gate). The bars (agreeEdge, reopenPauseMs, the stop)
// are the lobe's cfg `r` (lobe/stock-cfg.js DEFAULTS): this file holds no number.

import { numberOrZero } from "/core/helpers.js";

// "S" and "short" are the short side; anything else is long
function sideOf(sideName) {
  if (sideName === "S" || sideName === "short") {
    return "short";
  }
  return "long";
}

/** The stop as a net fraction of cost for a stock moving up to mvPct % a tick. */
export function stopFraction(mvPct, rules) {
  const flat = Math.max(0, numberOrZero(rules.stopLoss));
  const ticks = Math.max(0, numberOrZero(rules.stopTicks));
  const move = Number(mvPct) / 100;
  if (!(ticks > 0) || !(flat > 0) || !(move > 0)) {
    return flat;
  }
  const smallest = Math.max(0, numberOrZero(rules.stopMin));
  return Math.min(flat, Math.max(smallest, ticks * move));
}

export const COMMISSION = 100e3; // StockMarketConstants.StockMarketCommission, per leg (lobe/stock/book.js re-exports it)

/** Cash a sale returns (StockMarketHelpers.ts). Short: the original cost back plus (avg - ask) x shares, less commission. */
export function saleGain(shares, side, quote, avgShort = 0, commission = COMMISSION) {
  if (side === "short") {
    return shares * avgShort + (avgShort - quote.ask) * shares - commission;
  }
  return shares * quote.bid - commission;
}

/** Net P&L fraction of a held side if closed now: long at bid, short at ask, commissions both legs. */
export function heldFraction(side, shares, avg, quote, commission = COMMISSION) {
  if (!(shares > 0) || !(avg > 0) || !quote) {
    return 0;
  }
  const basis = shares * avg + commission;
  return (saleGain(
    shares,
    sideOf(side),
    quote,
    avg,
    commission,
  ) - basis) / basis;
}

/**
 * Whether the push may open on `side`. Not while the side rests: stopped out on it within reopenPauseMs. Else only when the
 * trader's edge backs the side by more than agreeEdge. edge = forecast - 0.5 (the trader's: (2p - 1) x otlkMag / 100).
 * -> {ok, why}.
 */
export function entryGateWithout4S({ side, edge = null, stoppedAt = null, now = 0, gateRules: rules }) {
  const since = Number(now) - Number(stoppedAt);
  if (rules.reopenPauseMs > 0 && stoppedAt != null && Number.isFinite(since) && since >= 0 && since < rules.reopenPauseMs) {
    const secondsLeft = Math.ceil((rules.reopenPauseMs - since) / 1000);
    return { ok: false, why: `restop=${secondsLeft}s` };
  }
  let edgeValue = NaN;
  if (edge != null) {
    edgeValue = Number(edge);
  }
  const bar = Math.max(0, numberOrZero(rules.agreeEdge));
  let agrees = false;
  if (Number.isFinite(edgeValue)) {
    if (sideOf(side) === "long") {
      agrees = edgeValue > bar;
    } else {
      agrees = edgeValue < -bar;
    }
  }
  if (agrees) {
    return { ok: true, why: "" };
  }
  let edgeText = "none";
  if (Number.isFinite(edgeValue)) {
    edgeText = edgeValue.toFixed(3);
  }
  return { ok: false, why: `agree=${edgeText}<=${bar}` };
}

/** Mark a stop on `side` (rested map {sym: {at, side}}), pruning marks past an hour. */
export function recordStop(rested, sym, at, side) {
  for (const [restedSym, record] of Object.entries(rested)) {
    if (!(at - restTime(record) < 3600e3)) {
      delete rested[restedSym];
    }
  }
  if (side) {
    rested[sym] = { at: at, side: sideOf(side) };
  } else {
    rested[sym] = at;
  }
  return rested;
}

// a rest record is {at, side} or a bare stop time
function restTime(record) {
  if (record && typeof record === "object") {
    return Number(record.at);
  }
  return Number(record);
}

/**
 * The stop on a push side whose leg is live and measured working inside pushStallMs (intent.movedAt, trade.js): pushStopWide at
 * least. The push's edge is the forecast it builds and the price lags it by minutes, so a normal stop sells the push
 * before it wins, and the reopen buys the loss in again.
 */
export function pushStop(stop, leg, intent, now, rules) {
  let live = false;
  if (intent && leg && Number(leg.live) > 0) {
    let movedAt = Number(intent.movedAt);
    if (!movedAt) {
      movedAt = -Infinity;
    }
    live = now - movedAt < rules.pushStallMs;
  }
  if (live) {
    return Math.max(stop, numberOrZero(rules.pushStopWide));
  }
  return stop;
}

/**
 * Take profit on a pump: the push side `i` tracks its best mid since its last open (`openAt`), and once that best is
 * pushTrailArm past cost the stop trails it pushTrailFraction back. A pump is a loan from the cycle: at the next flip
 * (StockMarket.ts:228-232, 45% a cycle) the price walks back as fast as it came, and the
 * cost-based wide stop would not fire.
 * -> {why} (why "" holds) | null unarmed.
 */
export function pushTake(intent, side, avg, quote, openAt, rules) {
  let midPrice = NaN;
  if (quote) {
    midPrice = (quote.bid + quote.ask) / 2;
  }
  const isLong = sideOf(side) === "long";
  if (!intent || !(avg > 0) || !(midPrice > 0) || !(rules.pushTrailFraction > 0)) {
    return null;
  }
  let newPeak = false;
  if (!intent.peak) {
    newPeak = true;
  } else if (intent.peak.at !== openAt) {
    newPeak = true;
  } else if (intent.peak.side !== side) {
    newPeak = true;
  } else if (isLong) {
    newPeak = midPrice > intent.peak.peakPrice;
  } else {
    newPeak = midPrice < intent.peak.peakPrice;
  }
  if (newPeak) {
    intent.peak = { peakPrice: midPrice, at: openAt, side: side };
  }
  // the price as a gain ratio on our side
  function favour(price) {
    if (isLong) {
      return price / avg;
    }
    return avg / price;
  }
  if (!(favour(intent.peak.peakPrice) >= 1 + rules.pushTrailArm)) {
    return null;
  }
  let trailPrice;
  if (isLong) {
    trailPrice = intent.peak.peakPrice * (1 - rules.pushTrailFraction);
  } else {
    trailPrice = intent.peak.peakPrice * (1 + rules.pushTrailFraction);
  }
  let hitTrail;
  if (isLong) {
    hitTrail = midPrice <= trailPrice;
  } else {
    hitTrail = midPrice >= trailPrice;
  }
  let why = "";
  if (hitTrail) {
    why = `take=${favour(midPrice).toFixed(2)}/${favour(intent.peak.peakPrice).toFixed(2)}`;
  }
  return { why: why };
}

/** A push stop on `side`: the side rests pushRestMs and its push measure starts over. */
export function notePushStop(mem, sym, at, side) {
  recordStop(
    mem.rested,
    sym,
    at,
    side,
  );
  const intent = mem.intent;
  if (intent && intent.stockSymbol === sym && intent.side === sideOf(side)) {
    delete intent.movedAt;
    delete intent.measureStart;
    intent.since = at;
  }
}

/** A push side stopped inside pushRestMs: no reopen. */
export function pushIsResting(rested, sym, side, now, rules) {
  const stoppedAt = stopTimeFor(rested, sym, side);
  if (stoppedAt === null) {
    return false;
  }
  return now - stoppedAt < rules.pushRestMs;
}
/** The stop time that shuts `sym` on `side`, or null. A bare number shuts both sides. */
export function stopTimeFor(rested, sym, side) {
  let record = null;
  if (rested) {
    record = rested[sym];
  }
  if (record == null) {
    return null;
  }
  if (typeof record === "object" && record.side && side && record.side !== sideOf(side)) {
    return null;
  }
  const stoppedAt = restTime(record);
  if (Number.isFinite(stoppedAt)) {
    return stoppedAt;
  }
  return null;
}

/** The push symbol: the prior, else the widest mv among the pushable, not resting from a stop. */
export function pickPushSymbol(stocks, pushable, cfg, rested, now) {
  function canPush(sym) {
    const stoppedAt = stopTimeFor(rested, sym, "long");
    if (!stocks[sym]) {
      return false;
    }
    if (stoppedAt !== null && now - stoppedAt < cfg.reopenPauseMs) {
      return false;
    }
    return true;
  }
  let candidates = [];
  if (pushable) {
    candidates = pushable.filter(canPush);
  }
  if (candidates.includes(cfg.pushFirstSymbol)) {
    return { stockSymbol: cfg.pushFirstSymbol, why: "prior" };
  }
  // the middle of the stock's [lo, hi] move range, 0 when unknown
  function averageMove(sym) {
    const stock = stocks[sym];
    let range;
    if (stock) {
      range = stock.mv;
    }
    if (Array.isArray(range)) {
      return (range[0] + range[1]) / 2;
    }
    return 0;
  }
  candidates.sort((first, second) => averageMove(second) - averageMove(first));
  const widest = candidates[0];
  if (widest) {
    return { stockSymbol: widest, why: "widestMv" };
  }
  return null;
}
