// worker/corp/finance.js: accepts investors, lists the company, sets dividends. 61.60 GB
// (acceptInvestmentOffer, goPublic, issueDividends at 20 GB each), the biggest corp child,
// but a run makes these calls a few times in total and a big host is never missing by then.
// Args: id, JSON [{operationName, args}]: accept () -> boolean | public (shares to issue, 0) |
// dividends (rate 0..1).
// Answers once on CORP_REPLY: done {results: [{operationName, ok, value|error}], failed}; a failed op
// never stops the rest, the lobe judges each answer alone.

import { runOps } from "/core/ops.js";
import { numberOrIfFalsy } from "/core/helpers.js";

const FROM = "worker:corp-finance";

function perform(ns, op, args) {
  if (op === "accept") {
    // a refused offer answers false, no throw: a failed op, never counted raised
    if (!ns.corporation.acceptInvestmentOffer()) {
      throw new Error("offer refused");
    }
    return true;
  }
  if (op === "public") {
    return ns.corporation.goPublic(numberOrIfFalsy(args[0], 0));
  }
  if (op === "dividends") {
    return ns.corporation.issueDividends(numberOrIfFalsy(args[0], 0));
  }
  throw new Error(`unknown op ${op}`);
}

/** @param {NS} ns */
export async function main(ns) {
  await runOps(ns, FROM, perform);
}
