// plan/corp/office.js: the people side of a decide pass: tea and parties (B), staffing (D),
// growth (E4: plan/corp/allocate.js prices every lever) and research (G), plus nextStudy/marketTa2PointsShort.
// The decide locals live on `ctx` (setup.js makeCtx); the test-corp checks pin the arithmetic and order.
// Gotchas: pure, 0 GB. Imports data/money/children only (the game refuses circular imports).
// The action is "study", never the ns leaf name. Budget fractions are defaults.

import { JOB_NAMES, STUDY_NAMES, STUDY_ORDER, studyCost, jobPlan, jobsMatchPlan, partyCost, liveHoursShare, hoursToFinish, businessOutput } from "/plan/corp/data.js";
import { studyGain, pointLossPerSecond, shelvesOf } from "/plan/corp/research.js";
import { isLab } from "/plan/corp/lab.js";
import { bestMainSplit, firstProduct, leadProduct, developmentGain, developmentMinutesLeft, evenLift, divisionStats } from "/plan/corp/jobs.js";
import { allocate, corpLevers, flushOffices, growthPriced, offerScale, seatElasticity } from "/plan/corp/allocate.js";
import { teaQuote, partyQuote, performanceMultiplier, internSeats, withInterns } from "/plan/corp/welfare.js";
import { numberOrIfFalsy, numberOrZero, valueOrIfFalsy } from "/core/helpers.js";

/**
 * The next research to buy in a division, or null. Never drain the pool (rating and quality
 * are built from it): stat research under a fifth, production under a tenth. TA.I/II go as a
 * pair once the pool holds twice their cost (four times for a material division). With
 * `customTa` a material division skips the pair: taPrice already prices its sales.
 * lead(name): the share of the gain this buyer earns, 1 when omitted (studySection: the lead over its industry's lab).
 */
export function nextStudy(table, {
  makesProducts,
  researched = {},
  researchHeld: rp = 0,
  statFraction = 0.2,
  prodFraction = 0.1,
  afford = Infinity,
  industryRev = 0,
  data = null,
  shelves = null,
  lossPerS = null,
  at = {},
  lead = null,
}) {
  function has(name) {
    return researched[name] === true;
  }
  // stat and production studies go best value per point first: a prerequisite is worth its best child, at both prices
  let studies = {};
  if (table && table.studies) {
    studies = table.studies;
  }
  function gain(name) {
    const studyValue = studyGain(
      name,
      studies[name],
      makesProducts,
      data,
      shelves,
      at,
    );
    let leadShare = 1;
    if (lead) {
      leadShare = lead(name);
    }
    return studyValue * leadShare;
  }
  function childrenOf(name) {
    return Object.keys(studies).filter((child) => String(valueOrIfFalsy(studies[child].parent, "")) === name);
  }
  function gainOf(name) {
    return Math.max(gain(name), ...childrenOf(name).map(gain));
  }
  // points held are worth quality to the payer and to every sale made from its output (research.js pointLossPerSecond): with
  // revenues known, the industry's gain less that loss, in $/s; else the gain alone
  function net(name, points) {
    if (!(industryRev > 0)) {
      return gain(name);
    }
    const industryGain = industryRev * gain(name);
    let loss = 0;
    if (lossPerS) {
      loss = lossPerS(points);
    }
    return industryGain - loss;
  }
  function perPointOf(name, cost) {
    let ownValue = 0;
    if (cost > 0) {
      ownValue = net(name, cost) / cost;
    }
    const childValues = childrenOf(name).map((child) => {
      const points = cost + numberOrZero(studies[child].cost);
      if (points > 0) {
        return net(child, points) / points;
      }
      return 0;
    });
    return Math.max(ownValue, ...childValues);
  }
  let best = null;
  for (const entry of STUDY_ORDER) {
    let info = null;
    if (table && table.studies) {
      info = table.studies[entry.name];
    }
    if (!info) {
      continue;
    }
    if (info.productOnly && !makesProducts) {
      continue;
    }
    if (has(entry.name)) {
      continue;
    }
    const parent = String(valueOrIfFalsy(info.parent, ""));
    if (parent && !has(parent)) {
      continue;
    }
    const cost = numberOrZero(info.cost);
    // the buyer pays from its own pool: the thresholds read the industry's (studySection)
    if (cost > afford) {
      if (entry.kind === "core") {
        return null;
      }
      continue;
    }
    if (entry.kind === "core") {
      if (rp >= cost * 2) {
        return { name: entry.name, cost, why: "the laboratory raises every later research point by a tenth" };
      }
      return null;
    }
    // the TA pair rides the value ranking for every industry: the game's Market-TA.II beats our own pricer;
    // it never blocks the rest
    // priced (revenues known): the point loss is the price, no pool share on top (guards are never prices); the share
    // gates only the unpriced fallback
    let fraction = statFraction;
    if (entry.kind === "prod") {
      fraction = prodFraction;
    }
    const fits = industryRev > 0 || cost <= rp * fraction;
    // a dear item never blocks a cheap one behind it; among those that fit, the most gain a point wins
    const perPoint = perPointOf(entry.name, cost);
    if (fits && perPoint > 0 && (!best || perPoint > best.perPoint)) {
      let kindText = "production";
      if (entry.kind === "stat") {
        kindText = "employee stats";
      }
      best = {
        name: entry.name,
        cost,
        perPoint,
        why: `${kindText}: +${(gainOf(entry.name) * 100).toFixed(0)}% output for ${Math.round(cost / 1e3)}k points, the best value a point`,
      };
    }
  }
  if (!best) {
    return null;
  }
  return { name: best.name, cost: best.cost, why: best.why };
}

