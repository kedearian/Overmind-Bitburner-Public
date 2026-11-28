// plan/corp/storage.js: warehouse levels and Smart Storage as allocator levers (they replace the round
// warehouse targets and the leftover warehouse buyer). Boosts fill a share of each warehouse, so a city's production
// goes with storage^boostPower (plan/corp/research.js, Division.ts:128-133) and revenue with production (materials)
// or its sqrt (products under TA.II). The new space costs the boosts that fill it: the city's held boosts at market
// price, scaled to the added space, count in the price (boostSection buys them the next pass). Pure, 0 GB.

import { BOOST_MATERIALS, warehouseUpgradeCost, upgradePrice } from "/plan/corp/data.js";
import { boostPower } from "/plan/corp/research.js";
import { numberOrIfFalsy, numberOrZero, valueOrIfFalsy } from "/core/helpers.js";

const SMART = "Smart Storage";
const LEVELS_A_PASS = 60; // each warehouse level is its own game call

/** Revenue share a storage ratio adds in a division (products: sqrt of production). */
function gainAt(want, ratio, power) {
  if (want.data.makesProducts) {
    return Math.sqrt(Math.pow(ratio, power)) - 1;
  }
  return Math.pow(ratio, power) - 1;
}

/** The boosts a city's warehouse holds, at market price. */
function boostValue(division, city) {
  const materials = valueOrIfFalsy(valueOrIfFalsy(division.materials, {})[city], {});
  let total = 0;
  for (const name of BOOST_MATERIALS) {
    const stored = numberOrZero(valueOrIfFalsy(materials[name], {}).stored);
    const price = numberOrZero(valueOrIfFalsy(materials[name], {}).marketPrice);
    total = total + stored * price;
  }
  return total;
}

/** A new city's boost fill: the mean a warehouse level of what its industry's cities hold (a new warehouse is level 1). */
export function cityFill(ctx, want) {
  const perLevel = [];
  for (const [name, division] of Object.entries(valueOrIfFalsy(ctx.divisions, {}))) {
    if (String(division.industry) !== want.industry || name === want.name) {
      continue;
    }
    for (const [city, warehouse] of Object.entries(valueOrIfFalsy(division.warehouses, {}))) {
      if (warehouse) {
        perLevel.push(boostValue(division, city) / Math.max(1, numberOrIfFalsy(warehouse.level, 1)));
      }
    }
  }
  if (!perLevel.length) {
    return 0;
  }
  let sum = 0;
  for (const value of perLevel) {
    sum = sum + value;
  }
  return sum / perLevel.length;
}

/**
 * Levers {quote, take} for every warehouse's next level and for Smart Storage. cityRev(want, city): the revenue a second
 * a city earns its division. secondsLeft: the seconds left.
 */
export function storageLevers(ctx, secondsLeft, cityRev) {
  const { table, levels, divisions } = ctx;
  const houses = [];
  for (const want of ctx.wanted) {
    const division = divisions[want.name];
    const power = boostPower(want.data);
    if (!division || power === null) {
      continue;
    }
    for (const [city, warehouse] of Object.entries(valueOrIfFalsy(division.warehouses, {}))) {
      if (warehouse) {
        houses.push({
          divisionWant: want,
          divisionRead: division,
          city,
          boostWeight: power,
          level: Math.max(1, numberOrIfFalsy(warehouse.level, 1)),
        });
      }
    }
  }
  let calls = 0;
  const levers = houses.map((house) => ({
    quote: () => {
      if (calls >= LEVELS_A_PASS) {
        return null;
      }
      const ratio = (house.level + 1) / house.level; // size goes with the level (Warehouse.updateSize)
      const perS = cityRev(house.divisionWant, house.city) * gainAt(house.divisionWant, ratio, house.boostWeight);
      const cost = warehouseUpgradeCost(house.level, 1);
      return {
        price: cost + boostValue(house.divisionRead, house.city) * (ratio - 1),
        cost,
        perS,
        value: perS * secondsLeft,
        why: `${house.divisionWant.name} ${house.city} warehouse to ${house.level + 1}`,
      };
    },
    take: (quote) => {
      ctx.add(
        "warehouse",
        "levelWarehouse",
        [house.divisionWant.name, house.city, 1],
        quote.cost,
        `${quote.why}: room for the boosts that lift production`,
      );
      ctx.spend(quote.cost);
      ctx.owed += quote.price - quote.cost; // the fill it priced stays for boostSection's next pass: empty space lifts nothing
      house.level += 1;
      calls += 1;
    },
  }));
  const benefit = numberOrZero(valueOrIfFalsy(valueOrIfFalsy(table.upgrades, {})[SMART], {}).benefit);
  if (benefit > 0 && houses.length) {
    levers.push({
      quote: () => {
        const level = numberOrZero(levels[SMART]);
        const ratio = (1 + benefit * (level + 1)) / (1 + benefit * level);
        let perS = 0;
        for (const house of houses) {
          perS = perS + cityRev(house.divisionWant, house.city) * gainAt(house.divisionWant, ratio, house.boostWeight);
        }
        let fill = 0;
        for (const house of houses) {
          fill = fill + boostValue(house.divisionRead, house.city) * (ratio - 1);
        }
        const cost = upgradePrice(table, SMART, level);
        return {
          price: cost + fill,
          cost,
          perS,
          value: perS * secondsLeft,
          why: `${SMART} to ${level + 1}`,
        };
      },
      take: (quote) => {
        ctx.add(
          "grow",
          "level",
          [SMART],
          quote.cost,
          `${quote.why}: every warehouse holds more boosts`,
        );
        ctx.spend(quote.cost);
        ctx.owed += quote.price - quote.cost;
        levels[SMART] = numberOrZero(levels[SMART]) + 1;
      },
    });
  }
  return levers;
}
