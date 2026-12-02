// lobe/sleeve/assign.js: which body does what (the sleeve lobe's one rule). Pure, 0 GB.
// A Bladeburner request seats its bodies first, at any shock, as shock scales none of what it pays. The karma request
// also takes a body at any shock, the most shocked free one (sleeve karma is not scaled by shock, SleeveCrimeWork.ts:47).
// Other bodies recover while their shock is over the switch, then work the brain's requests in order. A rep request
// gets one body (the game allows one body per faction), the karma request gets Homicide and a stat request the gym.
// Spare bodies under the switch join karma or the gym, and the rest recover.
// The switch: recovering for dt loses b dt of output (b the shock bonus) and lifts b by r dt / 100 for the R seconds left,
// r the recovery task's extra rate (SleeveRecoveryWork.ts:12-17, 0.001 a second at int 0). So a body recovers while
// shock > 100 - r R: 100 - 3.6 x hours left. Bodies entering BitNode 10 at shock 25 work at once.

import { GYMS, COMBAT_SKILLS, NO_WORK, workTypes } from "/core/names.js";
import { shockRates, skillLevels, bestWorkType } from "/lobe/sleeve/rates.js";
import { numberOrIfFalsy } from "/core/helpers.js";

const BLADE = { infiltrate: "Infiltrate Synthoids" };
const RECOVERY = { kind: "recovery", request: "", why: "shock over the switch" };

/** The brain's requests as rows, in its order. Unknown kinds stay out (answered unsupported). */
export function requestRows(requests) {
  const rows = [];
  let list = [];
  if (Array.isArray(requests)) {
    list = requests;
  }
  for (const request of list) {
    if (!request || typeof request.kind !== "string") {
      continue;
    }
    let idValue = request.kind;
    if (request.id) {
      idValue = request.id;
    }
    const id = String(idValue);
    let works = false;
    if (request.kind === "rep" && typeof request.faction === "string" && !NO_WORK.includes(request.faction)
      && workTypes(request.faction).length > 0) {
      works = true;
    }
    if (request.kind === "blade" && BLADE[request.action]) {
      rows.push({
        id: id,
        kind: "blade",
        action: request.action,
        slots: Math.max(1, numberOrIfFalsy(request.slots, 1)),
      });
    } else if (works) {
      rows.push({
        id: id,
        kind: "faction",
        faction: request.faction,
        favor: numberOrIfFalsy(request.favor, 0),
        slots: 1,
      });
    } else if (request.kind === "karma") {
      rows.push({ id: id, kind: "karma", slots: 1 });
    } else if (request.kind === "stat" && COMBAT_SKILLS.includes(request.name)) {
      rows.push({
        id: id,
        kind: "gym",
        stat: request.name,
        slots: 1,
      });
    }
  }
  return rows;
}

/** The shock over which the body recovers, with `hours` left in the node. */
export function recoveryShockLevel(body, hours) {
  const intelligence = skillLevels(body)["intelligence"];
  return 100 - shockRates(intelligence).recovery * 3600 * Math.max(0, numberOrIfFalsy(hours, 0));
}

/** The body's task row for a request row, or null when it cannot fill it. ctx = {nodeRep, sf15, refused, safe}. */
export function taskForRequest(body, row, ctx) {
  if (row.kind === "blade") {
    return { kind: "blade", action: BLADE[row.action], why: `blade ${row.action}` };
  }
  if (row.kind === "faction") {
    let refusedTable = {};
    if (ctx.refused) {
      refusedTable = ctx.refused;
    }
    let refusedTypes = [];
    if (refusedTable[row.faction]) {
      refusedTypes = refusedTable[row.faction];
    }
    const best = bestWorkType(
      body,
      row.favor,
      ctx.nodeRep,
      workTypes(row.faction),
      refusedTypes,
      ctx.sf15,
    );
    if (best.perS > 0) {
      return {
        kind: "faction",
        target: row.faction,
        type: best.type,
        why: `${row.faction} ${best.type}`,
      };
    }
    return null;
  }
  if (row.kind === "karma") {
    return { kind: "crime", target: "Homicide", why: "karma" };
  }
  // the gym costs money: none while the brain is down. The best gym in the body's city (a node start puts it in Sector-12)
  const gymsHere = Object.entries(GYMS).filter(([, gymInfo]) => gymInfo.city === body.city);
  gymsHere.sort(([, first], [, second]) => second.expMult - first.expMult);
  const gym = gymsHere[0];
  if (row.kind === "gym" && gym && !ctx.safe) {
    return {
      kind: "gym",
      target: gym[0],
      stat: row.stat,
      why: `${row.stat} for us`,
    };
  }
  return null;
}

