// worker/corp/office.js: staffs an office. 41.60 GB (hireEmployee, setJobAssignment at
// 20 GB each). Hire and assign are one op: a hire lands Unassigned, and jobs set first leave
// a seat empty. Every job to zero, then each to its count: setJobAssignment moves people
// between Unassigned and one job and throws when Unassigned runs short.
// Args: id, JSON [{operationName, args}]: staff (division, city, hires, {job: count}) -> {hired, placed}.
// Answers once on CORP_REPLY: done {results: [{operationName, ok, value|error}], failed}; a failed op
// never stops the rest.

import { runOps } from "/core/ops.js";
import { numberOrIfFalsy } from "/core/helpers.js";

const FROM = "worker:corp-office";

function perform(ns, op, args) {
  if (op === "staff") {
    const division = String(args[0]);
    const city = String(args[1]);
    const hireCount = Math.max(0, Math.floor(numberOrIfFalsy(args[2], 0)));
    let plan = {};
    if (args[3] && typeof args[3] === "object") {
      plan = args[3];
    }
    let hired = 0;
    for (let i = 0; i < hireCount; i += 1) {
      if (!ns.corporation.hireEmployee(division, city)) {
        break;
      }
      hired += 1;
    }
    const jobs = Object.keys(plan);
    for (const job of jobs) {
      ns.corporation.setJobAssignment(
        division,
        city,
        job,
        0,
      );
    }
    let placed = 0;
    for (const job of jobs) {
      const count = Math.max(0, Math.floor(numberOrIfFalsy(plan[job], 0)));
      if (count > 0 && ns.corporation.setJobAssignment(
        division,
        city,
        job,
        count,
      )) {
        placed += count;
      }
    }
    return { hired, placed };
  }
  throw new Error(`unknown op ${op}`);
}

/** @param {NS} ns */
export async function main(ns) {
  await runOps(ns, FROM, perform);
}
