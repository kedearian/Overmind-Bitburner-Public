// worker/dnet/link.js: one-shot stasis link on the server it runs on.
// A linked server never moves, so the maze walker on it keeps its place. setStasisLink costs
// 12 GB and acts only on its own host: this file pays it once, for ~16 s.
// Gotchas: links skip the backdoor slowdown; the limit is 1 + one per W1ngs/H4mmer/St4ff. We never
// unlink: the next maze comes only after an install, and an install rebuilds every server.
// Posts one `link` find: {on, why}.

import { PORT, post } from "/core/ports.js";
import { findBody } from "/plan/dnet/book.js";

/** Post a find, ten tries 200 ms apart: a one-shot has no next pass to retry on. */
async function postWithRetries(ns, find) {
  for (let i = 0; i < 10; i++) {
    if (post(ns, PORT["DNET_FIND"], find)) {
      return true;
    }
    await ns.asleep(200);
  }
  return false;
}

/** @param {NS} ns */
export async function main(ns) {
  ns.disableLog("ALL");
  const host = ns.self().server;
  const sender = `${host}#link`;

  function report(data) {
    const find = findBody(
      "link",
      host,
      sender,
      data,
    );
    return postWithRetries(ns, find);
  }

  let linked = [];
  let limit = 1;
  try {
    linked = ns.dnet.getStasisLinkedServers();
    if (!linked) {
      linked = [];
    }
  } catch {
    // free getter, a throw costs only the guard
  }
  try {
    limit = ns.dnet.getStasisLinkLimit();
    if (!limit) {
      limit = 1;
    }
  } catch {
    // default one link
  }
  if (linked.includes(host)) {
    return report({ on: true, why: "alreadyLinked" });
  }
  if (linked.length >= limit) {
    return report({ on: false, why: `limit=${linked.length}/${limit}` });
  }
  let answer = null;
  let errorText = "";
  try {
    answer = await ns.dnet.setStasisLink(true);
  } catch (error) {
    let errorValue = error;
    if (error && error.message) {
      errorValue = error.message;
    }
    errorText = String(errorValue);
  }
  let linkedNow = false;
  if (answer && answer.success) {
    linkedNow = true;
  }
  ns.print(`[dnet-link] chose link because ok=${linkedNow} host=${host}`);
  if (linkedNow) {
    return report({ on: true, why: "linkedForWalk" });
  }
  let why = "noAnswer";
  if (answer) {
    let answerText = answer.message;
    if (!answerText) {
      answerText = answer.code;
    }
    why = String(answerText);
  } else if (errorText) {
    why = errorText;
  }
  return report({ on: false, why: `setStasisLink:${why}`.slice(0, 80) });
}