/** Every body a task row {kind, ..., request, why}, in list order. ctx also has hoursLeft. */
export function assignSleeves(list, queue, ctx) {
  const rows = queue.map((row) => ({ ...row }));
  const plans = list.map(() => null);
  // Rep scales with the shock bonus, so each row in the brain's order takes the free body with the lowest shock. The body
  // already on a row's faction keeps that seat until another body is lower by at least 1 point.
  function shockOf(index) {
    return numberOrIfFalsy(list[index].shock, 0);
  }
  const byShock = list.map((sleeveRow, index) => index);
  byShock.sort((first, second) => {
    const difference = shockOf(first) - shockOf(second);
    if (difference) {
      return difference;
    }
    return first - second;
  });
  // true when the body already works for this row's faction
  function holdsSeat(index, row) {
    if (row.kind !== "faction") {
      return false;
    }
    const task = list[index].task;
    if (!task) {
      return false;
    }
    return task.kind === "faction" && task.target === row.faction;
  }
  function sortKey(index, row) {
    if (row.kind === "karma") {
      return -shockOf(index);
    }
    let seatBonus = 0;
    if (holdsSeat(index, row)) {
      seatBonus = 1;
    }
    return shockOf(index) - seatBonus;
  }
  function isTired(index) {
    return shockOf(index) > recoveryShockLevel(list[index], ctx.hoursLeft);
  }
  function takesAnyShock(row) {
    return row.kind === "blade" || row.kind === "karma";
  }
  function seatRows(pick) {
    for (const row of rows.filter(pick)) {
      const free = byShock.filter((index) => {
        if (plans[index]) {
          return false;
        }
        if (takesAnyShock(row)) {
          return true;
        }
        return !isTired(index);
      });
      free.sort((first, second) => {
        const difference = sortKey(first, row) - sortKey(second, row);
        if (difference) {
          return difference;
        }
        return holdsSeat(first, row) - holdsSeat(second, row);
      });
      for (const index of free) {
        if (row.slots <= 0) {
          break;
        }
        const plan = taskForRequest(list[index], row, ctx);
        if (plan) {
          row.slots -= 1;
          plans[index] = { ...plan, request: row.id };
        }
      }
    }
  }
  seatRows((row) => row.kind === "blade");
  seatRows((row) => row.kind !== "blade");
  for (const index of byShock) {
    if (!plans[index] && isTired(index)) {
      plans[index] = RECOVERY;
    }
  }
  for (const row of rows) {
    // a second body adds to these
    if (row.kind === "karma" || row.kind === "gym") {
      row.slots = Infinity;
    }
  }
  seatRows((row) => row.kind === "karma" || row.kind === "gym");
  return plans.map((plan) => {
    if (plan) {
      return plan;
    }
    return { ...RECOVERY, why: "no request for it" };
  });
}

/** The lobe's answer to one request (kit.answerRequests handler): granted with the bodies on it, else why not. */
export function answerRequest(req, plans) {
  function requestIdOf() {
    let idValue = req.kind;
    if (req.id) {
      idValue = req.id;
    }
    return String(idValue);
  }
  const bodiesOn = plans.filter((plan) => plan.request === requestIdOf()).length;
  if (bodiesOn) {
    return {
      granted: true,
      amount: bodiesOn,
      why: `${bodiesOn} on it`,
      hours: 0,
    };
  }
  let why = "no body can serve it";
  if (plans.some((plan) => plan === RECOVERY)) {
    why = "the free bodies recover";
  }
  return {
    granted: false,
    amount: 0,
    why: why,
    hours: null,
  };
}
