// plan/corp/allocate.js: the corp's own money, one loop (no fixed budget
// fractions or seat caps). Every lever quotes its next step as {price, value}: value is the revenue it adds over
// the node's hours left, from the game's formulas. The loop buys the best value a dollar while value beats price,
// re-quotes, and saves for an unaffordable best step while profit reaches it inside its payback. Pure, 0 GB.
//
// Formulas: under Market-TA.II the price above market is markupLimit x sqrt(factor / sold) (Division.ts:368-385), so
// revenue goes with sqrt of the advertising factor and sqrt of production; an advert multiplies awareness by
// 1.005 m and popularity by ~1.01 m on top of +3 m / +1 m, m = the Wilson multiplier (Division.ts:979-985); the
// factor is ((aw+1)^a (pop+1)^a max(pop/aw, 0.01))^0.85 (Division.ts:1027-1037). A product's worth goes with about
// the square of its main office's output (plan/corp/jobs.js, rating^1.325 x quality^0.65). An office makes
// (Ops^0.4 + Eng^0.3) x management (Division.ts:1004), so production goes with seats at that elasticity. A seat costs
// the corp's measured salary a seat for the hours left.
// While private the offer counts too: valuation is (10e9 + funds / 3 + 315e3 x asset growth a second) x
// 1.008^(offices + warehouses) (Corporation.ts:213-219), so a step adds offer x (315e3 x profit a second - price / 3)
// / (10e9 + funds / 3 + 315e3 x profit); node mult and the office count cancel in the ratio.

import { UPGRADE_NAMES, advertCost, upgradePrice, officeSizeCost, officeOpenCost, listAfterRound, isLab } from "/plan/corp/data.js";
import { upgradeGain, sellWorth } from "/plan/corp/upgrades.js";
import { productDevelopmentHours, firstProduct, PRODUCT_POWER, leadProduct, statLift, developmentGain, evenLift } from "/plan/corp/jobs.js";
import { storageLevers } from "/plan/corp/storage.js";
import { numberOrZero, valueOrIfFalsy } from "/core/helpers.js";

const WILSON = UPGRADE_NAMES.wilson;
const SEATS = 3; // seats a step (one call buys the run)
const ADVERTS_A_PASS = 50; // each advert is its own game call

/** Wall-clock milliseconds: performance.now where it exists (no ns call, 0 GB). */
function wall() {
  if (typeof performance !== "undefined" && performance && typeof performance.now === "function") {
    return performance.now();
  }
  return Date.now();
}

/** The advertising factor (Division.ts:1027-1037). */
export function advertFactor(awareness, popularity, factor) {
  let ratio = 0.01;
  if (awareness !== 0) {
    ratio = Math.max((popularity + 0.001) / awareness, 0.01);
  }
  return Math.pow(Math.pow(awareness + 1, factor) * Math.pow(popularity + 1, factor) * ratio, 0.85);
}

/** Awareness and popularity after one advert at multiplier `mult` (Division.ts:979-985, popularity at its mean roll). */
export function afterAdvert(awareness, popularity, mult) {
  return [(awareness + 3 * mult) * 1.005 * mult, (popularity + mult) * 1.01 * mult];
}

/** The share of a division's revenue one more advert adds (sqrt of the factor, TA.II). */
export function advertGain(awareness, popularity, factor, mult) {
  const [awarenessAfter, popularityAfter] = afterAdvert(awareness, popularity, mult);
  const factorBefore = advertFactor(awareness, popularity, factor);
  if (factorBefore > 0) {
    return Math.sqrt(advertFactor(awarenessAfter, popularityAfter, factor) / factorBefore) - 1;
  }
  return 0;
}

/**
 * Offer dollars a valuation dollar while private; 0 once public, with no offer read, or when the next
 * round is one we never take: past list_after_round.
 */
