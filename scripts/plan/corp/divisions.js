// plan/corp/divisions.js: which divisions the corp holds: the config's (legacy names matched), one more feeder while
// an input is bought on the market, one more product division when the gates agree, and the product cap.
// plan/corp/setup.js owns it and re-exports every name.
// Pure, 0 GB.

import { isHusk } from "/plan/corp/husk.js";
import { BOOST_MATERIALS, STUDY_NAMES, advertCost, nextDivisionName, divisionAge, maxDivisions } from "/plan/corp/data.js";
import { softwareDivision, isShowcase } from "/plan/corp/showcase.js";
import { inputsBought, buyingInputs, isDivisionStanding, feederCap, divisionSetupCost } from "/plan/corp/children.js";
import { isLab } from "/plan/corp/lab.js";
import { numberOrIfFalsy, valueOrIfFalsy } from "/core/helpers.js";

/** Money as whole billions, like "$12b". */
function billions(amount) {
  return `$${(amount / 1e9).toFixed(0)}b`;
}

/** The industry row of the table, or null when the table has none. */
function industryRow(table, industryName) {
  if (table && table.industries) {
    return table.industries[industryName];
  }
  return null;
}

/** The table's constants, or an empty object. */
function tableConstants(table) {
  if (table && table.constants) {
    return table.constants;
  }
  return {};
}

/** The config's product industry, or the first product division's industry. */
function productIndustry(cfg, named) {
  if (cfg.product_division_industry) {
    return String(cfg.product_division_industry);
  }
  return String(named[0].industry);
}

/** The materials a division moves: inputs, outputs and the four boosts. */
export function materialsOf(industry) {
  const names = new Set(BOOST_MATERIALS);
  let required = {};
  if (industry && industry.requiredMaterials) {
    required = industry.requiredMaterials;
  }
  for (const name of Object.keys(required)) {
    names.add(name);
  }
  let produced = [];
  if (industry && industry.producedMaterials) {
    produced = industry.producedMaterials;
  }
  for (const name of produced) {
    names.add(name);
  }
  return [...names];
}

/** The divisions the config asks for, in order, with their industry rows attached. */
export function wantedDivisions(cfg, table) {
  let list = [];
  if (Array.isArray(cfg.divisions)) {
    list = cfg.divisions;
  }
  const result = [];
  for (const entry of list) {
    const industryName = String(valueOrIfFalsy(entry.industry, ""));
    const wanted = {
      industry: industryName,
      name: String(valueOrIfFalsy(entry.name, "")),
      round: Math.max(1, numberOrIfFalsy(entry.round, 1)),
      support: entry.support === true,
      data: industryRow(table, String(valueOrIfFalsy(entry.industry, ""))),
    };
    if (wanted.industry && wanted.name && wanted.data) {
      result.push(wanted);
    }
  }
  return result;
}

/** A config entry's field as text, "" when the entry or the field is empty. */
function entryText(entry, field) {
  let text = "";
  if (entry && entry[field]) {
    text = entry[field];
  }
  return String(text);
}

/**
 * The config with each unopened division name matched to the oldest open division of its
 * industry no other entry names (Agri/Chem/Tob keep their names). The game keys every call
 * by name, so an unmatched config name would open a SECOND division of that industry.
 */
export function matchDivisionNames(cfg, divisions) {
  let list = [];
  if (cfg && Array.isArray(cfg.divisions)) {
    list = cfg.divisions;
  }
  const openDivisions = Object.entries(valueOrIfFalsy(divisions, {}));
  if (!list.length || !openDivisions.length) {
    return cfg;
  }
  const namedInConfig = new Set();
  for (const entry of list) {
    namedInConfig.add(entryText(entry, "name"));
  }
  const claimed = new Set();
  let changed = false;
  const mapped = [];
  for (const entry of list) {
    const name = entryText(entry, "name");
    if (!name || divisions[name]) {
      mapped.push(entry);
      continue;
    }
    const industry = entryText(entry, "industry");
    const candidates = [];
    for (const [divisionName, division] of openDivisions) {
      const sameIndustry = entryText(division, "industry") === industry;
      if (sameIndustry && !namedInConfig.has(divisionName) && !claimed.has(divisionName)) {
        candidates.push(divisionName);
      }
    }
    candidates.sort((first, second) => {
      const ageGap = divisionAge(first, industry) - divisionAge(second, industry);
      if (ageGap) {
        return ageGap;
      }
      const lengthGap = first.length - second.length;
      if (lengthGap) {
        return lengthGap;
      }
      return first.localeCompare(second);
    });
    const match = candidates[0];
    if (!match) {
      mapped.push(entry);
      continue;
    }
    claimed.add(match);
    changed = true;
    mapped.push({ ...entry, name: match });
  }
  if (changed) {
    return { ...cfg, divisions: mapped };
  }
  return cfg;
}

