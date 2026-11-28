// plan/corp/answers.js: what the company can hand the brain, and its answer to each request.
// Every refusal names its reason and the hours until the lobe expects to grant; nothing stalls for a request.
// Pure, 0 GB. Reads the snapshot's corp (`c`: funds, revenue, expenses, public, numShares, totalShares, valuation).

import { isBribable } from "/core/names.js";
import { cycleDividend } from "/plan/corp/money.js";
import { CORP_CYCLE_SECONDS } from "/plan/corp/data.js";
import { isFiniteNumber as isNumber, finiteNumberOr as numberOrZero, valueOrIfFalsy } from "/core/helpers.js";

function round3(value) {
  if (isNumber(value)) {
    return Math.round(value * 1000) / 1000;
  }
  return null;
}

function billions(amount) {
  return `$${(amount / 1e9).toFixed(1)}b`;
}

/** Our dollars an hour from dividend rate `rate` (getCycleDividends, Corporation.ts:189-196). */
export function dividendPerHour(corp, rate, unlocks, softcap) {
  const profit = numberOrZero(corp.revenue) - numberOrZero(corp.expenses);
  const perCycle = cycleDividend(
    profit,
    rate,
    numberOrZero(corp.numShares),
    numberOrZero(corp.totalShares),
    softcap,
    unlocks,
  );
  return (perCycle / CORP_CYCLE_SECONDS) * 3600;
}

/**
 * Why the company cannot hand cash out now: under the reserve, or listed with no product selling yet (the listing's
 * cash still builds the shelf). -> {why, hours} or null. info: {corporationInfo, reserve, finished (products finished)}.
 */
export function payoutHoldReason(info) {
  const corp = info.corporationInfo;
  const profit = numberOrZero(corp.revenue) - numberOrZero(corp.expenses);
  if (numberOrZero(corp.funds) < numberOrZero(info.reserve)) {
    const why = `funds ${billions(numberOrZero(corp.funds))} under the reserve ${billions(numberOrZero(info.reserve))}`;
    let hours = null;
    if (profit > 0) {
      hours = round3((info.reserve - numberOrZero(corp.funds)) / profit / 3600);
    }
    return { why, hours };
  }
  if (corp.public === true && !(numberOrZero(info.finished) > 0)) {
    return { why: "listed, no product selling yet", hours: null };
  }
  return null;
}

/** The game's bribe bar (Constants.ts bribeThreshold): a corp valued under it bribes no one (Actions.ts:644). */
export function bribeValuationFloor(corpConstants) {
  const constants = valueOrIfFalsy(corpConstants, {});
  return numberOrZero(valueOrIfFalsy(constants.bribeThreshold, 100e12));
}

function noDividend(why, hours = null) {
  return {
    rate: 0,
    perH: 0,
    why,
    hours,
  };
}

/**
 * The supply: dividend {rate, perH} (the rate the lobe pays on its own, plan/corp/orders.js
 * dividendFor) and sway {amount} for a bribe (null while private).
 * info: payoutHoldReason's plus {rate, unlocks, softcap, corpConstants}.
 */
export function corpSupply(info) {
  const corp = info.corporationInfo;
  const hold = payoutHoldReason(info);
  let dividend;
  if (corp.public !== true) {
    dividend = noDividend("private: no dividend reaches us");
  } else if (hold) {
    dividend = noDividend(hold.why, hold.hours);
  } else {
    const rate = numberOrZero(info.rate);
    const perH = dividendPerHour(
      corp,
      numberOrZero(info.rate),
      info.unlocks,
      info.softcap,
    );
    let why = "tribute unpaid: the request prices it";
    if (numberOrZero(info.rate) > 0) {
      why = "priced over the hours left";
    }
    dividend = { rate, perH, why };
  }
  // no bribe before the listing: the rounds' money builds profit first. A public corp needs no reading: its
  // valuation is funds + 85000 x the asset change a second (Corporation.ts:198-224), and a pass holds its spending when
  // one held cycle lifts it over the bar (finance.js bribeSection); the game's check on this cycle's stays at pay time
  let sway = null;
  if (corp.public === true) {
    if (hold) {
      sway = { amount: 0, why: hold.why };
    } else {
      sway = { amount: Math.max(0, numberOrZero(corp.funds) - numberOrZero(info.reserve)), why: "funds over the reserve" };
    }
  }
  return { dividend, sway };
}

function refusal(base, why, hours = null) {
  return {
    ...base,
    granted: false,
    amount: null,
    why,
    hours: round3(hours),
  };
}

/**
 * One bribe request answered: {faction, repNeeded}, up to supply.sway (the brain sends the corp no other request).
 * -> {id, kind, granted, amount, why, hours}. info: corpSupply's.
 */
export function answerRequest(req, supply, info) {
  const base = { id: String(valueOrIfFalsy(req.id, req.kind)), kind: req.kind };
  const hold = payoutHoldReason(info);
  if (req.kind === "bribe") {
    if (!supply.sway) {
      return refusal(base, "private: no bribe before the listing");
    }
    const constants = valueOrIfFalsy(info.corpConstants, {});
    const perRep = numberOrZero(valueOrIfFalsy(constants.bribeAmountPerReputation, 1e9));
    const amount = Math.min(numberOrZero(req.repNeeded) * perRep, supply.sway.amount);
    if (!(amount > 0)) {
      let hours = null;
      if (hold) {
        hours = hold.hours;
      }
      return refusal(base, supply.sway.why, hours);
    }
    if (!req.faction) {
      return refusal(base, "no faction named");
    }
    if (!isBribable(req.faction)) {
      return refusal(base, `${req.faction} cannot be bribed: it offers no work`);
    }
    return {
      ...base,
      granted: true,
      amount,
      why: `bribe ${req.faction} ${billions(amount)}`,
      hours: 0,
    };
  }
  return refusal(base, `unknown request ${req.kind}`);
}
