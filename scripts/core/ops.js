// core/ops.js: the op loop every corp action child runs. Args in (id, JSON [{operationName, args}]), each op through the
// child's own perform(ns, op, args), one `done` on CORP_REPLY: {results: [{operationName, ok, value|error}], failed}.
// A thrown or unknown op lands in results and the rest still run: the lobe judges each answer alone.
// 0 GB: names no ns function (ns.args is a property), so a child pays only for the ns.corporation.* names in
// its own perform. The game bills a leaf name once per file closure, which is why perform stays in the child:
// one shared table would charge every child for all of them.

import { sendReply } from "/core/ports.js";

/** Run every op of ns.args[1] through perform (sync or async), then answer once as `from`. */
export async function runOps(ns, from, perform) {
  let idArg = ns.args[0];
  if (idArg === null || idArg === undefined) {
    idArg = "";
  }
  const id = String(idArg);
  let ops = [];
  try {
    let opsArg = ns.args[1];
    if (opsArg === null || opsArg === undefined) {
      opsArg = "[]";
    }
    ops = JSON.parse(String(opsArg));
  } catch {
    ops = [];
  }
  const results = [];
  let failed = 0;
  let opList = [];
  if (Array.isArray(ops)) {
    opList = ops;
  }
  for (const entry of opList) {
    let op = "";
    if (entry && entry.operationName) {
      op = String(entry.operationName);
    }
    let opArgs = [];
    if (entry && Array.isArray(entry.args)) {
      opArgs = entry.args;
    }
    try {
      const value = await perform(ns, op, opArgs);
      let resultValue = value;
      if (value === undefined) {
        resultValue = null;
      }
      results.push({ operationName: op, ok: true, value: resultValue });
    } catch (err) {
      failed += 1;
      let errorText;
      if (err && err.message) {
        errorText = String(err.message).split("\n")[0];
      }
      else {
        errorText = String(err);
      }
      results.push({ operationName: op, ok: false, error: errorText });
    }
  }
  await sendReply(
    ns,
    from,
    id,
    true,
    "",
    { results, failed },
  );
}