/** Every wanted division that makes products, config order (corp upgrades are shared, so a later one inherits half its cost). */
export function productDivisions(cfg, table) {
  return wantedDivisions(cfg, table).filter((wanted) => wanted.data.makesProducts);
}

/**
 * One more feeder division while something buys an input on the market. Production is
 * 0.05 x (ops^0.4 + eng^0.3): eight offices give 8x, one office eight times bigger 2.3x.
 * Public only, one at a time, never while a wanted division is unbuilt. -> entry or null.
 */
export function extraFeederDivision({
  configuration: cfg,
  table,
  divisions,
  wanted,
  isPublic,
  budget,
  notes = null,
  labs = {},
}) {
  if (!isPublic) {
    return null;
  }
  const cap = maxDivisions(cfg);
  // a Diner's slot is free: husk.js sells it for a wanted division
  let workingCount = 0;
  for (const divisionName of Object.keys(valueOrIfFalsy(divisions, {}))) {
    if (!isHusk(divisionName, cfg) && !/^Diner/.test(divisionName)) {
      workingCount += 1;
    }
  }
  if (workingCount >= cap || wanted.length >= cap) {
    return null;
  }
  if (wanted.some((want) => !divisions[want.name])) {
    return null;
  }
  // products first: a product's missing input is worth more than Agriculture's Chemicals
  const productsFirst = [...wanted];
  productsFirst.sort((first, second) => Number(second.data.makesProducts) - Number(first.data.makesProducts));
  const short = [];
  for (const want of productsFirst) {
    const division = divisions[want.name];
    if (!division) {
      continue;
    }
    if (isLab({ labs }, want.name)) {
      continue; // a research division's leftover standing buy is no shortage
    }
    for (const material of inputsBought(division, want.data)) {
      if (!short.includes(material)) {
        short.push(material);
      }
    }
  }
  if (!short.length) {
    return null;
  }
  for (const material of short) {
    // a feeder makes no products
    const makers = [];
    for (const want of wanted) {
      if (want.data.makesProducts) {
        continue;
      }
      const produced = valueOrIfFalsy(want.data.producedMaterials, []);
      if (produced.includes(material)) {
        makers.push(want);
      }
    }
    if (!makers.length) {
      continue;
    }
    const industry = makers[0].industry;
    const sameIndustry = wanted.filter((want) => want.industry === industry);
    // a product's feeder: the slots; a feeder's feeder: its ratio
    const ratioCap = feederCap(
      industry,
      wanted,
      table,
      numberOrIfFalsy(cfg.feeder_per_product, 2),
    );
    const perIndustry = Math.min(cap, ratioCap);
    const building = sameIndustry.find((want) => !isDivisionStanding(divisions[want.name]));
    if (building) {
      if (notes) {
        notes.push(`${material} is short and ${building.name} is still being built`);
      }
      return null;
    }
    if (sameIndustry.length >= perIndustry) {
      if (notes) {
        notes.push(`${material} is short and ${industry} is at its cap of ${perIndustry}`);
      }
      continue;
    }
    const data = table.industries[industry];
    const setup = divisionSetupCost(data, tableConstants(table));
    if (!(Number(budget) >= setup)) {
      if (notes) {
        notes.push(`${material} is short and another ${industry} costs ${billions(setup)}`);
      }
      return null;
    }
    const wantedNames = wanted.map((want) => want.name);
    const taken = new Set([...wantedNames, ...Object.keys(valueOrIfFalsy(divisions, {}))]);
    const name = nextDivisionName(industry, taken, makers[0].name);
    return {
      industry,
      name,
      round: makers[0].round,
      support: true,
      data,
      why: material,
    };
  }
  return null;
}

