// plan/stock/trader.js: the stock trader, before and after the 4S TIX API. Pure, 0 GB.
// One decision layer, two input sources. A source fills three numbers a symbol: p (the chance the stock is bull), mag
// (otlkMag) and vol (the largest move of one tick). Every line after that is the same code.
// Source "api" (view.forecast present): the three numbers are read, exactly, each call. It keeps no state.
// Source "prices": after a market reset every stock's side and otlkMag are known (data/os-stocks.txt `start`); only the
// tick of the first market cycle is not. So the trader holds 75 hypotheses ("the first cycle was tick h + 1"), each with
// its own P(bull) per stock, and weighs them by the price moves.
// The decision: it opens what pays its spread over the horizon, leaves a side at P <= 0.30, moves the book to a better
// stock when the lead pays, and covers a short that has won to short it again (a short cannot compound).
// Tested trade for trade against a simulator, both sources (tools/test-stock-replay.mjs).

const CYCLE_TICKS = 75; // ticks between market cycles (GAME StockMarket/data/Constants.ts TicksPerCycle)
const SIDE_KEEP = 0.1; // a cycle flips 45% of the stocks: 2q - 1 shrinks to 1 - 2 x 0.45 (GAME StockMarket.ts:219-232)
const EXIT_CHANCE = 0.3; // leave a long at P(bull) <= EXIT_CHANCE, a short at P(bull) >= 1 - EXIT_CHANCE (with the API p is 0, 0.5 or 1)
const OPEN_HORIZON = 60; // open when the expected log gain over this many ticks pays the spread
const SWITCH_HORIZON = 20; // switch when the better stock's lead over this many ticks pays its spread
const REARM_DIVISOR = 4; // re-arm a won short when the extra shares pay the spread over OPEN_HORIZON / REARM_DIVISOR ticks (15 or 30 earn the same, 60 loses 5% to 8%)
const MIN_OPEN_VALUE = 30e6; // smallest open: under it the commissions eat a small pot
export const MIN_POSITION_VALUE = 1e6; // a holding under this is not a position (a dark net gift, a remainder)
const READ_CHANCE = 0.5; // prices source: ask for a page read when P(a cycle since the last read) reaches this
const PAGE_SURENESS = 0.999; // prices source: P(side) after a page read
const COMMISSION = 100e3; // GAME StockMarket/data/Constants.ts:12
const TRADE_IMPACT = 0.006; // otlkMag one step of our own shares takes, never under 5 (GAME StockMarketHelpers.ts:6, 70-109)

// the middle of a [lo, hi] pair
function midpoint(range) {
  return (range[0] + range[1]) / 2;
}
/** Expected log return of one tick per point of otlkMag on the right side, at volatility k: E ln(1 + v k) / 50. */
function logGainPerPoint(volatility) {
  return ((1 + volatility) * Math.log1p(volatility) - volatility) / volatility / 50;
}
/** Cycles that hypothesis h has had at or before age a. */
export function cyclesAtAge(age, hypothesis) {
  if (age > hypothesis) {
    return Math.floor((age - hypothesis - 1) / CYCLE_TICKS) + 1;
  }
  return 0;
}

// +1 for a bull stock, -1 for a bear
function sideSign(row) {
  if (row.b) {
    return 1;
  }
  return -1;
}

/**
 * meta: one row a symbol, in the view's order: {b, otlkMag, mv: [lo, hi] percent, sharesPerMoveRange: [lo, hi] shares}.
 * -> decide(view, trade), one call a market tick. view: n, tick (market age by the clock), cash, price / ask / bid /
 * maxShares / long / short / shortAvg per symbol, installIn (ticks to the planned install, Infinity when none),
 * cashCall ($ the brain needs sold now), forecast[] and vol[] (stock.getForecast and getVolatility, only while the 4S API
 * is owned; the caller reads forecast[i] again after each fill in i). Read by the prices source only: mult[] (promoted
 * volatility multiplier; the lobe sends none; only the replay test's
 * told runs pass it), page ({sign[], bars[]}: a 4S page read of the tick before), read() (ask for a page read).
 * trade: buy / sell / short / "sellShort" (i, shares, why) -> true when filled; the caller refreshes view.cash and the
 * positions after each fill. view.nextRead: the tick of the next due read.
 */
