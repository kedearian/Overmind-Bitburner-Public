// plan/corp/showcase.js: the Software showcase: a public corp always holds one Software
// division, so its trans names show on the corp card. It opens only once its setup plus one product's design
// and marketing are at most software_free_share of the funds: after the rounds, near free. Pure, 0 GB.

import { DIVISION_NAMES, nextDivisionName, maxDivisions } from "/plan/corp/data.js";
import { divisionSetupCost } from "/plan/corp/children.js";
import { numberOrZero, objectOrEmptyIfFalsy } from "/core/helpers.js";

const SHOWCASE = "Software";

/** True for the showcase: it buys its Hardware on the market by design, so it never holds the Tobacco fill. */
export function isShowcase(cfg, want) {
  return cfg.software_division === true && want.industry === SHOWCASE;
}

/** The Software division to open now (never two, never past max_divisions), or null. */
export function softwareDivision(cfg, table, divisions, held, budget, notes = null) {
  if (cfg.software_division !== true) {
    return null;
  }
  const all = Object.values(objectOrEmptyIfFalsy(divisions));
  const haveOne = all.some((division) => String(division.industry) === SHOWCASE);
  if (haveOne || held.some((want) => want.industry === SHOWCASE)) {
    return null;
  }
  if (all.length >= maxDivisions(cfg)) {
    return null;
  }
  let data = null;
  if (table && table.industries) {
    data = table.industries[SHOWCASE];
  }
  if (!data) {
    return null;
  }
  let constants = {};
  if (table && table.constants) {
    constants = table.constants;
  }
  const setupCost = divisionSetupCost(data, constants);
  const cost = setupCost + 2 * numberOrZero(cfg.product_invest_min);
  const freeBudget = numberOrZero(cfg.software_free_share) * numberOrZero(budget);
  if (!(cost <= freeBudget)) {
    return null;
  }
  const first = DIVISION_NAMES[SHOWCASE][0];
  const heldNames = held.map((want) => want.name);
  const taken = new Set([...heldNames, ...Object.keys(objectOrEmptyIfFalsy(divisions))]);
  let name = first;
  if (taken.has(first)) {
    name = nextDivisionName(SHOWCASE, taken, first);
  }
  if (notes) {
    notes.push(`${name} opens: Software costs under ${cfg.software_free_share} of the funds now`);
  }
  return {
    industry: SHOWCASE,
    name,
    round: 4,
    support: false,
    data,
  };
}
