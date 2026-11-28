// plan/corp/lab.js: the research division. Points never pool and a study lands in the whole
// industry (Actions.ts:526-529), so in every industry with two divisions the second researches for all: every seat
// on R&D, nothing made or sold, and every study that adds a gain bought as its points allow, the one that pays most
// first, then the cheapest. The earners buy too, each study priced against its points' quality (plan/corp/office.js).
// Once the industry owns every study it earns like the rest. Pure, 0 GB.

import { STUDY_ORDER, divisionAge, nextDivisionName, maxDivisions, isLab, liveHoursShare, hoursToFinish, businessOutput } from "/plan/corp/data.js";
import { studyGain, shelvesOf } from "/plan/corp/research.js";
import { isHusk } from "/plan/corp/husk.js";
import { divisionSetupCost } from "/plan/corp/children.js";
import { firstProduct, divisionStats } from "/plan/corp/jobs.js";
import { isFiniteNumber, numberOrZero, valueOrIfFalsy } from "/core/helpers.js";

/** A study's unowned chain, root first and the study last; null when a link is missing from the table. */
function chainOf(name, studies, owned) {
  const chain = [];
  let at = name;
  for (let i = 0; at && owned[at] !== true && i < 20; i += 1) {
    if (!studies[at]) {
      return null;
    }
    chain.unshift(at);
    at = String(valueOrIfFalsy(studies[at].parent, ""));
  }
  return chain;
}

/** The points a list of studies costs. */
function pointsFor(studyNames, studies) {
  let total = 0;
  for (const study of studyNames) {
    total = total + numberOrZero(studies[study].cost);
  }
  return total;
}

/**
 * A research division's next buy: every STUDY_ORDER study that adds a gain (product-only ones where the industry makes
 * products), each with the parents it needs. `first` is the goal that pays most over the hours left, chosen once
 * (revPerH: the earners' revenue an hour); after it, the cheapest chain. Unknown rate or hours: the cheapest, no first.
 * -> {done: true} when nothing is left, else {done, target, step, stepCost, cost, gainPerH, reachH (null unknown), first,
 * list, wait}: list is every goal in buy order (the goal, then the cheapest left) as {gainPerH, reachH}, its points summed;
 * wait is each queued study's reach the same way, by name.
 */
export function labPlan({
  studies = {},
  researched = {},
  makesProducts = false,
  data = null,
  researchHeld: rp = 0,
  researchPerH: rpPerH = 0,
  hoursLeft = 0,
  revPerH = 0,
  first = null,
  shelves = null,
  at = {},
}) {
  const goals = [];
  for (const { name } of STUDY_ORDER) {
    const info = studies[name];
    if (!info || researched[name] === true || (info.productOnly && !makesProducts)) {
      continue;
    }
    const gain = studyGain(
      name,
      info,
      makesProducts,
      data,
      shelves,
      at,
    );
    let chain = null;
    if (gain > 0) {
      chain = chainOf(name, studies, researched);
    }
    if (!chain) {
      continue;
    }
    const needsProducts = chain.some((study) => studies[study].productOnly && !makesProducts);
    if (needsProducts) {
      continue;
    }
    goals.push({
      name,
      gain,
      chain,
      cost: pointsFor(chain, studies),
    });
  }
  if (!goals.length) {
    return { done: true };
  }

  function reachHours(goal) {
    if (rpPerH > 0) {
      return Math.max(0, goal.cost - rp) / rpPerH;
    }
    return null;
  }
  function goalValue(goal) {
    return revPerH * goal.gain * Math.max(0, hoursLeft - reachHours(goal));
  }

  let pick = valueOrIfFalsy(goals.find((goal) => goal.name === first), null);
  if (!pick && !first && rpPerH > 0 && hoursLeft > 0 && revPerH > 0) {
    for (const goal of goals) {
      let pickValue = 0;
      if (pick) {
        pickValue = goalValue(pick);
      }
      if (goalValue(goal) > pickValue) {
        pick = goal;
      }
    }
    if (pick) {
      first = pick.name;
    }
  }
  if (!pick) {
    pick = goals[0];
    for (let i = 1; i < goals.length; i++) {
      if (goals[i].cost < pick.cost) {
        pick = goals[i];
      }
    }
  }
  const step = pick.chain[0];

  // the whole list in buy order: each goal's unowned chain added to the points before it; wait: each study's hours to its turn
  const owned = { ...researched };
  const list = [];
  const wait = {};
  function pointsLeft(goal) {
    const unowned = goal.chain.filter((study) => !owned[study]);
    return pointsFor(unowned, studies);
  }
  function cheapestLeft() {
    let cheapest = null;
    for (const goal of goals) {
      if (owned[goal.name]) {
        continue;
      }
      if (!cheapest || pointsLeft(goal) < pointsLeft(cheapest)) {
        cheapest = goal;
      }
    }
    return cheapest;
  }
  let goal = pick;
  let points = 0;
  while (goal) {
    const unowned = goal.chain.filter((study) => !owned[study]);
    for (const study of unowned) {
      points += numberOrZero(studies[study].cost);
      owned[study] = true;
      wait[study] = reachHours({ cost: points });
    }
    list.push({ gainPerH: revPerH * goal.gain, reachH: reachHours({ cost: points }) });
    goal = cheapestLeft();
  }
  return {
    done: false,
    target: pick.name,
    step,
    stepCost: numberOrZero(studies[step].cost),
    cost: pick.cost,
    gainPerH: revPerH * pick.gain,
    reachH: reachHours(pick),
    first,
    list,
    wait,
  };
}