export function makeTrader({ canShort = false, meta }) {
  const startSides = meta.map(sideSign);
  const typicalShares = meta.map((row) => midpoint(row.sharesPerMoveRange));
  const baseVolatility = meta.map((row) => midpoint(row.mv) / 100); // the largest move of one tick, as a fraction
  let stockCount = 0;
  // bullChances[h * stockCount + i]: P(bull) of stock i under hypothesis h
  let bullChances;
  // weights[h]: the chance hypothesis h is the true one
  let weights;
  let magnitude;
  let volatility;
  let lastPrice;
  let bullChance;
  let gain;
  let age;
  let lastTick;
  let readAge = 0;

  // age = K, the ticks since the market reset: a hypothesis that had no cycle yet still knows every side
  function startState(view) {
    stockCount = view.stockCount;
    age = view.tick;
    lastTick = view.tick;
    magnitude = Float64Array.from(meta, (row) => row.otlkMag);
    volatility = Float64Array.from(baseVolatility);
    lastPrice = Float64Array.from(view.price);
    bullChance = new Float64Array(stockCount);
    gain = new Float64Array(stockCount);
    weights = new Float64Array(CYCLE_TICKS).fill(1 / CYCLE_TICKS);
    bullChances = new Float64Array(CYCLE_TICKS * stockCount);
    for (let hypothesis = 0; hypothesis < CYCLE_TICKS; hypothesis++) {
      for (let i = 0; i < stockCount; i++) {
        bullChances[hypothesis * stockCount + i] = 0.5 + 0.5 * startSides[i] * SIDE_KEEP ** cyclesAtAge(age, hypothesis);
      }
    }
  }

  // the page shows the state of the tick before this one: exact sides, otlkMag in 10-point buckets
  function applyPage(page) {
    let total = 0;
    for (let hypothesis = 0; hypothesis < CYCLE_TICKS; hypothesis++) {
      let likelihood = 1;
      for (let i = 0; i < stockCount; i++) {
        const cell = hypothesis * stockCount + i;
        // a weak stock changes side off a cycle tick, so only the strong ones tell the phase
        if (page.bars[i] >= 2 && meta[i].otlkMag >= 10) {
          let sideChance;
          if (page.sign[i] > 0) {
            sideChance = bullChances[cell];
          } else {
            sideChance = 1 - bullChances[cell];
          }
          likelihood *= Math.max(1e-3, sideChance);
        }
        if (page.sign[i] > 0) {
          bullChances[cell] = PAGE_SURENESS;
        } else {
          bullChances[cell] = 1 - PAGE_SURENESS;
        }
      }
      weights[hypothesis] *= likelihood;
      total += weights[hypothesis];
    }
    for (let hypothesis = 0; hypothesis < CYCLE_TICKS; hypothesis++) {
      weights[hypothesis] /= total;
    }
    // the top step is the game's cap of 50, where a move against the side cannot happen (GAME Stock.ts:191). The read is a
    // tick old and the strength leaves the cap in a tick, so no move is held surer than a page read's side
    for (let i = 0; i < stockCount; i++) {
      const bucketTop = 10 * page.bars[i];
      const bucketBottom = Math.max(10 * (page.bars[i] - 1), magnitude[i]);
      magnitude[i] = Math.min(bucketTop, 100 * (PAGE_SURENESS - 0.5), bucketBottom);
    }
    readAge = age;
  }

  function observe(view) {
    // one step per clock tick: the hypothesis whose cycle is this tick mixes its sides
    for (let ticksLeft = view.tick - lastTick; ticksLeft > 0; ticksLeft--) {
      const hypothesis = age % CYCLE_TICKS;
      age += 1;
      for (let i = 0; i < stockCount; i++) {
        const cell = hypothesis * stockCount + i;
        bullChances[cell] = 0.5 + SIDE_KEEP * (bullChances[cell] - 0.5);
      }
    }
    lastTick = view.tick;
    // Bayes: each up or down re-weights the side and the hypothesis
    let total = 0;
    for (let hypothesis = 0; hypothesis < CYCLE_TICKS; hypothesis++) {
      let likelihood = 1;
      for (let i = 0; i < stockCount; i++) {
        if (view.price[i] === lastPrice[i]) {
          continue;
        }
        const cell = hypothesis * stockCount + i;
        let signedMagnitude;
        if (view.price[i] > lastPrice[i]) {
          signedMagnitude = magnitude[i];
        } else {
          signedMagnitude = -magnitude[i];
        }
        const move = signedMagnitude / 100;
        const upChance = 0.5 + (2 * bullChances[cell] - 1) * move;
        bullChances[cell] = (bullChances[cell] * (0.5 + move)) / upChance;
        likelihood *= 2 * upChance;
      }
      weights[hypothesis] *= likelihood;
      total += weights[hypothesis];
    }
    for (let hypothesis = 0; hypothesis < CYCLE_TICKS; hypothesis++) {
      weights[hypothesis] /= total;
    }
    lastPrice.set(view.price);
  }

  // a read is due when a cycle has passed since the last one with chance READ_CHANCE; else name the tick it will be
  function askPage(view) {
    let baseAge = readAge;
    let mass = 0;
    for (let hypothesis = 0; hypothesis < CYCLE_TICKS; hypothesis++) {
      if (cyclesAtAge(age, hypothesis) > cyclesAtAge(baseAge, hypothesis)) {
        mass += weights[hypothesis];
      }
    }
    if (mass >= READ_CHANCE) {
      if (view.read()) {
        baseAge = age;
        mass = 0;
      }
    }
    view.nextRead = 0;
    for (let j = 1; j <= CYCLE_TICKS; j++) {
      // its cycle is tick age + j
      const hypothesis = (age + j - 1) % CYCLE_TICKS;
      if (!(cyclesAtAge(age, hypothesis) > cyclesAtAge(baseAge, hypothesis))) {
        mass += weights[hypothesis];
      }
      if (mass >= READ_CHANCE) {
        view.nextRead = view.tick + j;
        break;
      }
    }
  }

  // the prices source: the page and the price step (not on the first call), then p and vol
  function fromPrices(view, firstCall) {
    if (!firstCall) {
      if (view.page) {
        applyPage(view.page);
      }
      observe(view);
    }
    if (view.read) {
      askPage(view);
    }
    for (let i = 0; i < stockCount; i++) {
      bullChance[i] = 0;
      for (let hypothesis = 0; hypothesis < CYCLE_TICKS; hypothesis++) {
        bullChance[i] += weights[hypothesis] * bullChances[hypothesis * stockCount + i];
      }
      let multiplier = 1;
      if (view.mult) {
        multiplier = view.mult[i];
      }
      volatility[i] = baseVolatility[i] * multiplier;
    }
  }

  // the api source: the forecast is the chance of an up tick, so the side is sure; the volatility holds a promotion
  function readApi(view, i) {
    const forecast = view.forecast[i];
    if (forecast > 0.5) {
      bullChance[i] = 1;
    } else if (forecast < 0.5) {
      bullChance[i] = 0;
    } else {
      bullChance[i] = 0.5;
    }
    magnitude[i] = Math.abs(forecast - 0.5) * 100;
    volatility[i] = view.volatilities[i];
  }

  function decide(view, trade) {
    const useApi = Boolean(view.forecast);
    const firstCall = !stockCount;
    if (firstCall) {
      startState(view);
    }
    if (useApi) {
      for (let i = 0; i < stockCount; i++) {
        readApi(view, i);
      }
    } else {
      fromPrices(view, firstCall);
    }
    // log return a tick on the right side
    function edge(i) {
      return magnitude[i] * logGainPerPoint(volatility[i]);
    }
    // > 0: a long earns it, < 0: a short earns -gain
    function setGain(i) {
      gain[i] = (2 * bullChance[i] - 1) * edge(i);
    }
    for (let i = 0; i < stockCount; i++) {
      setGain(i);
    }
    const openHorizon = Math.min(OPEN_HORIZON, view.installIn);
    const switchHorizon = Math.min(SWITCH_HORIZON, view.installIn);
    const rearmHorizon = openHorizon / REARM_DIVISOR;
    // the spread as a log cost
    function spreadCost(i) {
      return Math.log(view.ask[i] / view.bid[i]);
    }
    // our own trade wears otlkMag: with the API it is read back, else counted
    function afterFill(i, shares) {
      if (useApi) {
        readApi(view, i);
        setGain(i);
      } else if (magnitude[i] > 5) {
        magnitude[i] = Math.max(5, magnitude[i] - (TRADE_IMPACT * shares) / typicalShares[i]);
      }
    }
    // shares held on either side, 0 when the holding is dust
    function heldShares(i) {
      const shares = view.long[i] + view.short[i];
      if (shares * view.price[i] >= MIN_POSITION_VALUE) {
        return shares;
      }
      return 0;
    }
    // sale value of one share held
    function shareValue(i) {
      if (view.long[i] > 0) {
        return view.bid[i];
      }
      return 2 * view.shortAvg[i] - view.ask[i];
    }
    function sellHolding(i, shares, why) {
      const count = Math.min(shares, heldShares(i));
      let filled;
      if (view.long[i] > 0) {
        filled = trade.sell(i, count, why);
      } else {
        // a bracket read: the game bills the name after a dot as ns.stock.sellShort, 2.5 GB
        filled = trade["sellShort"](i, count, why);
      }
      if (filled) {
        afterFill(i, count);
      }
    }
    // a won short holds more equity than exposure: its return a dollar is the stock's times this
    function leverage(i) {
      if (canShort && view.short[i] > 0) {
        return Math.min(1, view.bid[i] / Math.max(1e-9, shareValue(i)));
      }
      return 1;
    }

    for (let i = 0; i < stockCount; i++) {
      const leaveLong = view.long[i] > 0 && bullChance[i] <= EXIT_CHANCE;
      if (leaveLong || (view.short[i] > 0 && bullChance[i] >= 1 - EXIT_CHANCE)) {
        sellHolding(i, heldShares(i), "exit");
      }
    }

    // the brain needs money: the weakest positions go first, nothing opens this tick
    if (view.cashCall > 0) {
      let need = view.cashCall;
      const heldStocks = [];
      for (let i = 0; i < stockCount; i++) {
        if (heldShares(i) > 0) {
          heldStocks.push(i);
        }
      }
      heldStocks.sort((first, second) => Math.abs(gain[first]) - Math.abs(gain[second]));
      for (const i of heldStocks) {
        if (!(need > 0)) {
          break;
        }
        const cashBefore = view.cash;
        sellHolding(i, Math.ceil((need + COMMISSION) / shareValue(i)), "money");
        need -= view.cash - cashBefore;
      }
      return;
    }

    // re-arm: a short that has won is covered when its equity, shorted again, holds enough more shares to pay the
    // spread; it opens again below. Never at the share cap (newShares is then shortShares), never on a money tick (it
    // returned above)
    if (canShort) {
      for (let i = 0; i < stockCount; i++) {
        const shortShares = view.short[i];
        if (!(heldShares(i) > 0 && shortShares > 0 && gain[i] < 0)) {
          continue;
        }
        const sharesFromEquity = Math.floor((shortShares * shareValue(i) - 2 * COMMISSION) / view.bid[i]);
        const newShares = Math.min(view.maxShares[i] - view.long[i], sharesFromEquity);
        const extraGain = (newShares - shortShares) * -gain[i] * rearmHorizon;
        if (extraGain > spreadCost(i) * 0.5 * (shortShares + newShares)) {
          sellHolding(i, shortShares, "rearm");
        }
      }
    }

    const openList = [];
    for (let i = 0; i < stockCount; i++) {
      if (Math.abs(gain[i]) * openHorizon > spreadCost(i)) {
        let sideFree = false;
        if (gain[i] > 0) {
          sideFree = view.short[i] === 0;
        } else if (canShort) {
          sideFree = view.long[i] === 0;
        }
        if (sideFree) {
          openList.push(i);
        }
      }
    }
    function rankScore(i) {
      return Math.abs(gain[i]) - spreadCost(i) / openHorizon;
    }
    openList.sort((first, second) => rankScore(second) - rankScore(first));
    function roomLeft(i) {
      return view.maxShares[i] - view.long[i] - view.short[i];
    }
    // the price we pay to open: the ask for a long, the bid for a short
    function openPrice(i) {
      if (gain[i] > 0) {
        return view.ask[i];
      }
      return view.bid[i];
    }
    // all the cash there is; -> true when the stock could take more
    function openPosition(i, why) {
      const count = Math.min(roomLeft(i), Math.floor((view.cash - COMMISSION) / openPrice(i)));
      if (count > 0 && count * openPrice(i) >= MIN_OPEN_VALUE) {
        let filled;
        if (gain[i] > 0) {
          filled = trade.buy(i, count, why);
        } else {
          filled = trade.short(i, count, why);
        }
        if (filled) {
          afterFill(i, count);
        }
      }
      return roomLeft(i) > 0;
    }
    // the best stock that still has room after the cash ran out
    let best = -1;
    for (const i of openList) {
      const hasRoom = openPosition(i, "open");
      if (hasRoom && best < 0) {
        best = i;
      }
    }

    // switch: the weakest held stock, counted at its full edge (a won short at its exposure), gives way; at most 4 a tick
    if (best >= 0) {
      for (let round = 0; round < 4; round++) {
        let worst = -1;
        let lowest = Infinity;
        for (let i = 0; i < stockCount; i++) {
          if (heldShares(i) > 0 && i !== best && edge(i) * leverage(i) < lowest) {
            lowest = edge(i) * leverage(i);
            worst = i;
          }
        }
        const switchGain = (Math.abs(gain[best]) - lowest) * switchHorizon - spreadCost(best);
        if (worst < 0 || switchGain <= 0) {
          break;
        }
        const need = roomLeft(best) * openPrice(best) + COMMISSION - view.cash;
        // the dollar gain must pass 3 commissions
        if (Math.min(need, heldShares(worst) * shareValue(worst)) * switchGain < 3 * COMMISSION) {
          break;
        }
        // only what the better stock can take
        sellHolding(worst, Math.ceil(need / shareValue(worst)), "switch");
        if (!openPosition(best, "switch")) {
          break;
        }
      }
    }
  }

  /** The state, for the report and the tests: {stockCount, age, hypothesisWeights[75], bullChanceTable[75 x n],
   * moveMagnitudes[n], volatilities[n], bullChances[n], gainRates[n]}; null before the first call. */
  decide.peek = function () {
    if (!stockCount) {
      return null;
    }
    return {
      stockCount: stockCount,
      age: age,
      hypothesisWeights: weights,
      bullChanceTable: bullChances,
      moveMagnitudes: magnitude,
      volatilities: volatility,
      bullChances: bullChance,
      gainRates: gain,
    };
  };
  return decide;
}