export function offerScale(ctx) {
  const corp = valueOrIfFalsy(ctx.corporationInfo, {});
  const cfg = valueOrIfFalsy(ctx.configuration, {});
  let round = numberOrZero(ctx.offerRound);
  if (!round) {
    round = 1;
  }
  const snap = valueOrIfFalsy(ctx.snap, {});
  const offer = numberOrZero(valueOrIfFalsy(snap.offer, {}).funds);
  if (corp.public === true || !(offer > 0) || round > listAfterRound(cfg)) {
    return 0;
  }
  const profit = numberOrZero(corp.revenue) - numberOrZero(corp.expenses);
  return offer / (10e9 + Math.max(0, numberOrZero(corp.funds)) / 3 + 315e3 * Math.max(0, profit));
}

/** Growth is priced once the hours left are known: the first product's development prices before any revenue (jobs.js). */
export function growthPriced(ctx) {
  return Number(ctx.hoursLeft) > 0;
}

/** The production elasticity of an office's seats: (0.4 Ops^0.4 + 0.3 Eng^0.3) / (Ops^0.4 + Eng^0.3) (Division.ts:1004). */
export function seatElasticity(office) {
  let byJob = {};
  if (office && office.employeeProductionByJob) {
    byJob = office.employeeProductionByJob;
  }
  const opsTerm = Math.pow(Math.max(0, numberOrZero(byJob.Operations)), 0.4);
  const engTerm = Math.pow(Math.max(0, numberOrZero(byJob.Engineer)), 0.3);
  if (opsTerm + engTerm > 0) {
    return (0.4 * opsTerm + 0.3 * engTerm) / (opsTerm + engTerm);
  }
  return 0.35;
}

/**
 * The loop. levers: [{quote() -> {price, value, why} | null, take(q)}]; budget: dollars now; planHorizonSeconds: seconds left;
 * profitPerS: the corp's profit; spendAll (public) buys every step that lifts profit, idle funds earn nothing. A cheaper step is still bought while saving when its value a dollar beats what the
 * saved step loses waiting for that dollar (q.value / q.price > saved.value / (planHorizonSeconds x profit)); under spendAll, when it beats
 * the saved step's own value a dollar after the wait. saveCap: the dearest step that is saved for.
 * A quote marked `first` (corpLevers: the main office under its multiple) goes before every other office step (a quote with
 * `seats`) while it is in reach: bought, or saved for though a better step is also out of reach. The other levers rank as ever.
 * Time bound: no step starts that the slowest step so far would carry past budgetMs on clock(). The steps bought land
 * in the next snapshot; the next pass quotes from there (no lever list kept). -> {spent, saving, steps, cut}.
 */
export function allocate({
  levers,
  budget,
  planHorizonSeconds: secondsLeft,
  profitPerS,
  clock = wall,
  budgetMs = Infinity,
  spendAll = false,
  saveCap = Infinity,
}) {
  let left = Math.max(0, numberOrZero(budget));
  let spent = 0;
  let saving = null;
  let steps = 0;
  let cut = false;
  let slowest = 0;
  let kept = -Infinity;
  if (!(secondsLeft > 0)) {
    return {
      spent,
      saving,
      steps,
      cut,
    }; // unknown hours buy nothing
  }
  const profit = Math.max(0, numberOrZero(profitPerS));
  const startTime = clock();
  for (let guard = 0; guard < 600; guard += 1) {
    const stepStart = clock();
    // the game never stalls for the corp
    if (stepStart - startTime + slowest > budgetMs) {
      cut = true;
      break;
    }
    const quotes = [];
    for (const lever of levers) {
      const quote = lever.quote(left); // a lever may shrink its step to what is left (offices)
      if (!quote) {
        continue;
      }
      // spendAll: any lift, ranked on its profit once it lands, not cut at the clock
      // a capped value (a feeder's advert after the listing) stays capped
      let worth = quote.value;
      if (spendAll && !quote.capped) {
        worth = Math.max(quote.value, numberOrZero(quote.perS) * secondsLeft);
      }
      if (quote.price > 0 && Number.isFinite(quote.price) && (quote.value > quote.price || (spendAll && worth > 0))) {
        quotes.push({ quoteLever: lever, leverQuote: quote, ratio: worth / quote.price });
      }
    }
    if (!quotes.length) {
      break;
    }
    quotes.sort((one, other) => other.ratio - one.ratio);
    // the best step out of reach is saved for when its price is within saveCap and it still pays after the wait
    function waitOf(entry) {
      if (entry.leverQuote.price > left && profit > 0) {
        return (entry.leverQuote.price - left) / profit;
      }
      return Infinity;
    }
    function savable(entry) {
      return entry.leverQuote.price <= saveCap && entry.ratio * Math.max(0, secondsLeft - waitOf(entry)) / secondsLeft > 1;
    }
    // the first office step, while the funds or the saving reach it, holds every other office step
    function isFirstInReach(entry) {
      if (!entry.leverQuote.first) {
        return false;
      }
      return entry.leverQuote.price <= left || savable(entry);
    }
    const first = quotes.find(isFirstInReach);
    let open = quotes;
    if (first) {
      open = quotes.filter((entry) => entry === first || !entry.leverQuote.seats);
    }
    let top = open[0];
    if (first && first.leverQuote.price > left) {
      top = first;
    }
    if (!saving && savable(top)) {
      saving = top.leverQuote;
      kept = top.ratio * (secondsLeft - waitOf(top)) / secondsLeft;
    }
    // spendAll saves too: the dollars of the wait go to the saved step unless a cheaper step beats its ratio after the wait
    let bar = 1;
    if (spendAll) {
      bar = kept;
    }
    else if (saving) {
      bar = Math.max(1, saving.value / (secondsLeft * Math.max(profit, 1e-9)));
    }
    const pick = open.find((entry) => entry.leverQuote.price <= left && entry.ratio > bar);
    if (!pick) {
      break;
    }
    pick.quoteLever.take(pick.leverQuote);
    left -= pick.leverQuote.price;
    spent += pick.leverQuote.price;
    steps += 1;
    slowest = Math.max(slowest, clock() - stepStart);
  }
  return {
    spent,
    saving,
    steps,
    cut,
  };
}

