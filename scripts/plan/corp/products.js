// plan/corp/products.js: section F, the products: one developing a division, the worst dropped on a full shelf,
// every finished one on sale, TA.II or the custom price per city, the price memory trimmed. plan/corp/setup.js owns
// it and re-exports productSection.
// Pure, 0 GB.

import { SELL_MAX, SELL_MARKET_PRICE, STUDY_NAMES, MARKET_TA_FORGET_MS, marketTaSwitchDue, nextProductName } from "/plan/corp/data.js";
import { marketTaPrice } from "/plan/corp/supply.js";
import { productDevelopmentHours, recordDevelopment } from "/plan/corp/jobs.js";
import { numberOrIfFalsy, objectOrEmptyIfFalsy, textOrEmptyIfFalsy } from "/core/helpers.js";

function billions(amount) {
  return `$${(amount / 1e9).toFixed(0)}b`;
}

function isFinished(product) {
  return Number(product.developmentProgress) >= 100;
}

function isDeveloping(product) {
  return Number(product.developmentProgress) < 100;
}

/** A finished product's revenue a second: this division's per finished product, else the best product division's. */
export function productRevenuePerSecond(ctx, div, finishedCount) {
  let own = 0;
  if (finishedCount > 0) {
    own = Math.max(0, numberOrIfFalsy(div.lastCycleRevenue, 0)) / finishedCount;
  }
  if (own > 0) {
    return own;
  }
  let wantedList = ctx.wanted;
  if (!wantedList) {
    wantedList = [];
  }
  let best = 0;
  for (const want of wantedList) {
    const division = objectOrEmptyIfFalsy(ctx.divisions)[want.name];
    if (!division || !want.data.makesProducts) {
      continue;
    }
    let done = 0;
    for (const product of Object.values(objectOrEmptyIfFalsy(division.products))) {
      if (isFinished(product)) {
        done += 1;
      }
    }
    if (done > 0) {
      best = Math.max(best, numberOrIfFalsy(division.lastCycleRevenue, 0) / done);
    }
  }
  return best;
}

/** Whether this division has researched Market-TA.II. */
function hasTa2(researched, name) {
  const studies = researched[name];
  if (!studies) {
    return studies;
  }
  return studies[STUDY_NAMES.marketTaTwo] === true;
}

/** Puts every finished product on sale, switches Market-TA.II on, or sets the custom price per city. */
function sellFinished(ctx, wanted, div, finished, worst, ta2) {
  const { lobeMemory: mem, now, mainCity } = ctx;
  for (const product of finished) {
    if (product === worst) {
      continue;
    }
    if (textOrEmptyIfFalsy(product.desiredSellPrice) === "" || textOrEmptyIfFalsy(product.desiredSellAmount) === "") {
      const reason = `${product.name} is finished, rating ${Number(product.rating).toFixed(0)}`;
      ctx.add(
        "sellProduct",
        "sellProd",
        [wanted.name, mainCity, product.name, SELL_MAX, SELL_MARKET_PRICE, true],
        0,
        reason,
      );
    }
    const key = `${wanted.name}/${product.name}`;
    if (ta2 && marketTaSwitchDue(mem, key, now)) {
      ctx.add(
        "sellProduct",
        "taProd",
        [wanted.name, product.name, true],
        0,
        "Market-TA.II on the product",
      );
      if (!mem.marketTaTwoSetAt) {
        mem.marketTaTwoSetAt = {};
      }
      mem.marketTaTwoSetAt[key] = now;
    }
    if (!ctx.customTa || ta2) {
      continue;
    }
    for (const [city, stock] of Object.entries(objectOrEmptyIfFalsy(div.productStock))) {
      if (!stock) {
        continue;
      }
      const here = stock[product.name];
      if (!here || !(Number(here.productionCost) > 0)) {
        continue;
      }
      const cityKey = `${key}/${city}`;
      const reading = {
        stored: here.stored,
        actual: here.actualSellAmount,
        referencePrice: here.productionCost,
        production: here.productionAmount,
        markupCap: 0,
        standing: here.desiredSellPrice,
        cycles: ctx.cycles,
      };
      const answer = marketTaPrice(mem.customTaPrices[cityKey], reading);
      answer.state.at = now;
      mem.customTaPrices[cityKey] = answer.state;
      if (answer.price > 0) {
        const markup = (answer.price / Number(here.productionCost)).toFixed(1);
        const reason = `${product.name} in ${city} at ${markup}x cost: the price Market-TA.II would set`;
        ctx.add(
          "sellProduct",
          "sellProd",
          [wanted.name, city, product.name, SELL_MAX, String(answer.price), false],
          0,
          reason,
        );
      }
    }
  }
}