/**
 * Research points a division still needs before nextStudy buys Market-TA.II, 0 if owned.
 * Same rules as nextStudy so they can't drift (hacknet prices research hashes against it).
 */
export function marketTa2PointsShort(table, { researched = {}, researchHeld: rp = 0 }) {
  function has(name) {
    return researched[name] === true;
  }
  if (has(STUDY_NAMES.marketTaTwo)) {
    return 0;
  }
  const pool = Math.max(0, numberOrZero(rp));
  if (has(STUDY_NAMES.marketTaOne)) {
    return Math.max(0, studyCost(table, STUDY_NAMES.marketTaTwo) - pool);
  }
  // the pair rides the value ranking or the research division: the points short of both, the lab first
  const pair = studyCost(table, STUDY_NAMES.marketTaOne) + studyCost(table, STUDY_NAMES.marketTaTwo);
  let labCost = 0;
  if (!has(STUDY_NAMES.lab)) {
    labCost = studyCost(table, STUDY_NAMES.lab);
  }
  return Math.max(0, pair + labCost - pool);
}

/**
 * An office's share of its division's revenue a second, by seats. A product division before its first sale reads the
 * earners' mean (jobs.js firstProduct), or its tea and parties price at nothing (morale and energy sit near 75
 * through the first product's design).
 */
function officeRevS(division, office, ctx = null, name = null) {
  let totalSeats = 0;
  for (const anyOffice of Object.values(valueOrIfFalsy(division.offices, {}))) {
    totalSeats = totalSeats + numberOrZero(anyOffice.size);
  }
  let first = null;
  if (ctx && name) {
    first = firstProduct(ctx.divisions, name);
  }
  let revenue = Math.max(0, numberOrZero(division.lastCycleRevenue));
  if (!revenue) {
    if (first) {
      revenue = first.meanRevenuePerS;
    }
    else {
      revenue = 0;
    }
  }
  if (totalSeats > 0) {
    return (revenue * numberOrZero(office.size)) / totalSeats;
  }
  return 0;
}

