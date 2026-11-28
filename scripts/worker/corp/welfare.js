// worker/corp/welfare.js: tea and parties. 41.60 GB (buyTea, throwParty at 20 GB each).
// Morale and energy multiply every production number; never let them slip. Free coffee
// keeps the human units compliant.
// Args: id, JSON [{operationName, args}]: tea (division, city) -> boolean | party (division, city,
// cost per employee) -> the party multiplier.
// Answers once on CORP_REPLY: done {results: [{operationName, ok, value|error}], failed}; a failed op
// never stops the rest, the lobe judges each answer alone.

import { runOps } from "/core/ops.js";
import { numberOrIfFalsy } from "/core/helpers.js";

const FROM = "worker:corp-welfare";

// The game refuses without a throw (no funds, or the office is already served: Actions.ts:403-423): false and 0
// are failed ops, so the lobe never counts them paid.
function landed(value, what) {
  if (!value) {
    throw new Error(`${what} refused`);
  }
  return value;
}

function perform(ns, op, args) {
  if (op === "tea") {
    return landed(ns.corporation.buyTea(String(args[0]), String(args[1])), "tea");
  }
  if (op === "party") {
    const multiplier = ns.corporation.throwParty(String(args[0]), String(args[1]), numberOrIfFalsy(args[2], 0));
    return landed(multiplier, "party");
  }
  throw new Error(`unknown op ${op}`);
}

/** @param {NS} ns */
export async function main(ns) {
  await runOps(ns, FROM, perform);
}