/** Starts the next product: design and marketing priced on its life revenue, else a share of the funds. */
function startNextProduct(ctx, cfg, wanted, div, products, finished, max) {
  const mainCity = ctx.mainCity;
  // life revenue: revenue a finished product x life; a product sells until it is the shelf's worst, (slots - 1)
  // measured development times with one always developing, product_life_hours until measured
  const perProduct = productRevenuePerSecond(ctx, div, finished.length);
  const devH = productDevelopmentHours(ctx.lobeMemory, wanted.name);
  const hoursLeft = numberOrIfFalsy(ctx.hoursLeft, 0);
  let lifeGuess;
  if (devH) {
    lifeGuess = Math.max(1, max - 1) * devH;
  } else {
    lifeGuess = numberOrIfFalsy(cfg.product_life_hours, 3);
  }
  const lifeH = Math.min(hoursLeft, lifeGuess);
  let lifeRevenue = 0;
  if (perProduct > 0 && lifeH > 0) {
    lifeRevenue = perProduct * 3600 * lifeH;
  }
  const floor = numberOrIfFalsy(cfg.product_invest_min, 0);
  // priced: from the floor, plan/corp/allocate.js designLevers doubles them while they pay; else a fraction of funds
  const priced = lifeRevenue > 0;
  let design;
  let marketing;
  if (priced) {
    design = floor;
    marketing = floor;
  } else {
    const investShare = numberOrIfFalsy(cfg.product_invest_fraction, 0.01);
    design = Math.max(floor, ctx.funds * investShare);
    marketing = Math.max(floor, ctx.funds * investShare);
  }
  const room = ctx.budgetLeft(); // what the sections before this one left (finance.js order)
  if (design + marketing > room) {
    const scale = room / (design + marketing);
    design = Math.floor(design * scale);
    marketing = Math.floor(marketing * scale);
  }
  if (!(design > 0 && marketing > 0)) {
    return;
  }
  const productNames = products.map((product) => product.name);
  const name = nextProductName(wanted.name, productNames, wanted.industry);
  let reason;
  if (priced) {
    reason = `${name}: design and marketing priced on ${billions(lifeRevenue)} of life revenue`;
  } else {
    reason = `${name}: a new product is nearly always better than the old ones`;
  }
  ctx.add(
    "product",
    "make",
    [wanted.name, mainCity, name, design, marketing],
    design + marketing,
    reason,
  );
  ctx.spend(design + marketing);
  if (priced) {
    if (!ctx.pendingMakes) {
      ctx.pendingMakes = [];
    }
    ctx.pendingMakes.push({ action: ctx.out[ctx.out.length - 1], lifeRevenue: lifeRevenue });
  }
}

/**
 * F: per product division, one product developing at a time, the worst dropped on a full
 * shelf, every finished one on sale, TA.II switched on once researched, else the custom
 * price per city. Then the price memory forgets entries unpriced for MARKET_TA_FORGET_MS.
 */
export function productSection(ctx) {
  const { configuration: cfg, divisions, researched, lobeMemory: mem, now, mainCity } = ctx;
  for (const wanted of ctx.openProducts) {
    const div = divisions[wanted.name];
    const products = Object.entries(objectOrEmptyIfFalsy(div.products)).map(([name, product]) => ({ name, ...product }));
    const finished = products.filter(isFinished);
    ctx.productsFinished += finished.length;
    const developing = products.some(isDeveloping);
    recordDevelopment(
      mem,
      wanted.name,
      products.find(isDeveloping),
      now,
    );
    const ta2 = hasTa2(researched, wanted.name);
    const max = numberOrIfFalsy(div.maxProducts, 3); // a sell op after the drop throws "Invalid product name" (CHILD_ORDER)
    let worst = null;
    if (!developing && products.length >= max) {
      const byRating = finished.slice();
      byRating.sort((first, second) => Number(first.rating) - Number(second.rating));
      worst = byRating[0];
    }
    sellFinished(
      ctx,
      wanted,
      div,
      finished,
      worst,
      ta2,
    );
    if (developing) {
      continue;
    }
    if (products.length >= max) {
      if (worst) {
        const reason = `${worst.name} is the lowest rated of ${products.length}, and the shelf is full`;
        ctx.add(
          "product",
          "drop",
          [wanted.name, worst.name],
          0,
          reason,
        );
      }
    } else if (!ctx.quietWindow && div.offices && div.offices[mainCity]) { // design and marketing are k = 2: none in the window
      startNextProduct(
        ctx,
        cfg,
        wanted,
        div,
        products,
        finished,
        max,
      );
    }
  }
  // forget price memory not updated for MARKET_TA_FORGET_MS (products that are gone)
  for (const [key, at] of Object.entries(objectOrEmptyIfFalsy(mem.marketTaTwoSetAt))) {
    if (typeof at === "number" && now - at > MARKET_TA_FORGET_MS) {
      delete mem.marketTaTwoSetAt[key];
    }
  }
  for (const [key, state] of Object.entries(mem.customTaPrices)) {
    if (!state || typeof state !== "object") {
      delete mem.customTaPrices[key];
    } else if (!Number.isFinite(Number(state.at))) {
      state.at = now;
    } else if (now - Number(state.at) > MARKET_TA_FORGET_MS) {
      delete mem.customTaPrices[key];
    }
  }
}
