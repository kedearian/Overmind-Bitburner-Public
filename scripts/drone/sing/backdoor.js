// drone/sing/backdoor.js: walk to a server and install a backdoor (the `backdoor` verb).
// A backdoor opens faction invites and cuts corporate doors to 300k rep.
// Gotchas: connect reaches only a neighbour, a backdoored or an owned server, so the walk
// starts at home and goes hop by hop along the brain's path (target last; added when the
// path leaves it out). installBackdoor is timed and awaited, and resolves either way, so
// the server is asked after. Always back to home, failure included: everyone expects it.
// RAM: 3.65 + 4 x m (connect 2, installBackdoor 2; getServer 2, getHackTime 0.05 flat). Table 3.65 + 4.
// Args: jobId json {host, path: [hops], maxMs?}. done.data {result: {backdoored, ms}}.

import { sendDone, oneWord } from "/core/ports.js";
import { messageOrError as errorMessage } from "/core/helpers.js";

const WHO = "drone:sing-backdoor";

/** @param {NS} ns */
export async function main(ns) {
  ns.disableLog("ALL");
  const id = ns.args[0];
  let job = null;
  try {
    job = JSON.parse(String(ns.args[1]));
  } catch {
    job = null;
  }
  let host = "";
  if (job && typeof job.host === "string") {
    host = job.host;
  }
  if (!host) {
    await sendDone(
      ns,
      WHO,
      id,
      false,
      "badArgs",
      null,
    );
    return;
  }
  let hops = [];
  if (Array.isArray(job.path)) {
    hops = job.path.map(String);
  }
  if (hops[hops.length - 1] !== host) {
    hops.push(host);
  }
  const singApi = ns.singularity;
  const startedAt = Date.now();

  function returnHome() {
    try {
      singApi.connect("home");
    } catch {
      // the terminal starts at home anyway
    }
  }

  try {
    if (singApi.connect("home") !== true) {
      await sendDone(
        ns,
        WHO,
        id,
        false,
        "refused=connect hop=home",
        { result: { backdoored: false, ms: 0 } },
      );
      return;
    }
    for (const hop of hops) {
      if (singApi.connect(hop) !== true) {
        returnHome();
        await sendDone(
          ns,
          WHO,
          id,
          false,
          `refused=connect hop=${oneWord(hop)}`,
          { result: { backdoored: false, ms: Date.now() - startedAt } },
        );
        return;
      }
    }
    // the install takes hackTime / 4 (Singularity.ts installBackdoor). One past the brain's deadline (maxMs) is
    // refused now: a late done is dropped, the queue re-sends every retryMs and the copies pile up; its backoff
    // asks again as the hacking level shortens the install
    let installMs = 0;
    if (Number(job.maxMs) > 0) {
      installMs = Math.round(ns.getHackTime(host) / 4);
    }
    if (installMs > 0 && installMs > Number(job.maxMs) - (Date.now() - startedAt) - 10000) {
      returnHome();
      await sendDone(
        ns,
        WHO,
        id,
        false,
        `slow=${installMs} host=${oneWord(host)}`,
        { result: { backdoored: false, ms: Date.now() - startedAt } },
      );
      return;
    }
    await singApi.installBackdoor();
    // Ask the box itself: no false positives, the brain drops the target on our word.
    const backdoored = ns.getServer(host).backdoorInstalled === true;
    returnHome();
    const ms = Date.now() - startedAt;
    let why;
    if (backdoored) {
      why = `host=${oneWord(host)} ms=${ms}`;
    } else {
      why = `refused=installBackdoor host=${oneWord(host)}`;
    }
    await sendDone(
      ns,
      WHO,
      id,
      backdoored,
      why,
      { result: { backdoored, ms } },
    );
  } catch (err) {
    returnHome();
    await sendDone(
      ns,
      WHO,
      id,
      false,
      `threw=${oneWord(errorMessage(err))}`,
      { result: { backdoored: false, ms: Date.now() - startedAt } },
    );
  }
}
