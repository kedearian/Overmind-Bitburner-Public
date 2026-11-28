// drone/sing/graft.js: start one graft (the `graft` verb).
// A graft buys an aug with money alone; the brain prices it in hours (planGraft).
// Gotchas: graftAugmentation throws anywhere but New Tokyo and answers false on short cash
// or missing prerequisites. `fly: true` flies first in the same child (two children would
// leave a gap for something to move us). A second graft cancels the first, so a running graft is
// asked about live and refused. Starts and returns: waitForOngoingGrafting would hold this
// host for hours. `ms` is this child's own run time, not the graft's (that call is 3.75 GB).
// RAM: 9.1 + 2.5 x m (graftAugmentation 7.5 flat; travelToCity 2, getCurrentWork 0.5).
// Table 9.1 + 2.5.
// Args: jobId json {aug, fly?, focus?}. done.data {result: {started, ms, doing, focus}}.

import { sendDone, oneWord } from "/core/ports.js";
import { messageOrError as errorMessage } from "/core/helpers.js";

const WHO = "drone:sing-graft";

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
  let aug = "";
  if (job && typeof job.aug === "string") {
    aug = job.aug;
  }
  if (!aug) {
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
  const startedAt = Date.now();
  const singApi = ns.singularity;
  try {
    const currentWork = singApi.getCurrentWork();
    let grafting = "";
    if (currentWork && String(currentWork.type) === "GRAFTING") {
      if (currentWork.augmentation) {
        grafting = String(currentWork.augmentation);
      } else {
        grafting = "?";
      }
    }
    if (grafting) {
      await sendDone(
        ns,
        WHO,
        id,
        false,
        `grafting=${oneWord(grafting)}`,
        { result: { started: false, ms: 0 } },
      );
      return;
    }
    if (job.fly === true && singApi.travelToCity("New Tokyo") !== true) {
      await sendDone(
        ns,
        WHO,
        id,
        false,
        "refused=travelToCity city=New_Tokyo",
        { result: { started: false, ms: Date.now() - startedAt } },
      );
      return;
    }
    const started = ns.grafting.graftAugmentation(aug, job.focus === true) === true;
    const ms = Date.now() - startedAt;
    let why;
    let doing = null;
    let focusOn = false;
    if (started) {
      why = `graft=${oneWord(aug)}`;
      doing = { kind: "graft", target: aug };
      focusOn = job.focus === true;
    } else {
      why = `refused=graftAugmentation aug=${oneWord(aug)}`;
    }
    await sendDone(
      ns,
      WHO,
      id,
      started,
      why,
      {
        result: {
          started,
          ms,
          doing,
          focus: focusOn,
        },
      },
    );
  } catch (err) {
    await sendDone(
      ns,
      WHO,
      id,
      false,
      `threw=${oneWord(errorMessage(err))}`,
      { result: { started: false, ms: Date.now() - startedAt } },
    );
  }
}
