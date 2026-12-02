// lobe/stock/trade.js: the push before the 4S API, one market tick at a time (Actuator: which symbol, which side, the
// flip past flipEdge, the short re-arm, the stop and the trail on its side), and the dark net promote target.
// Every other side is the trader's (plan/stock/trader.js, run by core.js), with the API or without: no rule here opens,
// stops or closes one. With the API this lobe has no push rule: the trader trades a pushed forecast as any stock, and the
// brain says pushOn false (it flags HGW's legs from the forecast itself, brain/orders.js marketPush).
// The brain sends facts, never picks: want.node {onlyEarner, canShort, pushOn}, want.pushable (symbols on a rooted
// server inside our level), want.legsBy (HGW's live legs for our push; what the push moved is measured here, book.js
// measurePush), want.stocks {sym: {sharesPerMoveMin, mv}}.
// Memory (`mem`: intent, kinds, firstKind, rested, stalledAt, promoteBase, promotedAt, held dollar-hours by kind, the stop book's
// orders) rides the lobe's keep, so a restart keeps pushing the same side. Pure, 0 GB.
// Gotcha: a side with no kind on record is a gift only under minOpen (a dark net cache deals a few
// shares).

import { entryGateWithout4S, stopFraction, heldFraction, recordStop, stopTimeFor, pickPushSymbol, pushStop, pushTake, notePushStop, pushIsResting } from "/plan/stock/no4s.js";
import { COMMISSION, TICK_SECONDS, CYCLE_TICKS, kindKey, kindReturns, trendSide, choosePushSide, shortRearmDue, measurePush, pushIntents, pushWorth, heldRows, pickPromoteTarget, promoteBoost } from "/lobe/stock/book.js";
import { isFiniteNumber, numberOrZero, valueOrIfFalsy, valueOrIfMissing } from "/core/helpers.js";

const PROMO_MAX = 4; // GAME DarkNet/effects/effects.ts:218-222: a promotion multiplies a stock's volatility up to this

/** The number rounded to three places, or null when it is not finite. */
function roundTo3(value) {
  if (isFiniteNumber(value)) {
    return Math.round(value * 1e3) / 1e3;
  }
  return null;
}

/** The lobe's memory, normalised from keep (missing = a fresh install). */
export function newTradeMemory(keep) {
  let saved = {};
  if (keep && typeof keep === "object") {
    saved = keep;
  }
  return {
    intent: valueOrIfFalsy(saved.intent, null),
    kinds: { ...valueOrIfFalsy(saved.kinds, {}) },
    openAt: { ...valueOrIfFalsy(saved.openAt, {}) },
    rested: { ...valueOrIfFalsy(saved.rested, {}) },
    promoteBase: valueOrIfFalsy(saved.promoteBase, null),
    promotePick: valueOrIfFalsy(saved.promotePick, null),
    promotedAt: { ...valueOrIfFalsy(saved.promotedAt, {}) },
    pushBook: valueOrIfFalsy(saved.pushBook, null),
    held: {
      push: 0,
      filter: 0,
      natural: 0,
      ...valueOrIfFalsy(saved.held, {}),
    },
    heldAt: valueOrIfMissing(saved.heldAt, null),
    firstKind: { ...valueOrIfFalsy(saved.firstKind, {}) },
    pageReads: valueOrIfFalsy(saved.pageReads, null),
    orders: valueOrIfFalsy(saved.orders, null),
    stalledAt: valueOrIfMissing(saved.stalledAt, null),
  };
}

/**
 * decideTrades(x) -> {opens[{stockSymbol, side, shares, to, kind}], closes[{stockSymbol, side, shares, kind, why}],
 * push {stockSymbol, side, since, held, ready} | null, pushes (that row, or none),
 * wants[], promote, reserve (the cash waits for the push), why}.
 * x = {tradeBook (readBook), filterBlock (the trader's block, core.js filterBlock), lobeMemory, want, cashToSpend (budget left), budget, configuration, now, canOpen, realized (by kind)}.
 * Kinds: push, the trader's (natural on the API, filter on prices), gift (never opened by us; held, liquidate sells).
 */
