// lobe/blade/city.js: the six cities and the move.
// Cities are ranked on the estimated population. The game rolls against the true count, but within one city every
// action shares the same factor.
// Calls: getCityEstimatedPopulation, getCityChaos, switchCity (4 GB each, billed by blade.js).

import { chooseCity, BLACKOP_BAR } from "/plan/blade/tactics.js";

/** Read the six cities every cityMs (population moves slowly). */
export function readCities(ns, st, cfg, now) {
  if (now - st.cityAt < cfg.cityMs && st.cities.length) {
    return;
  }
  st.cityAt = now;
  st.cities = st.CITIES.map((cityName) => ({
    name: cityName,
    pop: ns.bladeburner.getCityEstimatedPopulation(cityName),
    chaos: ns.bladeburner.getCityChaos(cityName),
  }));
}

/**
 * Move when another city wins by the margin. Not while the open black op's range reaches the bar: the op runs now or
 * after estimate work in this city, and a city that scores higher on its estimate may be the more over-estimated one,
 * whose low end is further under the bar. -> the move's why, or "".
 */
export function moveCity(ns, kit, st) {
  const blackOp = st.blackOp;
  if (!st.cities.length || (blackOp && blackOp.open && Number(blackOp.high) >= BLACKOP_BAR)) {
    return "";
  }
  const choice = chooseCity(st.cities, st.city);
  if (!choice.move) {
    return "";
  }
  if (!ns.bladeburner.switchCity(choice.city)) {
    return "";
  }
  const fromCity = st.city;
  st.city = choice.city;
  kit.decide("city", choice.city, { from: fromCity, score: Math.round(choice.score * 1000) / 1000 });
  return `moved to ${choice.city}`;
}