/** Seats summed over a division's offices. */
function seatsOf(offices) {
  let seats = 0;
  for (const office of Object.values(offices)) {
    seats = seats + numberOrZero(office.size);
  }
  return seats;
}

/** Dollars a second a division spends on standing material buys. */
function standingBuysOf(division) {
  let total = 0;
  for (const cityMaterials of Object.values(valueOrIfFalsy(division.materials, {}))) {
    let cityTotal = 0;
    for (const material of Object.values(valueOrIfFalsy(cityMaterials, {}))) {
      let amount = 0;
      let price = 0;
      if (material) {
        amount = numberOrZero(material.buyAmount);
        price = numberOrZero(material.marketPrice);
      }
      cityTotal = cityTotal + amount * price;
    }
    total = total + cityTotal;
  }
  return total;
}

/**
 * The corp's levers from the planner's ctx: corporation upgrades, Wilson, adverts and every office's seats (main,
 * support, feeder, research division). Office runs are tallied and flushed one call each by flushOffices.
 */
export function corpLevers(ctx, secondsLeft) {
  const {
    table,
    levels,
    divisions,
    configuration: cfg,
    mainCity,
  } = ctx;
  const revenue = Math.max(0, numberOrZero(ctx.corporationInfo.revenue));
  const levers = [];
  let stepShare = 0.1; // a step's share of an office or a level
  if (Number(cfg.office_step_share) > 0) {
    stepShare = Number(cfg.office_step_share);
  }
  const wanted = ctx.wanted.filter((want) => divisions[want.name]);
  const labOf = new Map(Object.values(valueOrIfFalsy(ctx.labs, {})).map((lab) => [lab.ownerDivision, lab]));
  const revOf = new Map();
  for (const want of wanted) {
    let divisionRevenue = 0;
    if (!isLab(ctx, want.name)) {
      divisionRevenue = Math.max(0, numberOrZero(divisions[want.name].lastCycleRevenue));
    }
    revOf.set(want.name, divisionRevenue);
  }
  let revSum = 0;
  for (const value of revOf.values()) {
    revSum = revSum + value;
  }
  function divRev(name) {
    if (revSum > 0) {
      return (revenue * revOf.get(name)) / revSum;
    }
    return 0;
  }
  let productShare = 1;
  if (revSum > 0) {
    let productRevenue = 0;
    for (const want of wanted) {
      if (want.data.makesProducts) {
        productRevenue = productRevenue + revOf.get(want.name);
      }
    }
    productShare = productRevenue / revSum;
  }
  let seats = 0;
  for (const want of wanted) {
    seats = seats + seatsOf(valueOrIfFalsy(divisions[want.name].offices, {}));
  }
  // a seat costs its salary: expenses less the input buys
  let buys = 0;
  for (const want of wanted) {
    buys = buys + standingBuysOf(divisions[want.name]);
  }
  let seatCostS = 0;
  if (seats > 0) {
    seatCostS = Math.max(0, numberOrZero(ctx.corporationInfo.expenses) - buys) / seats;
  }
  let madeShare = null;
  if (revenue > 0) {
    let madeWorth = 0;
    for (const want of wanted) {
      if (!want.data.makesProducts) {
        madeWorth = madeWorth + divRev(want.name) * sellWorth(ctx, want);
      }
    }
    madeShare = madeWorth / revenue;
  }
  const wilsonBenefit = numberOrZero(valueOrIfFalsy(valueOrIfFalsy(table.upgrades, {})[WILSON], {}).benefit);
  function wilsonMult() {
    return 1 + wilsonBenefit * numberOrZero(levels[WILSON]);
  }
  // before the first sale the lead product's minutes priced (jobs.js), each step from the snapshot's levels and seats
  const lead = leadProduct(ctx);

  // corporation upgrades (plan/corp/upgrades.js gains)
  const upgradeNames = [UPGRADE_NAMES.factories, UPGRADE_NAMES.nootropic, UPGRADE_NAMES.speech, UPGRADE_NAMES.neural, UPGRADE_NAMES.focus, UPGRADE_NAMES.salesBots, UPGRADE_NAMES.insight];
  const statUpgrades = [UPGRADE_NAMES.nootropic, UPGRADE_NAMES.speech, UPGRADE_NAMES.neural, UPGRADE_NAMES.focus];
  for (const name of upgradeNames) {
    // a tenth of the level a step, so the 600-step guard is not spent one level at a time
    function levelNow() {
      return numberOrZero(levels[name]);
    }
    levers.push({
      quote: (left = Infinity) => {
        // ...cut to the levels the funds left reach, as the offices, so a step just out of reach does not hold the funds idle
        const level = levelNow();
        const at = [level];
        let price = upgradePrice(table, name, level);
        while (at.length < Math.round(stepShare * level) && price + upgradePrice(table, name, level + at.length) <= left) {
          price += upgradePrice(table, name, level + at.length);
          at.push(level + at.length);
        }
        const count = at.length;
        let perS = 0;
        for (const atLevel of at) {
          perS = perS + revenue * upgradeGain(
            name,
            valueOrIfFalsy(table.upgrades, {})[name],
            productShare,
            atLevel,
            madeShare,
          );
        }
        let leadLevel = 0;
        if (lead) {
          leadLevel = numberOrZero(lead.levels[name]);
        }
        const levelsAhead = level - leadLevel;
        function liftAt(extra) {
          return statLift(
            lead.levels,
            lead.exp,
            name,
            extra,
          );
        }
        let dev = 0;
        if (lead && statUpgrades.includes(name)) {
          const liftFrom = liftAt(levelsAhead);
          const liftTo = liftAt(levelsAhead + count);
          dev = developmentGain(lead, liftFrom, liftTo);
        }
        return {
          price,
          perS,
          value: perS * secondsLeft + dev,
          levelCount: count,
          why: `${name} to ${level + count}`,
        };
      },
      take: (quote) => {
        for (let i = 0; i < quote.levelCount; i += 1) {
          const why = `${quote.why}: ${(quote.value / quote.price).toFixed(1)}x its price back over the hours left`;
          ctx.add(
            "grow",
            "level",
            [name],
            upgradePrice(table, name, levelNow() + i),
            why,
          );
        }
        ctx.spend(quote.price);
        levels[name] = levelNow() + quote.levelCount;
      },
    });
  }

  // adverts: one lever per division, its own awareness and popularity carried forward
  const ads = [];
  for (const want of wanted) {
    const division = divisions[want.name];
    const ad = {
      divisionWant: want,
      awarenessNow: numberOrZero(division.awareness),
      popularityNow: numberOrZero(division.popularity),
      advertCount: numberOrZero(division.numAdVerts),
      advertisingFactorNow: Number(want.data.advertisingFactor),
    };
    if (ad.advertisingFactorNow > 0) {
      ads.push(ad);
    }
  }
  let adverts = 0;
  // a feeder's sales last to the listing, then Tobacco takes its output:
  // the lead's minutes left plus 2 (the quiet window and the listing), else the hours left while private
  let privateS;
  if (lead) {
    privateS = (lead.minutesLeft + 2) * 60;
  }
  else if (ctx.corporationInfo && ctx.corporationInfo.public === true) {
    privateS = 0;
  }
  else {
    privateS = secondsLeft;
  }
  for (const ad of ads) {
    levers.push({
      quote: () => {
        if (adverts >= ADVERTS_A_PASS) {
          return null;
        }
        // no sale yet: the first product's prior, as the offices price it
        let first = null;
        if (ad.divisionWant.data.makesProducts && !divRev(ad.divisionWant.name)) {
          first = firstProduct(divisions, ad.divisionWant.name);
        }
        let baseRevenue = divRev(ad.divisionWant.name);
        if (!baseRevenue) {
          if (first) {
            baseRevenue = first.meanRevenuePerS;
          }
          else {
            baseRevenue = 0;
          }
        }
        const perS = baseRevenue * advertGain(
          ad.awarenessNow,
          ad.popularityNow,
          ad.advertisingFactorNow,
          wilsonMult(),
        );
        let seconds = Math.min(secondsLeft, privateS);
        if (ad.divisionWant.data.makesProducts) {
          seconds = secondsLeft;
        }
        return {
          price: advertCost(ad.advertCount),
          perS,
          value: perS * seconds,
          capped: !ad.divisionWant.data.makesProducts,
          why: `${ad.divisionWant.name} advert ${ad.advertCount + 1}`,
        };
      },
      take: (quote) => {
        ctx.add(
          "study",
          "advert",
          [ad.divisionWant.name],
          quote.price,
          `${quote.why}: +${(quote.value / secondsLeft / 1e6).toFixed(1)}m/s from awareness and popularity`,
        );
        ctx.spend(quote.price);
        const [awarenessAfter, popularityAfter] = afterAdvert(ad.awarenessNow, ad.popularityNow, wilsonMult());
        ad.awarenessNow = awarenessAfter;
        ad.popularityNow = popularityAfter;
        ad.advertCount = ad.advertCount + 1;
        adverts = adverts + 1;
      },
    });
  }

  // Wilson raises the multiplier of every later advert: worth the gain on as many adverts again as each division has
  // bought (lifetime count stands in for the adverts still to come; measure the advert rate if it misprices)
  if (wilsonBenefit > 0) {
    function futureGain(mult) {
      let total = 0;
      for (const ad of ads) {
        let awareness = ad.awarenessNow;
        let popularity = ad.popularityNow;
        const factorBefore = advertFactor(ad.awarenessNow, ad.popularityNow, ad.advertisingFactorNow);
        for (let i = 0; i < Math.min(ad.advertCount, 200); i += 1) {
          const after = afterAdvert(awareness, popularity, mult);
          awareness = after[0];
          popularity = after[1];
        }
        let gain = 0;
        if (factorBefore > 0) {
          gain = divRev(ad.divisionWant.name) * (Math.sqrt(advertFactor(awareness, popularity, ad.advertisingFactorNow) / factorBefore) - 1);
        }
        total = total + gain;
      }
      return total;
    }
    levers.push({
      quote: () => {
        const level = numberOrZero(levels[WILSON]);
        const mult = wilsonMult();
        const perS = futureGain(mult + wilsonBenefit) - futureGain(mult);
        return {
          price: upgradePrice(table, WILSON, level),
          perS,
          value: perS * secondsLeft,
          why: `${WILSON} to ${level + 1}`,
        };
      },
      take: (quote) => {
        ctx.add(
          "grow",
          "level",
          [WILSON],
          quote.price,
          `${quote.why}: every later advert lands harder`,
        );
        ctx.spend(quote.price);
        levels[WILSON] = numberOrZero(levels[WILSON]) + 1;
      },
    });
  }

  // offices: three seats at a time; production goes with seats at the office's elasticity and revenue with it (materials)
  // or its sqrt (products, TA.II); a product main office also makes the next product, ~ output^1.975, one dev time later
  const officeCost = officeOpenCost(ctx.corpConstants);
  function lagH(name) {
    const devHours = productDevelopmentHours(ctx.lobeMemory, name);
    if (devHours) {
      return devHours;
    }
    const lifeHours = numberOrZero(cfg.product_life_hours);
    if (lifeHours) {
      return lifeHours;
    }
    return 3;
  }
  // the top earner's main office is the first office step until it holds main_office_multiple times the
  // largest other office of its division
  let topDiv = null;
  for (const want of wanted) {
    if (!want.data.makesProducts) {
      continue;
    }
    if (topDiv === null || revOf.get(want.name) > revOf.get(topDiv)) {
      topDiv = want.name;
    }
  }
  if (!ctx.officeSteps) {
    ctx.officeSteps = new Map();
  }
  function stepsAt(key) {
    return valueOrIfFalsy(ctx.officeSteps.get(key), 0);
  }
  for (const want of wanted) {
    const offices = valueOrIfFalsy(divisions[want.name].offices, {});
    const total = seatsOf(offices);
    const lab = labOf.get(want.name);
    let first = null; // no sale yet: a prior
    if (want.data.makesProducts) {
      first = firstProduct(divisions, want.name);
    }
    for (const [city, office] of Object.entries(offices)) {
      const key = `${want.name}|${city}`;
      const base = numberOrZero(office.size);
      const isMain = Boolean(want.data.makesProducts) && city === mainCity;
      let quality = 0;
      if (!want.data.makesProducts) {
        quality = feederQualityPerSecond(
          ctx,
          want,
          city,
          office,
          divRev,
        );
      }
      let elasticity = seatElasticity(office);
      if (want.data.makesProducts) {
        elasticity = elasticity * 0.5;
      }
      const worth = sellWorth(ctx, want, city);
      levers.push({
        quote: (left = Infinity) => {
          const size = base + stepsAt(key);
          // a step is a tenth of the office in threes, still priced alone,
          // cut to the threes the funds left reach
          const fit = SEATS * Math.floor(Math.log1p((Math.max(0, left) * 0.09) / (officeCost * Math.pow(1.09, size / 3))) / Math.log(1.09));
          const stepSeats = Math.max(SEATS, Math.min(SEATS * Math.round((stepShare * size) / SEATS), fit));
          if (size <= 0) {
            return null;
          }
          const otherSizes = [];
          for (const [otherCity, otherOffice] of Object.entries(offices)) {
            if (otherCity === city) {
              continue;
            }
            otherSizes.push(numberOrZero(otherOffice.size) + stepsAt(`${want.name}|${otherCity}`));
          }
          // the first flag keeps a material industry's own makesProducts value
          let ahead;
          if (!want.data.makesProducts) {
            ahead = want.data.makesProducts;
          }
          else {
            ahead = city === mainCity && want.name === topDiv && size < Number(cfg.main_office_multiple) * Math.max(0, ...otherSizes);
          }
          let stepsInDivision = 0;
          for (const [stepKey, stepCount] of ctx.officeSteps) {
            if (stepKey.startsWith(`${want.name}|`)) {
              stepsInDivision = stepsInDivision + stepCount;
            }
          }
          const divisionSeats = total + stepsInDivision;
          let rev = divRev(want.name);
          if (!rev) {
            if (first) {
              rev = first.meanRevenuePerS;
            }
            else {
              rev = 0;
            }
          }
          const made = rev * worth * (size / divisionSeats) * (Math.pow((size + stepSeats) / size, elasticity) - 1);
          let next = 0;
          if (isMain) {
            next = rev * (Math.pow((size + stepSeats) / size, PRODUCT_POWER) - 1);
          }
          const qual = (quality * stepSeats) / SEATS; // feederQualityPerSecond prices 3 seats
          const perS = made + next + qual - seatCostS * stepSeats;
          // the lead product sooner: its office's output goes with the hired seats (the split is kept)
          let hired = numberOrZero(office.numEmployees);
          if (!hired) {
            hired = base;
          }
          let value = made * secondsLeft + next * Math.max(0, secondsLeft - lagH(want.name) * 3600);
          let devPart = 0;
          if (isMain && lead && lead.ownerDivision === want.name) {
            devPart = developmentGain(lead, evenLift(size / hired), evenLift((size + stepSeats) / hired));
          }
          value = value + devPart;
          // a research division's seats bring every study on its list sooner: its rate goes with the sum of sqrt(seats)
          // (Division.ts:477), so a study due at t comes at t / r, its gain live from then on inside the hours left
          if (lab && Array.isArray(lab.list)) {
            let rootSum = 0;
            for (const [otherCity, otherOffice] of Object.entries(offices)) {
              rootSum = rootSum + Math.sqrt(numberOrZero(otherOffice.size) + stepsAt(`${want.name}|${otherCity}`));
            }
            const speedUp = (rootSum - Math.sqrt(size) + Math.sqrt(size + stepSeats)) / Math.max(1e-9, rootSum);
            const hoursLeft = secondsLeft / 3600;
            let sooner = 0;
            for (const goal of lab.list) {
              let gain = 0;
              if (goal.reachH > 0) {
                gain = goal.gainPerH * (Math.min(hoursLeft, goal.reachH) - Math.min(hoursLeft, goal.reachH / speedUp));
              }
              sooner = sooner + gain;
            }
            value += sooner;
          }
          value += (qual - seatCostS * stepSeats) * secondsLeft;
          return {
            price: officeSizeCost(size, stepSeats, officeCost),
            perS,
            value,
            seats: stepSeats,
            first: ahead,
            why: `${want.name} ${city} to ${size + stepSeats}`,
          };
        },
        take: (quote) => {
          ctx.spend(quote.price);
          ctx.officeSteps.set(key, stepsAt(key) + quote.seats);
        },
      });
    }
  }
  // a city earns its division's revenue in proportion to its seats (even output a seat; read per-city sales
  // if storage misprices)
  function cityRev(want, city) {
    const offices = valueOrIfFalsy(divisions[want.name].offices, {});
    const totalSeats = seatsOf(offices);
    if (totalSeats > 0) {
      return (divRev(want.name) * sellWorth(ctx, want, city) * numberOrZero(valueOrIfFalsy(offices[city], {}).size)) / totalSeats;
    }
    return 0;
  }
  // while private every quote adds what it moves the offer
  const scale = offerScale(ctx);
  function withOfferValue(quote) {
    if (!quote) {
      return quote;
    }
    return { ...quote, value: quote.value + scale * (315e3 * numberOrZero(quote.perS) - quote.price / 3) };
  }
  function withOffer(lever) {
    if (scale > 0) {
      return {
        ...lever,
        quote: (left) => {
          return withOfferValue(lever.quote(left));
        },
      };
    }
    return lever;
  }
  const allLevers = levers.concat(storageLevers(ctx, secondsLeft, cityRev), designLevers(ctx));
  return allLevers.map(withOffer);
}