/** The product divisions to run: the config's, the extras opened earlier, and at most one more when public, under the cap,
 *  every held one standing (or TA.II owned without the custom pricer), none buying inputs, setup <= open_multiple x the cheapest advert. */
export function extraProductDivisions({
  configuration: givenConfig,
  table,
  divisions,
  researched,
  isPublic,
  budget,
  notes = null,
  round = 0,
  offer = 0,
  labs = {},
  hold = "",
}) {
  const cfg = matchDivisionNames(givenConfig, divisions);

  function addNote(reason) {
    if (notes) {
      notes.push(`no new product division yet: ${reason}`);
    }
  }

  const named = productDivisions(cfg, table);
  if (!named.length) {
    return named;
  }
  const extra = [];
  for (const [name, division] of Object.entries(valueOrIfFalsy(divisions, {}))) {
    if (named.some((wanted) => wanted.name === name)) {
      continue;
    }
    if (isHusk(name, cfg)) {
      continue;
    }
    let data = null;
    if (table && table.industries) {
      data = table.industries[String(valueOrIfFalsy(division.industry, ""))];
    }
    if (!data || !data.makesProducts) {
      continue;
    }
    extra.push({
      industry: String(division.industry),
      name,
      round: 4,
      support: false,
      data,
    });
  }
  extra.sort((first, second) => {
    const ageGap = divisionAge(first.name, first.industry) - divisionAge(second.name, second.industry);
    if (ageGap) {
      return ageGap;
    }
    return first.name.localeCompare(second.name);
  });
  const held = [...named, ...extra];
  const max = productDivisionCap(cfg, table, divisions);
  if (!isPublic) {
    return privateProductDivision({
      configuration: cfg,
      table,
      divisions,
      held,
      named,
      max,
      round,
      offer,
      budget,
      notes,
    });
  }
  // plan/corp/showcase.js
  const showcase = softwareDivision(
    cfg,
    table,
    divisions,
    held,
    budget,
    notes,
  );
  if (showcase) {
    return [...held, showcase];
  }
  if (held.length >= max || hold) {
    if (hold) {
      addNote(`${hold} opens first, as its industry's research division`);
    } else {
      addNote(`${held.length} of ${max} is the cap`);
    }
    return held;
  }
  const industry = productIndustry(cfg, named);
  const data = industryRow(table, industry);
  if (!data || !data.makesProducts) {
    return held;
  }
  let cheapestAdvert = Infinity;
  const runningDivisions = held.filter((wanted) => !isShowcase(cfg, wanted));
  for (const want of runningDivisions) {
    const division = divisions[want.name];
    if (!division) {
      addNote(`${want.name} is not open yet`);
      return held;
    }
    // the custom pricer prices from the first sale, so only "standing" gates (built one at a time)
    if (cfg.custom_ta2 === false) {
      const studies = valueOrIfFalsy(researched[want.name], {});
      if (studies[STUDY_NAMES.marketTaTwo] !== true) {
        addNote(`${want.name} is short of Market-TA.II, so it sells at production cost`);
        return held;
      }
    } else {
      if (!isDivisionStanding(division)) {
        addNote(`${want.name} is still being built`);
        return held;
      }
    }
    // a research division buys no adverts and its inputs are no shortage
    if (!isLab({ labs }, want.name)) {
      if (buyingInputs(division, want.data)) {
        addNote(`${want.name} is buying its inputs on the market, so the feeder divisions are behind`);
        return held;
      }
    }
    if (!isLab({ labs }, want.name)) {
      cheapestAdvert = Math.min(cheapestAdvert, advertCost(numberOrIfFalsy(division.numAdVerts, 0)));
    }
  }
  const setup = divisionSetupCost(data, tableConstants(table));
  const multiple = numberOrIfFalsy(cfg.product_division_open_multiple, 4);
  if (setup > multiple * cheapestAdvert) {
    addNote(`an advert level costs $${(cheapestAdvert / 1e9).toFixed(1)}b, so the money buys more where the divisions already are`);
    return held;
  }
  if (!(Number(budget) >= setup)) {
    addNote(`the setup costs ${billions(setup)}`);
    return held;
  }
  const heldNames = held.map((wanted) => wanted.name);
  const taken = new Set([...heldNames, ...Object.keys(valueOrIfFalsy(divisions, {}))]);
  const name = nextDivisionName(
    industry,
    taken,
    named[0].name,
    cfg.product_division_prefix,
  );
  const newDivision = {
    industry,
    name,
    round: 4,
    support: false,
    data,
  };
  return [...held, newDivision];
}