/** One pass of a research division's buys: labPlan's step while the points cover it. -> the last labPlan plus {buys}. */
export function labPass(input) {
  const owned = { ...valueOrIfFalsy(input.researched, {}) };
  const buys = [];
  let rp = numberOrZero(input.researchHeld);
  let first = valueOrIfFalsy(input.first, null);
  let plan = null;
  for (let i = 0; i <= STUDY_ORDER.length; i += 1) {
    plan = labPlan({
      ...input,
      researched: owned,
      researchHeld: rp,
      first,
    });
    first = valueOrIfFalsy(plan.first, first);
    if (plan.done || !(rp >= plan.stepCost)) {
      break;
    }
    buys.push(plan.step);
    owned[plan.step] = true;
    rp -= plan.stepCost;
  }
  return { ...plan, first, buys };
}

// isLab lives in data.js (husk.js reads it too and cannot import this file: a cycle); its importers keep this path
export { isLab };

/**
 * The research divisions this pass: {industry: {ownerDivision, buys, why, ...labPlan}}. In an industry with two or more
 * divisions open, the second oldest is chosen once (mem.labs, by name) and kept: a re-pick would strand its points. At
 * one division the role ends; an industry that owns every study has none (its divisions all earn). Measures each
 * division's points an hour in mem.researchRate from the rise since the last pass (a fall is a purchase: no reading).
 * ctx: wanted, divisions, researched, table, mem, now, hoursLeft.
 */
export function labsFor(ctx) {
  const mem = valueOrIfFalsy(ctx.lobeMemory, {});
  mem.researchSeen = valueOrIfFalsy(mem.researchSeen, {});
  const seen = mem.researchSeen;
  mem.researchRate = valueOrIfFalsy(mem.researchRate, {});
  const rate = mem.researchRate;
  let picks = {};
  if (mem.labs && typeof mem.labs === "object") {
    picks = mem.labs;
  }
  mem.labs = picks;

  const groups = new Map();
  for (const want of valueOrIfFalsy(ctx.wanted, [])) {
    const division = valueOrIfFalsy(ctx.divisions, {})[want.name];
    if (!division) {
      continue;
    }
    const rp = numberOrZero(division.researchPoints);
    const previous = seen[want.name];
    if (previous && isFiniteNumber(ctx.now) && ctx.now > previous[0] && rp > previous[1]) {
      rate[want.name] = ((rp - previous[1]) / (ctx.now - previous[0])) * 3.6e6;
    }
    seen[want.name] = [ctx.now, rp];
    const group = valueOrIfFalsy(groups.get(want.industry), []);
    groups.set(want.industry, [...group, want]);
  }

  const out = {};
  for (const [industry, open] of groups) {
    if (open.length < 2) {
      delete picks[industry];
      continue;
    }
    open.sort((one, other) => {
      const ageDifference = divisionAge(one.name, industry) - divisionAge(other.name, industry);
      if (ageDifference) {
        return ageDifference;
      }
      return one.name.localeCompare(other.name);
    });
    let kept = null;
    if (picks[industry] && open.some((want) => want.name === picks[industry].ownerDivision)) {
      kept = picks[industry];
    }
    let pick = kept;
    if (!pick) {
      pick = { ownerDivision: open[1].name };
    }
    picks[industry] = pick;

    // before the industry's first sale its studies price on a prior, or the lab never gets a seat
    const earner = open.find((want) => want.name !== pick.ownerDivision);
    let first = null;
    if (earner) {
      first = firstProduct(ctx.divisions, earner.name);
    }
    let earnedPerS = 0;
    for (const want of open) {
      let revenue = 0;
      if (want.name !== pick.ownerDivision) {
        revenue = Math.max(0, numberOrZero(ctx.divisions[want.name].lastCycleRevenue));
      }
      earnedPerS = earnedPerS + revenue;
    }
    if (!earnedPerS) {
      if (first) {
        earnedPerS = first.meanRevenuePerS;
      }
      else {
        earnedPerS = 0;
      }
    }
    const revPerH = earnedPerS * 3600;

    // a study lands in every division of the industry: what any of them owns, the industry owns
    const researched = {};
    for (const want of open) {
      Object.assign(researched, valueOrIfFalsy(valueOrIfFalsy(ctx.researched, {})[want.name], {}));
    }

    const earnerNames = open.filter((want) => want.name !== pick.ownerDivision).map((want) => want.name);
    const shelves = shelvesOf(ctx.divisions, earnerNames);
    const hoursLeft = numberOrZero(ctx.hoursLeft);
    let at = {};
    if (earner) {
      at = {
        fresh: liveHoursShare(hoursLeft, hoursToFinish(ctx.divisions, mem, earner.name)),
        businessPower: businessOutput(ctx.divisions[earner.name]),
        stats: divisionStats(ctx, earner.name),
      };
    }
    const plan = labPass({
      studies: valueOrIfFalsy(ctx.table, {}).studies,
      researched,
      makesProducts: Boolean(open[0].data.makesProducts),
      data: open[0].data,
      shelves,
      researchHeld: numberOrZero(ctx.divisions[pick.ownerDivision].researchPoints),
      researchPerH: rate[pick.ownerDivision],
      hoursLeft,
      revPerH,
      first: valueOrIfFalsy(pick.first, null),
      at,
    });
    if (plan.first) {
      pick.first = plan.first;
    }
    if (plan.done && !plan.buys.length) {
      continue;
    }
    let goal;
    if (plan.done) {
      goal = "its last study";
    } else {
      let reachText = "";
      if (isFiniteNumber(plan.reachH)) {
        reachText = `, ${plan.reachH.toFixed(1)} h`;
      }
      goal = `${plan.target} (${Math.round(plan.cost / 1e3)}k points${reachText})`;
    }
    out[industry] = { ownerDivision: pick.ownerDivision, ...plan, why: `${pick.ownerDivision} is ${industry}'s research division, every seat on R&D: next ${goal}` };
  }
  return out;
}

