// drone/reset.js: soft reset with an empty aug queue. 1.6 + 5.5 x m
// GB (softReset 5, getCurrentWork 0.5). Args: jobId why. Kept apart from drone/install.js so
// neither bills the other's 5 GB name. Answers BEFORE the call; a graft refuses.

import { sendDone } from "/core/ports.js";
import { messageOrError as errorMessage } from "/core/helpers.js";

const BRAIN = "os-brain.js";

/** @param {NS} ns */
export async function main(ns) {
  ns.disableLog("ALL");
  const id = ns.args[0];
  const singApi = ns.singularity;
  try {
    const work = singApi.getCurrentWork();
    if (work && String(work.type) === "GRAFTING") {
      await sendDone(
        ns,
        "drone:reset",
        id,
        false,
        "grafting",
        null,
      );
      return;
    }
    await sendDone(
      ns,
      "drone:reset",
      id,
      true,
      "softReset",
      null,
    );
    await ns.asleep(200);
    singApi.softReset(BRAIN);
  } catch (err) {
    await sendDone(
      ns,
      "drone:reset",
      id,
      false,
      String(errorMessage(err)),
      null,
    );
  }
}