/** B. Welfare, priced (plan/corp/welfare.js): tea or a party only when the output it restores beats its cost. */
export function welfareSection(ctx) {
  if (ctx.quietWindow) {
    return; // tea and parties are k = 1: none inside the offer's quiet window (the welfare lift tops them up before it)
  }
  const teaCost = numberOrIfFalsy(ctx.corpConstants.teaCostPerEmployee, 500e3);
  const horizonS = numberOrZero(ctx.hoursLeft) * 3600; // unknown hours: nothing priced, nothing bought
  for (const [divName, division] of Object.entries(ctx.divisions)) {
    for (const [city, office] of Object.entries(valueOrIfFalsy(division.offices, {}))) {
      const employees = numberOrZero(office.numEmployees);
      if (employees === 0) {
        continue;
      }
      const revS = officeRevS(
        division,
        office,
        ctx,
        divName,
      );
      const elasticity = seatElasticity(office);
      // the lead product's office: the minutes its energy and morale cut from the development count too (jobs.js)
      const lead = leadProduct(ctx);
      function devValue(quote) {
        if (lead && lead.ownerDivision === divName && city === ctx.mainCity) {
          return developmentGain(lead, evenLift(1), evenLift(quote.lift));
        }
        return 0;
      }
      const tea = teaQuote(
        office,
        revS,
        elasticity,
        horizonS,
        teaCost,
      );
      tea.value += devValue(tea);
      if (tea.value > tea.cost && ctx.funds - tea.cost >= ctx.reserve) {
        ctx.add(
          "welfare",
          "tea",
          [divName, city],
          tea.cost,
          `energy ${office.avgEnergy.toFixed(1)} of ${office.maxEnergy}: +2 is worth $${(tea.value / 1e6).toFixed(1)}m`,
        );
        ctx.spend(tea.cost);
      }
      const interns = numberOrZero(valueOrIfFalsy(office.employeeJobs, {}).Intern);
      const perHead = partyCost(
        office.avgMorale,
        office.maxMorale,
        performanceMultiplier(employees, interns),
        0,
        Infinity,
      );
      const party = partyQuote(
        office,
        revS,
        elasticity,
        horizonS,
        perHead,
      );
      party.value += devValue(party);
      if (party.value > party.cost && ctx.funds - party.cost >= ctx.reserve) {
        ctx.add(
          "welfare",
          "party",
          [divName, city, perHead],
          party.cost,
          `morale ${office.avgMorale.toFixed(1)} of ${office.maxMorale}: worth $${(party.value / 1e6).toFixed(1)}m`,
        );
        ctx.spend(party.cost);
      }
    }
  }
}

/** D. Hire to the office size and set the jobs for the division's role. */
export function staffSection(ctx) {
  const { divisions, mainCity } = ctx;
  for (const lab of Object.values(valueOrIfFalsy(ctx.labs, {}))) {
    ctx.notes.push(lab.why);
  }
  for (const want of ctx.wanted) {
    const division = divisions[want.name];
    if (!division) {
      continue;
    }
    for (const [city, office] of Object.entries(valueOrIfFalsy(division.offices, {}))) {
      const size = numberOrZero(office.size);
      const have = numberOrZero(office.numEmployees);
      // a research division puts every seat on R&D, through the offer's quiet window too: it makes nothing to lift
      const lab = isLab(ctx, want.name);
      let setup;
      if (lab) {
        setup = "lab";
      } else if (want.data.makesProducts) {
        if (city === mainCity) {
          setup = "main";
        }
        else {
          setup = "support";
        }
      } else {
        setup = "produce";
      }
      // the offer's quiet window staffs for profit: R&D adds no output and the offer reads ten cycles of asset growth
      // (the in-game guide's "Profit" setup)
      if (ctx.offerHush && !lab) {
        setup = "profit";
      }
      // the main office's split from the game's product formulas, unless the config pins one (plan/corp/jobs.js)
      let ratios = null;
      if (setup === "main") {
        ratios = bestMainSplit(size, want.data.ratingWeights);
      }
      let base;
      if (lab) {
        base = { ...jobPlan(0, setup), [JOB_NAMES.researchJob]: size };
      }
      else {
        base = jobPlan(size, setup, ratios);
      }
      // interns where they cost less output than holding energy and morale up with tea and parties (welfare.js); in the
      // lead product's office the output lost is its development's minutes, over the minutes left
      const keep = (size - Math.ceil(size / 9)) / Math.max(1, size);
      const lead = leadProduct(ctx);
      let lostPerS;
      if (lead && lead.ownerDivision === want.name && city === mainCity) {
        lostPerS = (lead.minuteValue * (developmentMinutesLeft(lead.by, lead.progress, evenLift(keep)) - lead.minutesLeft)) / (60 * lead.minutesLeft);
      } else {
        lostPerS = officeRevS(
          division,
          office,
          ctx,
          want.name,
        ) * (1 - Math.pow(keep, seatElasticity(office)));
      }
      const internCount = internSeats(size, lostPerS, numberOrIfFalsy(ctx.corpConstants.teaCostPerEmployee, 500e3));
      const plan = withInterns(base, internCount, JOB_NAMES.intern);
      const hire = Math.max(0, size - have);
      if (hire > 0 || !jobsMatchPlan(office.employeeJobs, plan)) {
        let why = `${want.name} ${city} moves to the ${setup} setup`;
        if (hire > 0) {
          why = `${want.name} ${city} hires ${hire} for the ${setup} setup`;
        }
        ctx.add(
          "office",
          "staff",
          [want.name, city, hire, plan],
          0,
          why,
        );
      }
    }
  }
}