/**
 * After listing, a kept industry with one division opens its second as its research division, ahead of the division
 * fill: one at a time, nothing wanted unopened, a study left to buy, and a slot free or a husk to give one (husk.js
 * claims it). -> the wanted entry or null.
 */
export function labToOpen({
  configuration: cfg,
  table,
  divisions,
  wanted,
  researched,
}) {
  const names = Object.keys(valueOrIfFalsy(divisions, {}));
  if (wanted.some((want) => !divisions[want.name])) {
    return null;
  }
  const slotFree = names.length < maxDivisions(cfg) || names.some((name) => isHusk(name, cfg));
  if (!slotFree) {
    return null;
  }
  for (const one of wanted) {
    if (wanted.some((want) => want !== one && want.industry === one.industry)) {
      continue;
    }
    const plan = labPlan({
      studies: table.studies,
      researched: valueOrIfFalsy(valueOrIfFalsy(researched, {})[one.name], {}),
      makesProducts: Boolean(one.data.makesProducts),
      data: one.data,
    });
    if (plan.done) {
      continue;
    }
    const takenNames = new Set([...wanted.map((want) => want.name), ...names]);
    return { ...one, name: nextDivisionName(one.industry, takenNames, one.name), support: !one.data.makesProducts };
  }
  return null;
}

/**
 * The pass's research divisions into ctx.labs. A lone division's second joins ctx.wanted when the budget holds its
 * setup, as the fill's does (an unopened division reads the corp unbuilt). -> its name, which holds the fill.
 */
export function labSection(ctx) {
  ctx.labs = labsFor(ctx);
  // rule: from round 4 private too, the recipe's divisions built, so the studies land before the products need them;
  // outside the offer's window and a strike
  const early = Number(ctx.offerRound) >= 4 && !ctx.offerHush && valueOrIfFalsy(ctx.lobeMemory, {}).snipeHold == null;
  let lab = null;
  if (ctx.corporationInfo && (ctx.corporationInfo.public === true || early)) {
    lab = labToOpen(ctx);
  }
  if (!lab) {
    return "";
  }
  const setup = divisionSetupCost(lab.data, valueOrIfFalsy(ctx.corpConstants, {}));
  if (!(ctx.budgetLeft() >= setup)) {
    ctx.notes.push(`${lab.name}, ${lab.industry}'s research division, waits for its $${(setup / 1e9).toFixed(0)}b setup`);
  } else {
    ctx.wanted.push(lab);
    ctx.notes.push(`opening ${lab.name}, ${lab.industry}'s research division: every seat on R&D buys the studies every ${lab.industry} division gets`);
  }
  return lab.name;
}
