// worker/corp/study.js: buys research and adverts. 41.60 GB (research, hireAdVert at
// 20 GB each). Both are bought per division and rarely, hence one file. The op is `study`:
// a bare `research` identifier anywhere in a caller bills it 20 GB.
// Args: id, JSON [{operationName, args}]: study (division, research name) | advert (division).
// Answers once on CORP_REPLY: done {results: [{operationName, ok, value|error}], failed}; a failed op
// never stops the rest, the lobe judges each answer alone.

import { runOps } from "/core/ops.js";

const FROM = "worker:corp-study";

function perform(ns, op, args) {
  if (op === "study") {
    return ns.corporation.research(String(args[0]), String(args[1]));
  }
  if (op === "advert") {
    return ns.corporation.hireAdVert(String(args[0]));
  }
  throw new Error(`unknown op ${op}`);
}

/** @param {NS} ns */
export async function main(ns) {
  await runOps(ns, FROM, perform);
}