export function decideTrades(input) {
  const book = input.tradeBook;
  const filterBlock = input.filterBlock;
  const mem = input.lobeMemory;
  const config = input.configuration;
  const now = input.now;
  const want = valueOrIfFalsy(input.want, {});
  const node = valueOrIfFalsy(want.node, {});
  const stocks = valueOrIfFalsy(want.stocks, {});
  // the trader's kind: natural on the API source, filter on prices
  let ours = "filter";
  if (book.forecast) {
    ours = "natural";
  }
  const onlyEarner = node.onlyEarner === true;
  const canShort = node.canShort === true;
  const quotes = valueOrIfFalsy(book.quotes, {});
  const pending = !input.canOpen;
  const why = { pending };
  const positionBySym = new Map();
  for (const position of valueOrIfFalsy(book.positions, [])) {
    positionBySym.set(position.stockSymbol, position);
  }

  /** The shares held on `side` of `sym`, 0 with none. */
  function sharesHeld(sym, side) {
    const position = valueOrIfFalsy(positionBySym.get(sym), {});
    return valueOrIfFalsy(position[side], 0);
  }

  // the game's buy cap (long + short <= maxShares, BuyingAndSelling.tsx:84): room left on a symbol, Infinity unknown
  function capRoom(sym) {
    const position = valueOrIfFalsy(positionBySym.get(sym), {});
    let cap = book.maxShares;
    if (book.maxShares) {
      cap = book.maxShares[sym];
    }
    if (cap > 0) {
      return Math.max(0, cap - valueOrIfFalsy(position.long, 0) - valueOrIfFalsy(position.short, 0));
    }
    return Infinity;
  }

  function heldValue(sym, side) {
    const position = positionBySym.get(sym);
    const quote = quotes[sym];
    if (!position || !quote) {
      return 0;
    }
    let price = quote.ask;
    if (side === "long") {
      price = quote.bid;
    }
    return valueOrIfFalsy(position[side], 0) * price;
  }

  function kindOf(sym, side) {
    for (const intent of pushIntents(mem)) {
      if (intent.stockSymbol === sym && intent.side === side) {
        return "push";
      }
    }
    if (mem.kinds[sym]) {
      return mem.kinds[sym];
    }
    if (heldValue(sym, side) >= config.minOpen) {
      return ours;
    }
    return "gift";
  }

  function rowOf(sym) {
    if (filterBlock && filterBlock.rows[sym]) {
      return filterBlock.rows[sym];
    }
    return null;
  }

  const opens = [];
  const closes = [];
  const wants = [];
  // a push intent exists only while the push is on: once the brain says off (want.node.pushOn false: outside the
  // only-earner node, and with the 4S API) the lobe holds none. A kept pick is stale by the time the push is back (the
  // lobe picks anew), and a side it held is the trader's from here. An order with no node facts states nothing: the
  // intent stands
  if (node.pushOn === false) {
    for (const intent of pushIntents(mem)) {
      if (mem.kinds[intent.stockSymbol] === "push") {
        mem.kinds[intent.stockSymbol] = ours;
      }
    }
    mem.intent = null;
  }

  function closing(sym, side) {
    return closes.some((row) => row.stockSymbol === sym && row.side === side);
  }

  function touched(sym) {
    if (closes.some((row) => row.stockSymbol === sym)) {
      return true;
    }
    return opens.some((row) => row.stockSymbol === sym);
  }

  function close(sym, side, kind, reason) {
    closes.push({
      stockSymbol: sym,
      side,
      shares: "all",
      kind,
      why: reason,
    });
  }

  let avail = Math.max(0, valueOrIfFalsy(input.cashToSpend, 0));

  function open(sym, side, shares, to, kind, price) {
    opens.push({
      stockSymbol: sym,
      side,
      shares,
      targetShares: to,
      kind,
    });
    avail -= shares * price + COMMISSION;
    mem.kinds[sym] = kind;
    mem.openAt[sym] = now; // a fresh side is held pushHoldMs before the push may take its book
  }

  // the stop on the push side (gifts are held; the trader's sides have no stop). Its mv (percent) is the metadata's
  // middle: nothing reads the move of a stock promoted inside promotedStopMs, so its stop takes the promotion at its most
  // Promoted: the dark net lobe says its drones land calls on it (want.promoted), not that we named it
  if (want.promoted) {
    mem.promotedAt[want.promoted] = now;
  }

  function metaMv(sym) {
    if (stocks[sym] && Array.isArray(stocks[sym].mv)) {
      return (stocks[sym].mv[0] + stocks[sym].mv[1]) / 2;
    }
    return NaN;
  }

  function promoted(sym) {
    return now - valueOrIfMissing(mem.promotedAt[sym], -Infinity) < config.promotedStopMs;
  }

  function stopMv(sym) {
    const middle = metaMv(sym);
    let factor = 1;
    if (promoted(sym)) {
      factor = PROMO_MAX;
    }
    return middle * factor;
  }

  // HGW's live legs on a push
  function legOf(sym) {
    if (want.legsBy && want.legsBy[sym]) {
      return want.legsBy[sym];
    }
    return null;
  }

  for (const intent of pushIntents(mem)) {
    const position = positionBySym.get(intent.stockSymbol);
    const side = intent.side;
    if (!position || !(position[side] > 0) || !quotes[intent.stockSymbol]) {
      continue;
    }
    let avg = position.shortAvg;
    if (side === "long") {
      avg = position.longAvg;
    }
    const frac = heldFraction(
      side,
      position[side],
      avg,
      quotes[intent.stockSymbol],
      COMMISSION,
    );
    const stop = pushStop(
      stopFraction(stopMv(intent.stockSymbol), config),
      legOf(intent.stockSymbol),
      intent,
      now,
      config,
    );
    // a pumped push trails its peak (pushTake); its sale rests the side like a stop
    const take = pushTake(
      intent,
      side,
      avg,
      quotes[intent.stockSymbol],
      mem.openAt[intent.stockSymbol],
      config,
    );
    let taken = false;
    if (take && take.why) {
      taken = true;
    }
    if ((stop > 0 && frac <= -stop) || taken) {
      let reason = "";
      if (taken) {
        reason = take.why;
      } else {
        reason = `stop=${frac.toFixed(3)}<${-Number(stop.toFixed(3))}`;
      }
      close(
        intent.stockSymbol,
        side,
        "push",
        reason,
      );
      if (taken) {
        recordStop(
          mem.rested,
          intent.stockSymbol,
          now,
          side,
        );
      } else {
        // the cycle flipped under it: the side rests
        notePushStop(
          mem,
          intent.stockSymbol,
          now,
          side,
        );
      }
    }
  }

  // the push: the trend's edge on a symbol is the trader's (its filter block); null unknown
  function trendEdge(sym) {
    const row = valueOrIfFalsy(rowOf(sym), {});
    return valueOrIfMissing(row.edge, null);
  }

  // a new push's side: the trader's edge past flipEdge, long where the node has no shorts
  function sideOf(sym) {
    if (!canShort) {
      return "long";
    }
    return trendSide(trendEdge(sym), "long", config.flipEdge);
  }

  const stalledAt = valueOrIfMissing(mem.stalledAt, -Infinity);
  if (node.pushOn === true && input.canOpen && !mem.intent && !(now - stalledAt < config.pushRestMs)) {
    const pick = pickPushSymbol(
      stocks,
      want.pushable,
      config,
      mem.rested,
      now,
    );
    if (pick) {
      mem.intent = { stockSymbol: pick.stockSymbol, side: sideOf(pick.stockSymbol), since: now };
      why.pick = `${pick.stockSymbol}:${pick.why}`;
    }
  }
  const pushIntent = mem.intent;
  // wobble: the push rides the trend. On the only earner it pushes long (a grow wave moves the whole money pool to the
  // 1 point/min cap, and a small edge is noise against it) unless the edge is under -pushShortEdge. A turn closes the
  // held side; the new side opens next tick on the proceeds
  // No hysteresis at -pushShortEdge; add a band if the side chatters there
  if (pushIntent && canShort && input.canOpen) {
    const edge = trendEdge(pushIntent.stockSymbol);
    const turnOptions = { pinLong: onlyEarner, flipEdge: config.flipEdge, shortEdge: config.pushShortEdge };
    const to = choosePushSide(pushIntent.side, edge, turnOptions);
    if (to !== pushIntent.side) {
      const was = pushIntent.side;
      if (sharesHeld(pushIntent.stockSymbol, was) > 0 && !closing(pushIntent.stockSymbol, was)) {
        let edgeText = "?";
        if (isFiniteNumber(edge)) {
          edgeText = edge.toFixed(3);
        }
        close(
          pushIntent.stockSymbol,
          was,
          "push",
          `flip=${edgeText}`,
        );
      }
      pushIntent.side = to;
      pushIntent.since = now;
      delete pushIntent.measureStart; // the measure starts over on the new side
      why.flip = `${pushIntent.stockSymbol}:${was}>${to}`;
    }
  }
  // one owner a position: the push's symbol is the push's (the trader does not see it, core.js traderTick), so a side held
  // there against the push, opened before the push took the symbol, is sold as the push's old side is on a turn
  if (pushIntent) {
    let other = "long";
    if (pushIntent.side === "long") {
      other = "short";
    }
    if (sharesHeld(pushIntent.stockSymbol, other) > 0 && kindOf(pushIntent.stockSymbol, other) !== "gift" && !closing(pushIntent.stockSymbol, other)) {
      close(
        pushIntent.stockSymbol,
        other,
        kindOf(pushIntent.stockSymbol, other),
        "push",
      );
    }
  }

  // the push opens on its own measured move (measurePush: the trader's forecast, read each tick)
  function forecastOf(sym) {
    const edge = trendEdge(sym);
    if (isFiniteNumber(edge)) {
      return 0.5 + edge;
    }
    return null;
  }

  let reserve = false; // the cash waits for the push
  // the book follows the push only where the push's measured return a dollar-hour beats the held side's kind (a kind is
  // measured once it held the budget for a market cycle)
  const minDollarHours = Math.max(config.minOpen, valueOrIfFalsy(input.budget, 0)) * (CYCLE_TICKS * TICK_SECONDS) / 3600;
  const rates = kindReturns(
    input.realized,
    mem.held,
    book.positions,
    quotes,
    kindOf,
    minDollarHours,
  );

  function pushBeats(kind) {
    if (kindKey(kind) === "push") {
      return true;
    }
    const key = kindKey(kind);
    if (!isFiniteNumber(rates.push)) {
      return false;
    }
    if (!isFiniteNumber(rates[key])) {
      return false;
    }
    return rates.push > rates[key];
  }

  const rateParts = [];
  for (const [kind, rate] of Object.entries(rates)) {
    let rateText = "?";
    if (isFiniteNumber(rate)) {
      rateText = rate.toFixed(3);
    }
    rateParts.push(`${kind}=${rateText}`);
  }
  why.rates = rateParts.join(",");

  function pushRow() {
    const heldPosition = valueOrIfFalsy(positionBySym.get(pushIntent.stockSymbol), {});
    const heldShares = valueOrIfFalsy(heldPosition[pushIntent.side], 0);
    // booked: the loop below sold the book for this push inside pushHoldMs
    let booked = false;
    const pushBook = mem.pushBook;
    if (pushBook && pushBook.stockSymbol === pushIntent.stockSymbol && pushBook.side === pushIntent.side && now - pushBook.at < config.pushHoldMs) {
      booked = true;
    }
    let ready = false; // the push may open this tick (its gate passed): the brain sends legs ahead of the buy
    const legs = legOf(pushIntent.stockSymbol);
    let live = 0;
    if (legs) {
      live = numberOrZero(legs.live);
    }
    const measure = measurePush(
      pushIntent,
      live,
      forecastOf,
      Object.keys(quotes),
      new Set([pushIntent.stockSymbol]),
      now,
    );
    const measured = measure.why === "";
    if (measured) {
      pushIntent.movedAt = now; // the last tick this push measured working (rides keep)
    }
    // on the only earner the legs run before any buy: the buy waits for their measured move
    let armed = false;
    if (onlyEarner && node.pushOn === true) {
      armed = true;
    }
    if (!pending && quotes[pushIntent.stockSymbol] && stocks[pushIntent.stockSymbol] && !closes.some((row) => row.stockSymbol === pushIntent.stockSymbol)) {
      // a stopped side rests
      const rests = pushIsResting(
        mem.rested,
        pushIntent.stockSymbol,
        pushIntent.side,
        now,
        config,
      );
      const held = heldShares;
      let price = quotes[pushIntent.stockSymbol].bid;
      if (pushIntent.side === "long") {
        price = quotes[pushIntent.stockSymbol].ask;
      }
      const to = Math.floor(Math.min(held + Math.max(0, avail - COMMISSION) / price, held + capRoom(pushIntent.stockSymbol)));
      const add = to - held;
      // the trader must back the push side; a push stop rests the side a cycle
      const row = rowOf(pushIntent.stockSymbol);
      // a live grow push is its own agreement: it drives the forecast up faster than the trader can read it.
      // Not within the hour after a take or stop on the side: the cycle may have flipped at the top, so the reopen
      // needs the trader
      const marked = stopTimeFor(mem.rested, pushIntent.stockSymbol, pushIntent.side);
      let grows = false;
      if (onlyEarner && pushIntent.side === "long" && measured && !(marked !== null && now - marked < 3600e3)) {
        grows = true;
      }
      let gateEdge = null;
      if (grows) {
        gateEdge = 1;
      } else if (row) {
        gateEdge = row.edge;
      }
      const gate = entryGateWithout4S({
        side: pushIntent.side,
        edge: gateEdge,
        stoppedAt: marked,
        now,
        gateRules: config,
      });
      let measureText = "";
      if (measured) {
        measureText = `moved=${measure.moved.toFixed(3)}>walk=${measure.walk.toFixed(3)}`;
      } else {
        measureText = `unmeasured=${measure.why.replace(/ /g, "_")}`;
        if (isFiniteNumber(measure.moved)) {
          measureText = measureText + ` moved=${measure.moved.toFixed(3)} walk=${measure.walk.toFixed(3)}`;
        }
      }
      let gateText = "";
      if (!gate.ok) {
        gateText = ` gate=${gate.why}`;
      }
      let restText = "";
      if (rests) {
        restText = " rest";
      }
      why.push = `${pushIntent.stockSymbol} live=${live} ${measureText}${gateText}${restText}`;
      // the intent buys only on the brain's pushOn (an order with no node facts buys nothing)
      if (node.pushOn === true && gate.ok && !rests) {
        ready = true;
      }
      let lastPush = pushIntent.since;
      if (isFiniteNumber(pushIntent.movedAt)) {
        lastPush = pushIntent.movedAt;
      }
      const heldWorth = pushWorth(
        held,
        pushIntent.side,
        quotes[pushIntent.stockSymbol],
        heldPosition.shortAvg,
      );
      if (heldWorth >= config.minOpen && !measured && now - lastPush >= config.pushStallMs) {
        // a stalled push is a plain bet on a 3.5%-a-tick stock: the trader takes the book back
        close(
          pushIntent.stockSymbol,
          pushIntent.side,
          "push",
          "stall",
        );
        recordStop(
          mem.rested,
          pushIntent.stockSymbol,
          now,
          pushIntent.side,
        );
      } else if (!measured && pushIntent.measureStart && now - Math.max(pushIntent.measureStart.at, lastPush) >= config.pushStallMs) {
        // live legs that moved nothing for pushStallMs, nothing held: the intent ends, its symbol is the trader's again, and
        // no push picks a symbol for pushRestMs
        mem.intent = null;
        mem.stalledAt = now;
        why.stall = pushIntent.stockSymbol;
        return null;
      } else if (ready && measured && pushIntent.side === "short" && shortRearmDue(
        held,
        heldPosition.shortAvg,
        quotes[pushIntent.stockSymbol],
        config.shortRearm,
      )) {
        close(
          pushIntent.stockSymbol,
          "short",
          "push",
          "rearm",
        );
      } else if (ready && measured && add * price >= config.minOpen && (held === 0 || add >= held * config.topUp)) {
        open(
          pushIntent.stockSymbol,
          pushIntent.side,
          add,
          to,
          "push",
          price,
        );
        if (booked) {
          mem.pushBook = null;
        }
      } else if (ready && measured && add * price < config.minOpen) {
        wants.push({
          what: "push",
          stockSymbol: pushIntent.stockSymbol,
          cost: Math.floor(config.minOpen / price) * price,
          gain: null,
        });
      }
      // a measured push with cap room past the cash takes the sides of every kind it out-earns (pushBeats), and the
      // trader's entries wait until it buys or pushHoldMs ends
      const room = capRoom(pushIntent.stockSymbol);
      if (booked && mem.pushBook) {
        reserve = true;
      }
      if (ready && measured && room * price - Math.max(0, avail) >= config.minOpen && (held === 0 || room >= held * config.topUp)) {
        if (pushBeats(ours)) {
          reserve = true;
          why.book = `push:${pushIntent.stockSymbol}`;
        }
        for (const [sym, position] of positionBySym) {
          for (const side of ["long", "short"]) {
            const kind = kindOf(sym, side);
            if (!(position[side] > 0)) {
              continue;
            }
            if (sym === pushIntent.stockSymbol) {
              continue;
            }
            if (kind === "gift") {
              continue;
            }
            if (!pushBeats(kind)) {
              continue;
            }
            if (closing(sym, side)) {
              continue;
            }
            const openedAt = valueOrIfFalsy(mem.openAt[sym], 0);
            if (now - openedAt < config.pushHoldMs) {
              continue;
            }
            close(
              sym,
              side,
              kind,
              "push",
            );
            mem.pushBook = { stockSymbol: pushIntent.stockSymbol, side: pushIntent.side, at: now };
          }
        }
      }
    }
    const value = pushWorth(
      heldShares,
      pushIntent.side,
      quotes[pushIntent.stockSymbol],
      heldPosition.shortAvg,
    );
    // held: a real position, one that sells for minOpen or more (gift dust under it sends no leg)
    // moved, walk: the measure's two figures (points a minute); unmeasured: why it is not, null measured
    return {
      stockSymbol: pushIntent.stockSymbol,
      side: pushIntent.side,
      since: pushIntent.since,
      held: value >= config.minOpen,
      ready,
      armed,
      shares: heldShares,
      value,
      moved: roundTo3(measure.moved),
      walk: roundTo3(measure.walk),
      unmeasured: valueOrIfFalsy(measure.why, null),
    };
  }

  let push = null;
  if (pushIntent) {
    push = pushRow();
  }
  if (filterBlock) {
    if (filterBlock.locked) {
      why.filter = `locked:${filterBlock.ticksToBoundary}`;
    } else {
      why.filter = "hunting";
    }
  }
  // kinds for every held side (realized books by them); drop a symbol read flat this tick
  const held = heldRows(
    book.positions,
    quotes,
    book.forecast,
    kindOf,
  );
  // each kind's dollar-hours held (kindReturns' base)
  let hoursSinceHeld = 0;
  if (isFiniteNumber(mem.heldAt)) {
    hoursSinceHeld = Math.max(0, now - mem.heldAt) / 3600e3;
  }
  for (const row of held) {
    const key = kindKey(row.kind);
    mem.held[key] += row.value * hoursSinceHeld;
  }
  mem.heldAt = now;
  const kinds = {};
  for (const row of held) {
    kinds[row.stockSymbol] = row.kind;
  }
  for (const sym of Object.keys(mem.kinds)) {
    if (quotes[sym] && !kinds[sym] && !touched(sym)) {
      delete mem.kinds[sym];
    }
  }
  for (const sym of Object.keys(mem.openAt)) {
    if (!mem.kinds[sym]) {
      delete mem.openAt[sym];
    }
  }
  for (const sym of Object.keys(mem.firstKind)) {
    if (!mem.kinds[sym]) {
      delete mem.firstKind[sym];
    }
  }
  // the dark net promote target and its lift (4S volatility over the first 4S read after the pick)
  const promote = pickPromoteTarget(
    held,
    book.forecast,
    mem.promotePick,
    now,
    config.minOpen,
    want.stocks,
  );
  if (promote) {
    // held PROMOTE_HOLD_MS
    if (!mem.promotePick || mem.promotePick.stockSymbol !== promote.stockSymbol) {
      mem.promotePick = { stockSymbol: promote.stockSymbol, at: now };
    }
    let volatility = book.volatility;
    if (book.volatility) {
      volatility = book.volatility[promote.stockSymbol];
    }
    if (isFiniteNumber(volatility) && (!mem.promoteBase || mem.promoteBase.stockSymbol !== promote.stockSymbol)) {
      mem.promoteBase = { stockSymbol: promote.stockSymbol, volatilityAtStart: volatility, at: now };
    }
    promote.why.boost = promoteBoost(promote.stockSymbol, book.volatility, mem.promoteBase);
    let baseAt = null;
    if (mem.promoteBase && mem.promoteBase.stockSymbol === promote.stockSymbol) {
      baseAt = mem.promoteBase.at;
    }
    promote.why.baseAt = baseAt;
  }
  let pushes = [];
  if (push) {
    pushes = [push];
  }
  let intentText = "none";
  if (mem.intent) {
    intentText = `${mem.intent.stockSymbol}:${mem.intent.side}`;
  }
  return {
    opens,
    closes,
    push,
    pushes,
    wants,
    promote,
    reserve,
    why: {
      ...why,
      opens: opens.length,
      closes: closes.length,
      held: held.length,
      intent: intentText,
    },
  };
}