/**
 * E4. The corp's own money goes through one loop (plan/corp/allocate.js) from the first profit reading:
 * every lever quotes its next step from the game's formulas and the loop buys the best value a dollar while it pays
 * back inside the hours left, plus what it moves the offer while private. No budget fractions, no seat caps.
 */
export function growthSection(ctx) {
  if (ctx.offerHush || !growthPriced(ctx)) {
    return;
  }
  const horizonSeconds = numberOrZero(ctx.hoursLeft) * 3600;
  let budgetMs = Infinity; // the pass time bound
  if (Number(ctx.configuration.passBudgetMs) > 0) {
    budgetMs = Number(ctx.configuration.passBudgetMs);
  }
  // a pass spends at most growth_pass_share of what is left: what lands is re-quoted next pass from the new snapshot
  let part = 1;
  if (Number(ctx.configuration.growth_pass_share) > 0) {
    part = Math.min(1, Number(ctx.configuration.growth_pass_share));
  }
  // public: funds and valuation buy nothing more, so growth spends them on every step that lifts profit
  // ...so does a private corp whose offer prices nothing (offerScale 0: no offer read, under the husk-free floor, a round
  // past list_after_round not yet listed): its funds wait on no round, so it spends the same way
  const spendAll = ctx.corporationInfo.public === true || offerScale(ctx) === 0;
  // ...and saves for its best step when profit reaches it inside save_seconds (ctx.saveCap): the money kept is carried in
  // mem.growthSaved, and no bribe takes it (finance.js bribeSection)
  const levers = corpLevers(ctx, horizonSeconds);
  const budget = ctx.budgetLeft() * part;
  let saveCap = Infinity;
  if (spendAll) {
    saveCap = ctx.saveCap;
  }
  const { saving, steps, cut } = allocate({
    levers,
    budget,
    planHorizonSeconds: horizonSeconds,
    profitPerS: ctx.profitPerSecond,
    budgetMs,
    spendAll,
    saveCap,
  });
  if (cut) {
    ctx.notes.push(`growth stopped at its ${budgetMs} ms bound after ${steps} buys: the next pass goes on from what landed`);
  }
  flushOffices(ctx);
  let growthSaved = 0;
  if (saving && spendAll) {
    growthSaved = ctx.budgetLeft();
  }
  ctx.lobeMemory.growthSaved = growthSaved;
  if (saving) {
    ctx.saveFor(saving.why, saving.price);
  }
}

