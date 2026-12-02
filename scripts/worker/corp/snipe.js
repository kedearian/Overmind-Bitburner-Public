// worker/corp/snipe.js: Facade, the sniper drone. The warehouse-first spike in one run,
// so no child can miss a slot between its steps. 71.60 GB (purchaseWarehouse, expandCity,
// acceptInvestmentOffer at 20 GB each, getInvestmentOffer 10; nextUpdate bills 0, RamCostGenerator.ts:79/492).
// A face that never existed, keeping books that are not quite real.
// Never name a local `run`: the analyzer bills it as ns.run (+1 GB). No expandIndustry here (+20 GB): a new division,
// a husk included, is opened by the expand child, which runs earlier in the same pass (plan/corp/children.js CHILD_ORDER).
// Steps: the offer now is the base; a warehouse in every city of every division (no office: Actions.ts:406-416 lets it,
// and Division.ts:139-148 counts it only once the office stands); the next START; every office and nothing else, so
// all divisions spike in one cycle; the next START books the spike (Corporation.ts:136-176); accept the given round at
// >= minSpike x base, else re-read for EXTRA more STARTs, then quit without a sale.
// Args: id, JSON [{operationName: "run", args: [{divisions: [{name, cities}], minSpike, round}]}]. Answers once on CORP_REPLY:
// done {results: [{operationName, ok, value|error}], failed}; value {base, round, offers, accepted, raised, cycles, houses, offices, why}.

import { runOps } from "/core/ops.js";
import { numberOrIfFalsy } from "/core/helpers.js";

const FROM = "worker:corp-snipe";
const EXTRA = 2; // the mean is flat for ten cycles once full, and falls n/(n+1) a cycle at founding: two re-reads are plenty

/**
 * Wait for the next processed START. nextUpdate resolves with the state just processed, after its
 * books, valuation and incrementState (Corporation.ts:178-184; NetscriptFunctions/Corporation.ts:808-813).
 */
async function nextStart(ns) {
  while ((await ns.corporation.nextUpdate()) !== "START") {
    // PURCHASE .. SALE: not a new cycle
  }
}

/** Every [division, city] pair the drone works on, in order. */
function sitesOf(plan) {
  const sites = [];
  let divisions = [];
  if (Array.isArray(plan.divisions)) {
    divisions = plan.divisions;
  }
  for (const division of divisions) {
    let cities = [];
    let divisionCities = division;
    if (division) {
      divisionCities = division.cities;
    }
    if (Array.isArray(divisionCities)) {
      cities = division.cities;
    }
    for (const city of cities) {
      sites.push([String(division.name), String(city)]);
    }
  }
  return sites;
}

async function strike(ns, plan) {
  const corp = ns.corporation;
  const sites = sitesOf(plan);
  const minSpike = numberOrIfFalsy(plan.minSpike, 5);
  const round = numberOrIfFalsy(plan.round, 1);
  const base = corp.getInvestmentOffer();
  const out = {
    base: base.funds,
    round,
    offers: [],
    accepted: false,
    raised: 0,
    cycles: 0,
    houses: 0,
    offices: 0,
    why: "",
  };
  if (base.round !== round || !(base.funds > 0)) {
    return { ...out, why: `offer is round ${base.round}, not ${round}` };
  }
  // purchaseWarehouse returns quietly on a standing warehouse or short funds (Actions.ts:407-408); houses counts the buys tried
  for (const [divisionName, city] of sites) {
    try {
      corp.purchaseWarehouse(divisionName, city);
      out.houses += 1;
    } catch {
      // the lobe reads the count
    }
  }
  if (!out.houses) {
    // their expand child failed: the lobe retries
    return { ...out, why: "no warehouse landed: the divisions are missing" };
  }
  await nextStart(ns);
  out.cycles += 1;
  for (const [divisionName, city] of sites) {
    try {
      corp.expandCity(divisionName, city);
      out.offices += 1;
    } catch {
      // the lobe reads the count
    }
  }
  // expandCity throws on short funds (Actions.ts:122-124); with no office landed the drone answers at once
  if (!out.offices) {
    return { ...out, why: "no office landed: short funds" };
  }
  for (let i = 0; i <= EXTRA; i++) {
    await nextStart(ns);
    out.cycles += 1;
    const offer = corp.getInvestmentOffer();
    out.offers.push(offer.funds);
    if (offer.round !== round) {
      return { ...out, why: `round ${round} was taken elsewhere` };
    }
    if (offer.funds >= minSpike * base.funds) {
      out.accepted = corp.acceptInvestmentOffer() === true;
      if (out.accepted) {
        out.raised = offer.funds;
      } else {
        out.raised = 0;
      }
      // flavor only: a 25 s toast (0 GB, RamCostGenerator.ts:678) never fails the accept it reports
      if (out.accepted) {
        try {
          const raisedText = (offer.funds / 1e12).toFixed(1);
          ns.toast(`We took round ${round} for $${raisedText}t through the Facade. They will never see our face.`, ns.enums.ToastVariant.SUCCESS, 25000);
        } catch {
          // no toast
        }
      }
      let why;
      if (out.accepted) {
        why = "spike taken";
      } else {
        why = "the game refused the accept";
      }
      return { ...out, why };
    }
  }
  return { ...out, why: `no spike: best ${Math.max(...out.offers)} under ${minSpike} x ${base.funds}` };
}

/** @param {NS} ns */
export async function main(ns) {
  await runOps(ns, FROM, (unusedNs, op, args) => {
    if (op !== "run") {
      throw new Error(`unknown op ${op}`);
    }
    let plan = args[0];
    if (!plan) {
      plan = {};
    }
    return strike(ns, plan);
  });
}