/** True for a finished product whose effective rating is held under its rating. */
function isHeldUnderRating(product) {
  if (!(Number(product.developmentProgress) >= 100)) {
    return false;
  }
  return Number(product.effectiveRating) < 0.999 * Number(product.rating);
}

/**
 * Revenue a second three more seats in a feeder office add through the quality of what it makes. A product's
 * effective rating is min(rating, avgQlt x sqrt(rating)), avgQlt = (1 + sum of its inputs' quality) / inputs
 * (Division.ts:901-930), and revenue goes with it, so a product held under its rating sells in proportion to avgQlt.
 * The feeder's output quality carries engineer output / 90 (Division.ts:677-680), linear in seats. Only consumers in
 * the same city, whose finished products are held under their rating, count (a city's share of a consumer's
 * revenue is taken as even; read per-city product sales if feeders misprice).
 */
export function feederQualityPerSecond(ctx, want, city, office, divRev) {
  const made = valueOrIfFalsy(want.data.producedMaterials, []);
  const size = numberOrZero(office.size);
  const engineers = numberOrZero(valueOrIfFalsy(office.employeeProductionByJob, {}).Engineer);
  if (!made.length || !(size > 0) || !(engineers > 0)) {
    return 0;
  }
  const qualityStep = ((engineers / size) * SEATS) / 90;
  let perS = 0;
  for (const consumer of valueOrIfFalsy(ctx.openProducts, [])) {
    const division = ctx.divisions[consumer.name];
    const inputs = Object.keys(valueOrIfFalsy(consumer.data.requiredMaterials, {}));
    if (!division) {
      continue;
    }
    if (!inputs.some((input) => made.includes(input))) {
      continue;
    }
    if (!valueOrIfFalsy(division.offices, {})[city]) {
      continue;
    }
    const products = Object.values(valueOrIfFalsy(division.products, {}));
    const held = products.some(isHeldUnderRating);
    if (!held) {
      continue;
    }
    const mats = valueOrIfFalsy(valueOrIfFalsy(division.materials, {})[city], {});
    let qualitySum = 0;
    for (const input of inputs) {
      qualitySum = qualitySum + numberOrZero(valueOrIfFalsy(mats[input], {}).quality);
    }
    const average = (1 + qualitySum) / inputs.length;
    perS += (divRev(consumer.name) / Math.max(1, Object.keys(division.offices).length)) * (qualityStep / inputs.length) / Math.max(1e-9, average);
  }
  return perS;
}