/**
 * Product division cap: product_divisions_max, or (fill) every slot the feeders cannot use; never past the slots the
 * feeders leave (the node's cap, lobe/corp.js max_divisions), so the want never holds a division the game would refuse.
 */
export function productDivisionCap(givenConfig, table, divisions) {
  const cfg = matchDivisionNames(givenConfig, divisions);
  const base = Math.max(0, numberOrIfFalsy(cfg.product_divisions_max, 0));
  if (base === 0) {
    return base;
  }
  const slots = maxDivisions(cfg);
  const flatCap = Math.max(1, numberOrIfFalsy(cfg.feeder_divisions_max, 1));
  const asWanted = [...wantedDivisions(cfg, table)];
  const count = {};
  for (const [name, division] of Object.entries(valueOrIfFalsy(divisions, {}))) {
    if (asWanted.some((wanted) => wanted.name === name)) {
      continue;
    }
    if (isHusk(name, cfg)) {
      continue;
    }
    let data = null;
    if (table && table.industries) {
      data = table.industries[String(valueOrIfFalsy(division.industry, ""))];
    }
    if (data) {
      asWanted.push({ industry: String(division.industry), name, data });
    }
  }
  for (const wanted of asWanted) {
    if (!wanted.data.makesProducts) {
      let soFar = 0;
      if (count[wanted.industry]) {
        soFar = count[wanted.industry];
      }
      count[wanted.industry] = soFar + 1;
    }
  }
  let feeders = 0;
  // a product's feeders at their per-product ratio (the extra-feeder gate's figure): without it a product's feeder read
  // Infinity, the flat cap reserved 6 Agriculture slots and the two products' own slots read taken
  for (const [industry, have] of Object.entries(count)) {
    const ratioCap = feederCap(
      industry,
      asWanted,
      table,
      numberOrIfFalsy(cfg.feeder_per_product, 2),
    );
    feeders += Math.max(have, Math.min(flatCap, ratioCap));
  }
  const free = Math.max(0, slots - feeders);
  if (cfg.product_divisions_fill === true) {
    return free;
  }
  return Math.min(base, free);
}

/**
 * One more product division before the listing, bought for the offer: valuation x
 * 1.1^((offices + warehouses)/12). Round 3+, while 10% of the offer >= multiple x setup.
 */
export function privateProductDivision({
  configuration: cfg,
  table,
  divisions,
  held,
  named,
  max,
  round,
  offer,
  budget,
  notes = null,
}) {
  const cap = Math.min(max, Math.max(0, numberOrIfFalsy(cfg.private_product_divisions_max, 0)));
  if (!(Number(round) >= 3)) {
    return held;
  }
  if (held.length >= cap) {
    return held;
  }
  for (const want of held) {
    if (!isDivisionStanding(divisions[want.name])) {
      return held;
    }
  }
  const industry = productIndustry(cfg, named);
  const data = industryRow(table, industry);
  if (!data || !data.makesProducts) {
    return held;
  }
  const setup = divisionSetupCost(data, tableConstants(table));
  const gain = numberOrIfFalsy(offer, 0) * 0.1;
  if (gain < numberOrIfFalsy(cfg.private_division_offer_multiple, 3) * setup) {
    return held;
  }
  if (!(Number(budget) >= setup * 0.5)) {
    if (notes) {
      notes.push(`a second product division would add ${billions(gain)} to the offer, and its ${billions(setup)} setup is not in hand yet`);
    }
    return held;
  }
  const heldNames = held.map((wanted) => wanted.name);
  const taken = new Set([...heldNames, ...Object.keys(valueOrIfFalsy(divisions, {}))]);
  const name = nextDivisionName(
    industry,
    taken,
    named[0].name,
    cfg.product_division_prefix,
  );
  if (notes) {
    notes.push(`${name} opens before the listing: six offices and six warehouses raise the valuation by a tenth, about ${billions(gain)} on this offer`);
  }
  const newDivision = {
    industry,
    name,
    round: 4,
    support: false,
    data,
  };
  return [...held, newDivision];
}