/** G. Research, one per division per pass. */
export function studySection(ctx) {
  const { configuration: cfg, table } = ctx;
  // a research bought by one division lands in every division of its industry (Actions.ts:526-529): the thresholds
  // read the industry's pooled points and the richest division pays
  // points never pool: each division pays from its own, so each buys a different study this pass
  if (!ctx.shop) {
    return;
  }
  // a research division (plan/corp/lab.js) is one more buyer, from its own plan: its buys are owned before the earners pick
  const labBought = {};
  for (const [industry, lab] of Object.entries(valueOrIfFalsy(ctx.labs, {}))) {
    for (const name of lab.buys) {
      ctx.add(
        "study",
        "study",
        [lab.ownerDivision, name],
        0,
        `${lab.ownerDivision}: ${name}, for every ${industry} division (the research division)`,
      );
    }
    const bought = {};
    for (const name of lab.buys) {
      bought[name] = true;
    }
    labBought[industry] = bought;
  }
  const byIndustry = new Map();
  for (const want of ctx.wanted) {
    const division = ctx.divisions[want.name];
    if (!division || isLab(ctx, want.name)) {
      continue;
    }
    let group = byIndustry.get(want.industry);
    if (!group) {
      group = { pool: 0, revenueSum: 0, members: [] };
    }
    const rp = numberOrZero(division.researchPoints);
    const rev = Math.max(0, numberOrZero(division.lastCycleRevenue));
    group.pool += rp;
    group.revenueSum += rev;
    group.members.push({ want, researchHeld: rp, revenueSum: rev });
    byIndustry.set(want.industry, group);
  }
  const hoursLeft = numberOrZero(ctx.hoursLeft);
  for (const [industry, group] of byIndustry) {
    // an earner's study lands in the industry's lab's queue anyway (Actions.ts:526-529): its gain counts only for the hours
    // it comes ahead of the lab's turn (lab.js labPlan wait), while the points it spends are lost over every hour
    const wait = valueOrIfFalsy(valueOrIfFalsy(valueOrIfFalsy(ctx.labs, {})[industry], {}).wait, {});
    let lead = null;
    if (hoursLeft > 0) {
      lead = (name) => {
        if (Number.isFinite(wait[name])) {
          return Math.min(1, wait[name] / hoursLeft);
        }
        return 1;
      };
    }
    // the division a spend costs least pays first: little revenue riding on its quality, many points to spend
    group.members.sort((one, other) => one.revenueSum / Math.max(1, one.researchHeld) - other.revenueSum / Math.max(1, other.researchHeld));
    // shared across the industry, with this pass's lab buys
    const researched = { ...valueOrIfFalsy(ctx.researched[group.members[0].want.name], {}), ...labBought[industry] };
    let pool = group.pool;
    for (const { want, researchHeld: rp } of group.members) {
      const memberNames = group.members.map((member) => member.want.name);
      const shelves = shelvesOf(ctx.divisions, memberNames);
      const at = {
        fresh: liveHoursShare(numberOrZero(ctx.hoursLeft), hoursToFinish(ctx.divisions, ctx.lobeMemory, want.name)),
        businessPower: businessOutput(ctx.divisions[want.name]),
        stats: divisionStats(ctx, want.name),
      };
      const pick = nextStudy(table, {
        makesProducts: want.data.makesProducts,
        researched,
        researchHeld: pool,
        afford: rp,
        statFraction: Number(cfg.research_stat_fraction),
        prodFraction: Number(cfg.research_prod_fraction),
        industryRev: group.revenueSum,
        lossPerS: (cost) => {
          return pointLossPerSecond(ctx, want, cost);
        },
        lead,
        shelves,
        data: want.data,
        at,
      });
      if (!pick) {
        continue;
      }
      ctx.add(
        "study",
        "study",
        [want.name, pick.name],
        0,
        `${want.name}: ${pick.why} (every ${want.industry} division gets it)`,
      );
      researched[pick.name] = true; // the next division picks another; a child may follow its parent in the same batch
      pool -= pick.cost;
    }
  }
}
