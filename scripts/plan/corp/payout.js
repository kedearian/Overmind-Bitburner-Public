// plan/corp/payout.js: what the corp pays us, priced on the node's hours left.
// A dividend reaches us as (rate x cycle profit x owned/total)^(1 - tributeModifier) a cycle
// (Corporation.ts:192-195; tributeModifier = 1 - CorporationSoftcap + 0.15, Corporation.ts:54), and paying it
// out slows the corp's reinvested growth. Pure, 0 GB.

import { CORP_CYCLE_SECONDS } from "/plan/corp/data.js";
import { isFiniteNumber as isNumber, numberOrZero } from "/core/helpers.js";

export const DIVIDEND_RATES = [0, 0.001, 0.005, 0.01, 0.05, 0.1, 0.25, 0.5, 0.75, 0.9]; // the dividend rates priced

/** tributeModifier from the node's CorporationSoftcap (Corporation.ts:54). */
export function tributeFromSoftcap(softcap) {
  let cap = 1;
  if (isNumber(softcap)) {
    cap = softcap;
  }
  return 1 - cap + 0.15;
}

/** getCycleDividends (Corporation.ts:189-196): what one ten-second cycle pays us at tribute tau. */
export function cycleDividendAt(profit, rate, owned, total, tau) {
  let dividends = 0;
  if (total > 0) {
    dividends = (numberOrZero(owned) * numberOrZero(rate) * numberOrZero(profit) * CORP_CYCLE_SECONDS) / total;
  }
  if (dividends > 0) {
    return Math.pow(dividends, 1 - tau);
  }
  return 0;
}

// a reading over x1e4/h is a young corp's ramp, not hours of compounding; past ~1e71 exp() would overflow to the top rate. It overflows again past ~100 h left
export const MAX_GROWTH_PER_HOUR = 1e4;

/**
 * Our money over `hours` from dividend rate `rate`: profit startProfit ($/s) grows by growthPerH an hour for the first
 * growH hours, then holds flat, slowed in proportion to the share paid out (growth is reinvested profit),
 * own = owned/total shares.
 */
function dividendMoney(rate, startProfit, growthPerH, own, tau, hours, growH = Infinity) {
  if (!(rate > 0) || !(startProfit > 0) || !(own > 0) || !(hours > 0)) {
    return 0;
  }
  const startPerS = Math.pow(rate * startProfit * CORP_CYCLE_SECONDS * own, 1 - tau) / CORP_CYCLE_SECONDS; // $/s now
  let growth = 1;
  if (isNumber(growthPerH)) {
    growth = growthPerH;
  }
  const payoutGrowth = Math.log(Math.min(MAX_GROWTH_PER_HOUR, Math.max(1e-9, growth))) * (1 - rate) * (1 - tau); // the payout's growth per hour
  const growingHours = Math.min(hours, Math.max(0, growH));
  let rising;
  if (Math.abs(payoutGrowth) > 1e-12) {
    rising = (startPerS * 3600 * (Math.exp(payoutGrowth * growingHours) - 1)) / payoutGrowth;
  } else {
    rising = startPerS * 3600 * growingHours;
  }
  return rising + startPerS * 3600 * Math.exp(payoutGrowth * growingHours) * (hours - growingHours);
}

// A rate in force moves only when the best beats it by this share of its money.
const HOLD_MARGIN = 0.05;

/**
 * The rate that pays us most in dividends over the hours left, or null.
 * `current` (one of DIVIDEND_RATES, the rate in force) holds unless the best pays HOLD_MARGIN more.
 */
export function pricedDividendRate(P0, growthPerH, own, tau, hours, growH = Infinity, current = null) {
  if (!(P0 > 0) || !(own > 0) || !(hours > 0) || !isNumber(tau)) {
    return null;
  }
  let best = null;
  for (const rate of DIVIDEND_RATES) {
    const money = dividendMoney(
      rate,
      P0,
      growthPerH,
      own,
      tau,
      hours,
      growH,
    );
    if (!best || money > best.money) {
      best = { rate, money };
    }
  }
  if (DIVIDEND_RATES.includes(current)) {
    const currentMoney = dividendMoney(
      current,
      P0,
      growthPerH,
      own,
      tau,
      hours,
      growH,
    );
    if (best.money <= currentMoney * (1 + HOLD_MARGIN)) {
      return current;
    }
  }
  return best.rate;
}