/** designMult or advMult for a spend: 1 + spend^0.1 / 100. */
function spendMult(amount) {
  return 1 + Math.pow(Math.max(0, amount), 0.1) / 100;
}

function designWorth(amount) {
  return Math.pow(spendMult(amount), PRODUCT_POWER);
}

function marketingWorth(amount) {
  return Math.pow(spendMult(amount), 1.5);
}

/**
 * Design and marketing for this pass's new products (setup.js productSection leaves them at the floor in
 * ctx.pendingMakes): each doubles while it beats the other levers. designMult = 1 + D^0.1/100 multiplies quality and
 * worth ~ quality^1.975; advMult = 1 + A^0.1/100 multiplies the markup limit and the demand
 * (capped at 100), worth ~ advMult^1.5 (Product.ts:147, 195-201);
 * V is the product's life revenue.
 */
export function designLevers(ctx) {
  const out = [];
  const parts = [
    [3, "design", designWorth],
    [4, "marketing", marketingWorth],
  ];
  for (const make of valueOrIfFalsy(ctx.pendingMakes, [])) {
    const action = make.action;
    for (const [argIndex, label, worth] of parts) {
      out.push({
        quote: () => {
          const amount = numberOrZero(action.args[argIndex]);
          if (amount > 0) {
            return {
              price: amount,
              value: make.lifeRevenue * (worth(2 * amount) - worth(amount)),
              perS: 0,
              why: `${action.args[2]} ${label} to ${(2 * amount / 1e9).toFixed(1)}b`,
            };
          }
          return null;
        },
        take: (quote) => {
          action.args[argIndex] = 2 * quote.price;
          action.cost += quote.price;
          ctx.spend(quote.price);
        },
      });
    }
  }
  return out;
}

/** One call per office for the seats the loop tallied. */
export function flushOffices(ctx) {
  const officeCost = officeOpenCost(ctx.corpConstants);
  for (const [key, step] of valueOrIfFalsy(ctx.officeSteps, [])) {
    if (!(step > 0)) {
      continue;
    }
    const [name, city] = key.split("|");
    const office = valueOrIfFalsy(valueOrIfFalsy(ctx.divisions[name].offices, {})[city], {});
    const size = numberOrZero(office.size);
    const why = `${name} ${city} office to ${size + step}: its seats pay back over the hours left`;
    ctx.add(
      "grow",
      "officeSize",
      [name, city, step],
      officeSizeCost(size, step, officeCost),
      why,
    );
  }
  ctx.officeSteps = new Map();
}
